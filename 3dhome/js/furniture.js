import { requestRender } from "./scene.js";
import { setCurtainGeometry } from './furniture-geometry.js';
import { furnitureBaseType } from './defaults.js';
export { buildFurnitureParts } from "./furniture-geometry.js";

export const animatedFurniture = new Set();
const curtainMotions = new Map();

/** HA cover positions: 0 = closed, 1 = fully gathered or raised. */
export function setCurtainOpenness(root, t) {
  if (!root) return;
  curtainMotions.delete(root);
  setCurtainGeometry(root, t);
  requestRender();
}

export function animateCurtainOpenness(root, t) {
  if (!root || !(root.getObjectByName('curtainLeft') || root.getObjectByName('rollerFabric'))) return;
  const target = Math.max(0, Math.min(1, Number(t) || 0));
  const active = curtainMotions.get(root);
  if (active && Math.abs(active.target - target) < 0.0001) return;
  const from = active?.current ?? Number(root.userData.openness || 0);
  root.userData.openness = target;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(from - target) < 0.001) {
    setCurtainOpenness(root, target);
    return;
  }
  curtainMotions.set(root, { from, current: from, target, elapsed: 0, duration: Math.max(0.2, Math.abs(target - from) * 3) });
  requestRender();
}

export function stopCurtainAnimation(root) {
  const motion = curtainMotions.get(root);
  if (motion) setCurtainOpenness(root, motion.current);
}

export function tickFurnitureAnimations(dt, canSpin) {
  let moved = false;
  for (const [root, motion] of curtainMotions) {
    if (!root.parent) { curtainMotions.delete(root); continue; }
    motion.elapsed += Math.max(0, dt);
    const progress = Math.min(1, motion.elapsed / motion.duration);
    const eased = progress * progress * (3 - 2 * progress);
    motion.current = motion.from + (motion.target - motion.from) * eased;
    // Do not cancel and reinsert this same motion while iterating the map.
    setCurtainGeometry(root, motion.current);
    root.userData.openness = motion.target;
    if (progress === 1) curtainMotions.delete(root);
    moved = true;
  }
  for (const obj of animatedFurniture) {
    if (!obj.userData.running || (canSpin && !canSpin(obj)) || furnitureBaseType(obj.userData?.type) !== "fan") continue;
    const blades = obj.getObjectByName("fanBlades");
    if (!blades) continue;
    const speed = Number(obj.userData.fanSpeed) || 0.5;
    blades.rotation.z -= dt * (7 + speed * 18);
    moved = true;
  }
  return moved;
}
