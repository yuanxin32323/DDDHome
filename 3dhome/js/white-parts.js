import * as THREE from 'three';
import { InteriorMaterial } from './light-occlusion.js';
import { mesh, panel } from './model-parts.js';
export { group, mesh, box, cyl, rod, tube, cachedModel } from './model-parts.js';

// Four values of untextured porcelain. Keep the recesses legible even when
// shadows are disabled, without painting a dark outline around every piece.
const clay = color => new InteriorMaterial({ color, roughness: .82, envMapIntensity: .16 });
export const white = clay(0xf9fafb);
export const pearl = clay(0xe4e8ec);
export const mist = clay(0xbec8d1);
export const inset = clay(0x84919f);

export function turned(root, material, profile, segments = 32) {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return mesh(root, new THREE.LatheGeometry(points, segments), material);
}

// A positive lean tips the top away from the viewer (+Z is the front).
export function face(root, material, w, h, d, x, y, z, radius, bevel = .006, lean = 0) {
  const part = panel(root, material, w, h, d, radius, Math.min(bevel, d / 2, radius * .9), x, y, z);
  part.rotation.x = -lean;
  return part;
}

// A thin tabletop can have broad corners independent of its thickness.
export function slab(parent, material, w, h, d, x, y, z, radius, bevel = .008) {
  const r = Math.min(radius, w / 2, d / 2);
  const part = panel(parent, material, w, d, h, r, Math.min(bevel, h / 2, r * .9), x, y, z);
  part.geometry.rotateX(-Math.PI / 2);
  return part;
}
