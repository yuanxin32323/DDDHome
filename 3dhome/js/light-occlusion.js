import * as THREE from 'three';
import { WALL_H } from './constants.js';

// One polar depth map per point light, all sharing a single sampler. Columns
// are elevations and rows are bearings. No extra scene renders per lamp.
const ELEVATIONS = 64, BEARINGS = 512;
const LAYER_SIZE = ELEVATIONS * BEARINGS;
const rays = Array.from({ length: BEARINGS }, (_, i) => {
  const angle = ((i + .5) / BEARINGS - .5) * 2 * Math.PI;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});
const elevation = (dy, distance) => (Math.atan2(dy, distance) / Math.PI + .5) * ELEVATIONS;

// A cut or resize replaces the wall meshes; a drag may only change the
// transform. Check once per floor, not once per light or surface.
const floorProfiles = new WeakMap();
function wallProfile(floor) {
  const cached = floorProfiles.get(floor);
  const walls = floor.children.filter(child => child.userData.kind === 'wall');
  if (cached?.length === walls.length && walls.every((wall, i) => {
    const last = cached[i];
    return last.first === wall.children[0] && last.position.equals(wall.position) && last.yaw === wall.rotation.y;
  })) return cached;
  const profile = walls.map(wall => ({
    first: wall.children[0], position: wall.position.clone(), yaw: wall.rotation.y,
    parts: wall.children.filter(part => !part.userData.wallEdge && !part.userData.wallPickProxy),
  }));
  floorProfiles.set(floor, profile);
  return profile;
}

function drawWall(depth, light, range, wall, ceiling) {
  const tx = Math.cos(wall.yaw), tz = -Math.sin(wall.yaw);
  const x = wall.position.x - light.x, z = wall.position.z - light.z;
  const across = tx * z - tz * x, along = tx * x + tz * z;
  if (Math.abs(across) < .0001 || Math.abs(across) >= range) return;

  // Use the wall's actual solid pieces, including lintels and window sills.
  // The centre plane keeps the illuminated face of the wall out of shadow.
  for (const part of wall.parts) {
    const { width, height } = part.geometry.parameters;
    const center = along + part.position.x;
    const y = wall.position.y + part.position.y;
    const bottom = y - height / 2, top = y + height / 2;
    if (Math.abs(center) > range + width / 2) continue;
    for (let i = 0; i < BEARINGS; i++) {
      const ray = rays[i];
      const distance = across / (tx * ray.z - tz * ray.x);
      if (distance <= 0 || distance >= range) continue;
      if (Math.abs(distance * (tx * ray.x + tz * ray.z) - center) > width / 2) continue;
      // Full-height walls meet the ceiling even for virtual lights placed
      // slightly above it. Half walls and openings keep their true heights.
      const lo = bottom <= .001 ? 0 : Math.floor(elevation(bottom - light.y, distance));
      const hi = top >= ceiling - .001 ? ELEVATIONS : Math.ceil(elevation(top - light.y, distance));
      const value = Math.round(distance * 255 / range);
      const row = i * ELEVATIONS;
      for (let j = row + lo; j < row + hi; j++) depth[j] = Math.min(depth[j], value);
    }
  }
}

const wallDepth = { value: null };
const previous = [];

function allocate(count) {
  wallDepth.value?.dispose();
  const map = new THREE.DataArrayTexture(new Uint8Array(count * LAYER_SIZE), ELEVATIONS, BEARINGS, count);
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapT = THREE.RepeatWrapping;
  wallDepth.value = map;
  previous.length = 0;
}

// Match Three's scene traversal order, including fading lights. All device
// lights are non-shadow-casting siblings; their Map keys can change on All.
export function updateLightOcclusion(home, wallsGroup, camera, state) {
  const lights = home.children.filter(child => child.isPointLight && child.visible && child.layers.test(camera.layers));
  previous.length = lights.length;
  if (!lights.length) return;
  if (!wallDepth.value || wallDepth.value.image.depth < lights.length) allocate(THREE.MathUtils.ceilPowerOfTwo(lights.length));
  const floors = new Map([[state.activeFloorId, wallsGroup]]);
  for (const child of home.children) if (child.userData.isStackedFloor) floors.set(child.userData.floorId, child);
  const profiles = new Map();
  let changed = false;
  for (const [index, light] of lights.entries()) {
    const id = light.userData.floorId;
    const floor = floors.get(id) || wallsGroup;
    if (!profiles.has(floor)) {
      const ceiling = (floor === wallsGroup ? state : state.floorsStore.find(f => f.id === id))?.floorHeight ?? WALL_H;
      profiles.set(floor, { walls: wallProfile(floor), ceiling });
    }
    const { walls, ceiling } = profiles.get(floor);
    const last = previous[index];
    const local = light.position.clone().sub(floor.position);
    if (last?.walls === walls && last.ceiling === ceiling && last.range === light.distance &&
        local.distanceToSquared(last.local) < 1e-8) continue;
    previous[index] = { local, walls, ceiling, range: light.distance };
    const depth = wallDepth.value.image.data.subarray(index * LAYER_SIZE, (index + 1) * LAYER_SIZE);
    depth.fill(255);
    for (const wall of walls) drawWall(depth, local, light.distance, wall, ceiling);
    changed = true;
  }
  if (changed) wallDepth.value.needsUpdate = true;
}

const transmission = /* glsl */ `
  #if NUM_POINT_LIGHTS > 0
    uniform highp sampler2DArray wallDepth;
    float wallTransmission(vec3 delta, float range, int layer) {
      float radius = length(delta.xz);
      if (radius < 0.001) return 1.0;
      vec2 uv = vec2(atan(delta.y, radius) / PI, atan(delta.z, delta.x) / (2.0 * PI)) + 0.5;
      float barrier = texture(wallDepth, vec3(uv, float(layer))).r * range;
      return mix(1.0, 0.04, smoothstep(0.01, 0.11, radius - barrier));
    }
  #endif
`;
const pointInfo = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(pointInfo, pointInfo + /* glsl */ `
  if (directLight.visible) {
    directLight.color *= wallTransmission(
      (geometryPosition - pointLight.position) * mat3(viewMatrix), pointLight.distance, UNROLLED_LOOP_INDEX);
  }
`);

// A subclass keeps the hook on selection/finish clones without changing
// Three's global shader chunks or the application's other renderers.
export class InteriorMaterial extends THREE.MeshStandardMaterial {
  onBeforeCompile(shader) {
    shader.uniforms.wallDepth = wallDepth;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_pars_begin>', '#include <lights_pars_begin>\n' + transmission)
      .replace('#include <lights_fragment_begin>', lighting);
  }
}
