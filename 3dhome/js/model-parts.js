import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Build the collection lazily. Editing, thumbnails and stacked floors all share
// the same geometry, but transforms and light emitters belong to each instance.
const templates = new Map();
const rawTemplates = new Map();

export function group(parent, x = 0, y = 0, z = 0) {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  parent?.add(root);
  return root;
}

export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  part.castShadow = part.receiveShadow = true;
  parent.add(part);
  return part;
}

export function box(parent, material, w, h, d, x, y, z, radius = 0, segments = 2) {
  return mesh(parent, radius ? new RoundedBoxGeometry(w, h, d, segments, radius)
    : new THREE.BoxGeometry(w, h, d), material, x, y, z);
}

export function cyl(parent, material, top, bottom, height, x, y, z, segments = 24) {
  return mesh(parent, new THREE.CylinderGeometry(top, bottom, height, segments), material, x, y, z);
}

export function rod(parent, material, from, to, r1, r2) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const mid = a.clone().lerp(b, .5);
  const part = cyl(parent, material, r2, r1, a.distanceTo(b), mid.x, mid.y, mid.z, 12);
  part.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  return part;
}

export function tube(parent, material, points, radius) {
  const path = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  return mesh(parent, new THREE.TubeGeometry(path, 14, radius, 6), material);
}

// A moulded cover needs wide corners in XY but a much smaller edge radius in Z.
// Six rounded-rectangle loops describe both bevels, the sides and the two faces.
export function panel(root, material, w, h, d, radius, bevel, x, y, z) {
  const points = [], normals = [], uv = [], indices = [];
  const steps = 5, count = 4 * (steps + 1);
  for (let layer = 0; layer < 6; layer++) {
    const sign = layer < 3 ? -1 : 1;
    const angle = (layer < 3 ? layer - 2 : layer - 3) * Math.PI / 4;
    const s = Math.sin(angle), c = Math.cos(angle), r = radius - bevel + bevel*c;
    for (let corner = 0; corner < 4; corner++) {
      const cx = (corner === 0 || corner === 3 ? 1 : -1) * (w/2 - radius);
      const cy = (corner < 2 ? 1 : -1) * (h/2 - radius);
      for (let j = 0; j <= steps; j++) {
        const a = (corner + j/steps) * Math.PI/2, u = Math.cos(a), v = Math.sin(a);
        points.push(cx+r*u, cy+r*v, sign*(d/2-bevel) + bevel*s);
        normals.push(c*u, c*v, s);
        uv.push((cx+r*u)/w+.5, (cy+r*v)/h+.5);
      }
    }
  }
  const front = 5 * count;
  for (let i = 0; i < count; i++) {
    const next = (i+1) % count;
    for (let layer = 0; layer < 5; layer++) {
      const a = layer*count+i, b = layer*count+next;
      indices.push(a, b, b+count, a, b+count, a+count);
    }
    if (i > 0 && next) indices.push(0, next, i, front, front+i, front+next);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  return mesh(root, geo, material, x, y, z);
}

function batch(root) {
  const batches = new Map();
  root.updateMatrixWorld(true);
  root.traverse(part => {
    if (!part.isMesh) return;
    const key = part.userData.ownMaterial ? part : part.material;
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(part);
  });
  const result = group();
  for (const parts of batches.values()) {
    const first = parts[0];
    const indexed = parts.every(part => part.geometry.index);
    const sources = parts.map(({ geometry, matrixWorld }) => {
      const copy = !indexed && geometry.index ? geometry.toNonIndexed() : geometry.clone();
      return copy.applyMatrix4(matrixWorld);
    });
    const geometry = sources.length === 1 ? sources[0] : mergeGeometries(sources);
    geometry.userData.shared = true;
    const combined = mesh(result, geometry, first.material);
    // Translucent panes should not cast an opaque wall across the interior.
    if (first.material.transparent) combined.castShadow = false;
    combined.userData = { ...first.userData };
  }
  return result;
}

// Models that reshape their own sub-groups must keep them separate from batch().
export function cachedModel(builder, { unbatched = false } = {}) {
  const cache = unbatched ? rawTemplates : templates;
  if (!cache.has(builder)) {
    const built = builder();
    if (unbatched) built.traverse(part => { if (part.geometry) part.geometry.userData.shared = true; });
    cache.set(builder, unbatched ? built : batch(built));
  }
  const root = cache.get(builder).clone();
  root.traverse(part => {
    if (part.userData.ownMaterial) part.material = part.material.clone();
  });
  return root;
}
