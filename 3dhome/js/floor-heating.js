import * as THREE from 'three';
import { state } from './state.js';
import { deviceArea, areaCenter } from './areas.js';
import { floorShapeGeometry } from './floor-geometry.js';
import { climateActivity, isFloorHeater } from './device-presentation.js';
import { zoneHeatingState } from './zone-heating.js';

function heating(device, ha) {
  if (device.type !== 'climate') return false;
  const bound = !!device.entityId;
  const entity = bound ? ha?.getState(device.entityId) : null;
  const mode = bound ? entity?.state : device.on && (device.hvacMode || 'heat');
  const attrs = entity?.attributes;
  // A thermostat may be left in heat mode all day while its valve is closed.
  return climateActivity(mode, attrs?.hvac_action) === 'heat' && isFloorHeater(device, attrs?.hvac_modes, attrs?.friendly_name);
}

// A controller with no area should warm just the floor near its installation,
// not paint a full room or cast light outside a concave floor plate.
function localSurface({ x, z }) {
  const walls = state.floorsStore.find(f => f.id === state.activeFloorId)?.walls;
  const plate = walls?.length && floorShapeGeometry(walls);
  if (plate) return plate.geometry;
  const b = state.floorBounds;
  const left = Math.max(x - 1.6, b?.minX ?? -Infinity), right = Math.min(x + 1.6, b?.maxX ?? Infinity);
  const near = Math.max(z - 1.6, b?.minZ ?? -Infinity), far = Math.min(z + 1.6, b?.maxZ ?? Infinity);
  if (right <= left || far <= near) return null;
  return new THREE.PlaneGeometry(right - left, far - near).rotateX(-Math.PI / 2)
    .translate((left + right) / 2, 0, (near + far) / 2);
}

function createSurface(zone, device) {
  const geometry = zone
    ? new THREE.ShapeGeometry(new THREE.Shape(zone.points.map(p => new THREE.Vector2(p.x, -p.z)))).rotateX(-Math.PI / 2)
    : localSurface(device);
  if (!geometry) return null;
  const center = zone ? areaCenter(zone.points) : device;
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3());
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {
      origin: { value: new THREE.Vector2(center.x, center.z) },
      radius: { value: zone ? new THREE.Vector2(size.x, size.z).multiplyScalar(.5) : new THREE.Vector2(1.6, 1.6) },
      localOnly: { value: !zone }, phase: { value: 0 }, strength: { value: 0 }, overlay: { value: false },
    },
    vertexShader: `
      varying vec2 floorXZ;
      void main() {
        floorXZ = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 floorXZ;
      uniform vec2 origin, radius;
      uniform float phase, strength;
      uniform bool localOnly, overlay;
      void main() {
        vec2 p = (floorXZ - origin) / max(radius, vec2(.1));
        float falloff = 1. - smoothstep(.18, localOnly ? 1. : 1.65, length(p));
        float wave = .5 + .3 * sin(4.5 * p.y + sin(3. * p.x) - phase)
                         + .2 * cos(3.5 * p.x - 2. * p.y + phase);
        float alpha = overlay ? .065 * wave : .18 + .12 * wave;
        gl_FragColor = vec4(1., .22 + .105 * wave, .045, strength * falloff * alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'floor-heating';
  mesh.position.y = .009; // finished floor: -.004, security overlays: .025
  mesh.renderOrder = 1;
  mesh.raycast = () => {};
  return mesh;
}

export function createFloorHeating() {
  const surfaces = new Map();
  const assigned = new Set();
  let phase = 0;
  function remove(key, mesh) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    surfaces.delete(key);
  }
  function activate(root, zone, device) {
    const key = zone || device; // several thermostats share one animated floor
    if (!surfaces.has(key)) {
      const mesh = createSurface(zone, device);
      if (!mesh) return;
      root.add(mesh);
      surfaces.set(key, { mesh, progress: 0 });
    }
    surfaces.get(key).active = true;
  }
  function update(root, dt, reducedMotion, ha) {
    if (!reducedMotion) phase = (phase + dt * 1.35) % (Math.PI * 2);
    for (const surface of surfaces.values()) surface.active = false;
    const online = ha?.ready && (!ha.status || ha.status === 'connected') ? ha : null;
    // Explicit mappings reserve both the zone and the controller, even when
    // idle or unavailable. A single circuit can intentionally heat several zones.
    assigned.clear();
    for (const zone of state.zones) {
      const id = zone.environment?.floorHeating;
      if (!id || !zone.points || zone.points.length < 3) continue;
      assigned.add(id);
      if (zoneHeatingState(id, online?.getState(id)) === 'heating') activate(root, zone);
    }
    for (const device of state.devices) {
      if (assigned.has(device.entityId) || !heating(device, online)) continue;
      const zone = deviceArea(device, state.zones);
      if (!zone?.environment?.floorHeating) activate(root, zone, device);
    }
    for (const [key, surface] of surfaces) {
      const { active, mesh } = surface;
      const step = reducedMotion ? 1 : dt / .6;
      surface.progress = THREE.MathUtils.clamp(surface.progress + (active ? step : -step), 0, 1);
      if (!active && !surface.progress) { remove(key, mesh); continue; }
      const uniforms = mesh.material.uniforms;
      uniforms.strength.value = THREE.MathUtils.smoothstep(surface.progress, 0, 1);
      uniforms.phase.value = reducedMotion ? 0 : phase;
      uniforms.overlay.value = state.currentMode === 'security';
    }
    return !reducedMotion && surfaces.size > 0;
  }
  function dispose() {
    assigned.clear();
    for (const [key, { mesh }] of surfaces) remove(key, mesh);
  }
  return { update, dispose };
}
