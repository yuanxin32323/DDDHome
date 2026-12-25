import * as THREE from 'three';
import { InteriorMaterial } from './light-occlusion.js';

// Bake the static contact layer once when entering preview. Device light, sun,
// material response and dynamic shadows are still evaluated by the renderer.
function contactFootprint(object) {
  object.updateWorldMatrix(true, true);
  const inverse = object.matrixWorld.clone().invert();
  const local = new THREE.Matrix4();
  const bounds = new THREE.Box3();
  object.traverseVisible(part => {
    if (!part.isMesh) return;
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    local.multiplyMatrices(inverse, part.matrixWorld);
    bounds.union(part.geometry.boundingBox.clone().applyMatrix4(local));
  });
  if (bounds.isEmpty() || object.position.y + bounds.min.y * object.scale.y > .24) return null;
  return bounds;
}

function paintSurface(ctx, span, segments, furniture) {
  const { minX, minZ, scale } = span;
  // The user tint is applied by the material. Only contact shadows are baked in.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  const walls = new Path2D(), footprints = new Path2D();
  for (const wall of segments) {
    walls.moveTo((wall.x1 - minX) * scale, (wall.z1 - minZ) * scale);
    walls.lineTo((wall.x2 - minX) * scale, (wall.z2 - minZ) * scale);
  }
  for (const item of furniture) {
    if (item.userData.kind !== 'furniture' || !item.visible || item.userData.type === 'rug') continue;
    const bounds = contactFootprint(item);
    if (!bounds) continue;
    const { min, max } = bounds;
    const transform = new DOMMatrix()
      .translate((item.position.x - minX) * scale, (item.position.z - minZ) * scale)
      .rotate(-item.rotation.y * 180 / Math.PI).scale(scale * item.scale.x, scale * item.scale.z);
    const footprint = new Path2D();
    footprint.rect(min.x, min.z, max.x - min.x, max.z - min.z);
    footprints.addPath(footprint, transform);
  }
  ctx.lineCap = 'round';
  for (const [radius, opacity] of [[.17, .27], [.045, .32]]) {
    ctx.filter = 'blur(' + Math.max(1, radius * scale) + 'px)';
    ctx.strokeStyle = ctx.fillStyle = 'rgba(17,20,25,' + opacity + ')';
    ctx.lineWidth = (.07 + radius) * scale;
    ctx.stroke(walls);
    ctx.globalAlpha = .63;
    ctx.fill(footprints);
    ctx.globalAlpha = 1;
  }
}

const base = new InteriorMaterial({ roughness: .54, metalness: .22 });
export const matFloor = new InteriorMaterial({
  roughness: .32, metalness: .18,
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});

// Single floors have a per-layout contact texture; stacked floors share the
// master material. Keep the live copies in sync without rebaking their maps.
const surfaces = new Set([matFloor]);
const shadows = new Set();
const SHADOW_OPACITY = .89;

export function setFinishOpacity(material, opacity) {
  material.opacity = opacity;
  const transparent = opacity < 1;
  if (material.transparent === transparent) return;
  material.transparent = transparent;
  material.depthWrite = !transparent;
  material.needsUpdate = true;
}

export function setFloorFinish(color, opacity) {
  for (const material of surfaces) {
    material.color.set(color);
    setFinishOpacity(material, opacity);
  }
  base.color.copy(matFloor.color).multiplyScalar(.25);
  setFinishOpacity(base, opacity);
  for (const shadow of shadows) shadow.opacity = SHADOW_OPACITY * opacity;
}

function addGroundShadow(plinth, points, bounds, width, depth) {
  // A single unlit soft shadow follows the footprint, including recesses.
  const canvas = document.createElement('canvas');
  const margin = Math.min(width, depth) * .23;
  const w = width + 2 * margin, d = depth + 2 * margin;
  const scale = 384 / Math.max(w, d);
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(d * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.beginPath();
  for (const p of points) ctx.lineTo((p.x - bounds.min.x + margin) * scale, (p.z - bounds.min.y + margin) * scale);
  ctx.closePath();
  ctx.fillStyle = '#06080b';
  for (const blur of [.34, .14]) {
    ctx.filter = 'blur(' + Math.max(1, margin * scale * blur) + 'px)';
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: SHADOW_OPACITY * matFloor.opacity, depthWrite: false, toneMapped: false });
  shadows.add(material);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), material);
  shadow.userData.groundShadow = true;
  shadow.renderOrder = -1;
  shadow.position.set(bounds.min.x + width / 2, -.13, bounds.min.y + depth / 2);
  shadow.raycast = () => {};
  shadow.geometry.addEventListener('dispose', () => { shadows.delete(material); map.dispose(); material.dispose(); });
  plinth.add(shadow);
}

// Keep the underside and bevels. A second upward cap can cover the slightly
// depth-biased walking surface, especially at the far end of the orbit.
function openSlab(outline, options) {
  const geometry = new THREE.ExtrudeGeometry(outline, options);
  const caps = geometry.groups[0];
  const firstSide = caps.start + caps.count;
  const index = [];
  for (let i = 0; i < geometry.attributes.position.count; i += 3) {
    if (i >= firstSide || geometry.attributes.normal.getZ(i) < 0) index.push(i, i + 1, i + 2);
  }
  geometry.clearGroups();
  geometry.setIndex(index);
  return geometry.rotateX(-Math.PI / 2);
}

export function finishFloor(mesh, points, segments, { stacked, furniture }) {
  mesh.userData.floorPlate = true;
  const outline = new THREE.Shape(points.map(p => new THREE.Vector2(p.x, -p.z)));
  const slab = openSlab(outline, {
    depth: .15, bevelEnabled: true, bevelSize: .045, bevelThickness: .012, bevelSegments: 1,
  });
  const plinth = new THREE.Mesh(slab, base);
  plinth.position.set(-mesh.position.x, -.171 - mesh.position.y, -mesh.position.z);
  mesh.add(plinth);

  // Stacked floors share the untextured finish to limit GPU memory.
  if (stacked) return;
  const bounds = new THREE.Box2().setFromPoints(points.map(p => new THREE.Vector2(p.x, p.z)));
  const { x: width, y: depth } = bounds.getSize(new THREE.Vector2());
  const scale = Math.min(120, 1024 / Math.max(width, depth));
  if (width * scale < 2 || depth * scale < 2) return;
  addGroundShadow(plinth, points, bounds, width, depth);
  // Furniture can move independently of the slab while editing. Do not
  // bake a permanent footprint at the old location during a drag.
  if (!furniture) return;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(depth * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  paintSurface(ctx, { minX: bounds.min.x, minZ: bounds.min.y, scale }, segments, furniture);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  if (mesh.geometry.type === 'ShapeGeometry') {
    texture.repeat.set(1 / width, 1 / depth);
    texture.offset.set(-bounds.min.x / width, bounds.max.y / depth);
  }
  const mat = mesh.material.clone();
  mat.map = texture;
  mesh.material = mat;
  surfaces.add(mat);
  slab.addEventListener('dispose', () => { surfaces.delete(mat); texture.dispose(); mat.dispose(); });
}
