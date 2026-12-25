import assert from 'node:assert/strict';
import { arrangeCollection, translateCollection, validLabelPoint } from '../js/collection-layout.js';

const bounds = { left: 56, right: 744, top: 24, bottom: 576 };
const anchor = { x: 400, y: 300 };
const ids = Array.from({ length: 12 }, (_, i) => `d${i}`);
const offsets = arrangeCollection(ids, anchor, bounds, [], 1);
assert.equal(offsets.size, 12);
const placed = [anchor];
for (const offset of offsets.values()) {
  const point = { x: anchor.x + offset.x, y: anchor.y + offset.y };
  assert.ok(validLabelPoint(point, placed, bounds, []));
  placed.push(point);
}
const before = JSON.stringify([...offsets]);
for (const x of [100, 250, 399, 401, 550, 750]) {
  const shift = translateCollection(offsets, { x, y: 300 }, bounds, []);
  for (const offset of offsets.values()) {
    assert.ok(x + shift.x + offset.x >= bounds.left - 1e-6);
    assert.ok(x + shift.x + offset.x <= bounds.right + 1e-6);
  }
}
assert.equal(JSON.stringify([...offsets]), before, 'navigation never rewrites member offsets');
assert.equal(arrangeCollection(ids, anchor, { left: 100, right: 110, top: 100, bottom: 110 }, [], 1).size, 1, 'small viewports expose only available slots');
const preferred = new Map([['d0', { x: 200, y: 200 }], ['d1', { x: 500, y: 400 }]]);
const preferredOffsets = arrangeCollection(['d0', 'd1'], anchor, bounds, [], 1, preferred);
assert.deepEqual(preferredOffsets.get('d0'), { x: -200, y: -100 }, 'free member stays above its own point');
assert.deepEqual(preferredOffsets.get('d1'), { x: 100, y: 100 }, 'each free member uses its own point');
assert.equal(arrangeCollection(ids, anchor, bounds, [{ left: 0, right: 800, top: 0, bottom: 600 }], 1).size, 0, 'blocked members remain available to overflow');

// Projected device positions, in collection order rather than screen order.
// Check the actual line from each device to its label, not the suggested label point.
function crossingCount(devices, side) {
  const points = devices.map(([x, y]) => ({ x, y }));
  const targets = new Map(points.map(({ x, y }, i) => [ids[i], { x, y: y - 34 }]));
  const memberOffsets = arrangeCollection([...targets.keys()], anchor, bounds, [], side, targets);
  assert.equal(memberOffsets.size, devices.length, 'all members fit in the available space');
  const occupied = [anchor];
  const labels = points.map((_, i) => {
    const offset = memberOffsets.get(ids[i]);
    const label = { x: anchor.x + offset.x, y: anchor.y + offset.y };
    assert.ok(validLabelPoint(label, occupied, bounds, []), `member ${i} overlaps another label or leaves the canvas`);
    occupied.push(label);
    return label;
  });
  const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  let count = 0;
  for (let i = 0; i < devices.length; i++) {
    for (let j = i + 1; j < devices.length; j++) {
      const a = points[i], b = labels[i], c = points[j], d = labels[j];
      // Proper segment intersection: a shared endpoint isn't a crossing.
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) count++;
    }
  }
  return count;
}

const crossings = {
  bedroom: crossingCount([[318, 275], [340, 359], [451, 339], [386, 246], [478, 262]], 1),
  shuffled: crossingCount([[473, 330], [302, 276], [376, 347], [455, 220], [314, 350], [391, 247], [463, 278], [354, 292]], -1),
  dense: crossingCount([
    [440, 339], [351, 270], [421, 255], [392, 351], [467, 293], [331, 306],
    [455, 250], [360, 340], [408, 307], [389, 271], [444, 280], [381, 314],
  ], 1),
};
assert.deepEqual(crossings, { bedroom: 0, shuffled: 0, dense: 0 }, 'expanded collection leaders never cross');

// A local slot may straddle multiple free grid cells on a narrow screen.
const landscape = { left: 114, right: 786, top: 78, bottom: 364 };
const center = { x: 422, y: 175.5 };
const controls = [{ left: 340, right: 504, top: 143.5, bottom: 255.5 }];
const ring = new Map(Array.from({ length: 30 }, (_, i) => {
  const angle = i * 2 * Math.PI / 30;
  return [i, { x: center.x + 150 * Math.cos(angle), y: center.y + 150 * Math.sin(angle) - 34 }];
}));
const packed = arrangeCollection([...ring.keys()], center, landscape, controls, 1, ring);
assert.equal(packed.size, 30, 'local placement must not reduce available grid capacity');
const taken = [center];
for (const offset of packed.values()) {
  const slot = { x: center.x + offset.x, y: center.y + offset.y };
  assert.ok(validLabelPoint(slot, taken, landscape, controls));
  taken.push(slot);
}
console.log('Collection layout: stable offsets, rigid boundary translation, collision layout, uncrossed leaders and overflow passed');
