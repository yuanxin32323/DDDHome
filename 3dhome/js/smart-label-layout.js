import { nearestLabel } from './label-placement.js';

// Reserve all 48px buttons before spending space on captions.
const HALF = 24;
const GAP = 5;
const overlaps = (a, b) => a.left < b.right + GAP && a.right > b.left - GAP &&
  a.top < b.bottom + GAP && a.bottom > b.top - GAP;
const box = (x, y, halfWidth = HALF) => ({ left: x - halfWidth, right: x + halfWidth, top: y - HALF, bottom: y + HALF });
export const smartDetail = zoom => zoom >= 1.25 ? 'full' : zoom >= .85 ? 'short' : 'icon';

function nearest(point, blocked, width, height, limit, halfWidth = HALF) {
  return nearestLabel(point, { width: halfWidth * 2, height: HALF * 2 }, { width, height }, blocked, limit, GAP);
}

// A deliberate tap on a pile asks "which devices are here?". Prefer two
// outward-facing columns of named buttons over a grid of identical bulbs.
function reveal(target, blocked, width, height) {
  for (const mode of ['full', 'short']) {
    const halfWidth = target.size[mode] / 2;
    if (halfWidth <= HALF) continue;
    let best, distance = 210;
    for (const direction of [1, -1]) {
      const x = target.x + direction * (halfWidth - HALF);
      const point = nearest({ x, y: target.y }, blocked, width, height, distance, halfWidth);
      if (!point) continue;
      const cost = Math.hypot(point.x - x, point.y - target.y);
      if (best && cost >= distance) continue;
      distance = cost;
      best = { target, ...point, rect: box(point.x, point.y, halfWidth), mode, side: direction > 0 ? 'right' : 'left' };
    }
    if (best) return best;
  }
}

function caption(slot, blocked, width, detail) {
  const { target, rect } = slot;
  const readout = target.type === 'sensor';
  const modes = detail === 'full' ? ['full', 'short'] : detail === 'short' || readout ? ['short'] : [];
  for (const mode of modes) {
    const extra = target.size[mode] - HALF * 2;
    if (!(extra > 0)) continue;
    // Preserve the centre of a named collection (also its expand/collapse
    // control). For individual devices keep the icon at the projected point.
    const centered = target.kind === 'collection';
    for (const side of centered ? ['right'] : ['right', 'left']) {
      const left = centered ? extra / 2 : side === 'left' ? extra : 0;
      const candidate = { ...rect, left: rect.left - left, right: rect.right + extra - left };
      if (candidate.left < 2 || candidate.right > width - 2 ||
          blocked.some(b => b !== rect && overlaps(candidate, b))) continue;
      Object.assign(rect, candidate);
      slot.mode = mode;
      slot.side = side;
      slot.x += extra / 2 - left;
      return;
    }
  }
}

export function layoutSmartLabels(targets, { width, height, obstacles, zoom, opened }) {
  const slots = [];
  const blocked = obstacles.slice();
  const detail = smartDetail(zoom);
  const radius = detail === 'icon' ? 18 : 42;
  const mayPile = item => !opened.has(item.id) && item.kind !== 'collection' && item.type !== 'sensor';
  const order = opened.size ? [...targets].sort((a, b) => Number(opened.has(a.id)) - Number(opened.has(b.id))) : targets;
  for (const target of order) {
    if (target.x < 0 || target.y < 0 || target.x > width || target.y > height) continue;
    if (opened.has(target.id)) {
      const named = reveal(target, blocked, width, height);
      if (named) {
        blocked.push(named.rect);
        slots.push(named);
        continue;
      }
    }
    let point = nearest(target, blocked, width, height, radius);
    if (!point) {
      if (mayPile(target)) {
        // Piles are temporary. Do not give a real collection a second meaning
        // or bury a sensor reading just because its projection is nearby.
        let closest = null, distance = 2 * HALF + GAP;
        for (const slot of slots) {
          if (!mayPile(slot.target)) continue;
          const d = Math.hypot(slot.x - target.x, slot.y - target.y);
          if (d < distance) { closest = slot; distance = d; }
        }
        if (closest) {
          (closest.members ??= [closest.target.id]).push(target.id);
          continue;
        }
      }
      point ??= nearest(target, blocked, width, height, Infinity);
      if (!point) continue;
    }
    const rect = box(point.x, point.y);
    blocked.push(rect);
    slots.push({ target, rect, x: point.x, y: point.y, mode: 'icon', side: 'right' });
  }
  for (const slot of slots) {
    if (!slot.members && slot.mode === 'icon') caption(slot, blocked, width, detail);
  }
  return slots;
}
