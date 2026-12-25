import assert from 'node:assert/strict';
import { inferWallThickness } from '../js/ai-wall-profile.js';

const width = 480, height = 360;
function fixture(ink) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const value = ink(i, j);
    if (value) data.fill(255 - value, (j * width + i) * 4, (j * width + i) * 4 + 3);
  }
  return { width, height, reads: 0, getContext() {
    this.reads++; return { getImageData: () => ({ data }) };
  } };
}
const wall = { id: 'w', x1: 80, x2: 80, y1: 20, y2: 340 };
const plan = { imageWidth: width, imageHeight: height, walls: [wall] };
const lines = fixture((x, y) => (x === 70 || x === 90) && y >= 20 && y <= 340 ? 180 : 0);
const infer = (source, draft = plan, scale = .01) => inferWallThickness(source, draft, scale);
const before = structuredClone(plan);
assert.deepEqual([...infer(lines)], [['w', 20]]);
assert.deepEqual([...infer(lines, { ...plan, walls: [{ ...wall, x1: 82, x2: 82, y1: 340, y2: 20 }] })], [['w', 20]]);
assert.equal(lines.reads, 1, 'calibration changes reuse immutable image data');
assert.deepEqual(plan, before);
assert.equal(infer(lines, { ...plan, walls: [{ ...wall, thickness: 8 }] }).size, 0, 'explicit thickness wins');
assert.equal(infer(lines, { ...plan, imageWidth: 800 }).size, 0);
assert.equal(infer(null).size, 0);
assert.equal(infer({ width, height, getContext() { throw new Error('canvas unavailable'); } }).size, 0);
assert.equal(infer(lines, plan, null).size, 0);
assert.equal(infer(lines, plan, .03).size, 0, 'implausible width for this scale');
assert.equal(infer(lines, { ...plan, walls: [{ ...wall, x1: 75, x2: 75 }] }).size, 0, 'asymmetric edges');
assert.equal(infer(lines, { ...plan, walls: [{ ...wall, y2: 70 }] }).size, 0, 'too short');
assert.equal(infer(lines, { ...plan, openings: [{ wallId: 'w', x: 80, y: 180, width: 280 }] }).size, 0, 'almost entirely window');
assert.equal(infer(lines, { ...plan, furniture: [{ x: 80, y: 180, width: 320, depth: 25, rotation: 90 }] }).size, 0, 'cabinet');
for (const sample of [
  (x, y) => x === 70,
  (x, y) => x >= 70 && x <= 90,
  (x, y) => [70, 80, 90].includes(x),
  (x, y) => [68, 70, 90, 92].includes(x),
  (x, y) => [70, 90].includes(x) && y % 13 < 6,
  (x, y) => y < 180 ? [70, 90].includes(x) : [74, 86].includes(x)
]) assert.equal(infer(fixture((x, y) => sample(x, y) ? 255 : 0)).size, 0, 'ambiguous cross-section');

const gap = fixture((x, y) => (Math.abs(y - 210) < 12 && Math.abs(y - 210) >= 10 &&
  (x < 205 || x > 335)) || x === 180 ? 120 : 0);
const horizontal = { walls: [{ id: 'h', x1: 10, y1: 210, x2: 470, y2: 210 }] };
assert.equal(infer(gap, horizontal).size, 0);
assert.equal(infer(gap, { ...horizontal, openings: [{ wallId: 'h', x: 270, y: 210, width: 130 }] }).get('h'), 21);
const diagonal = fixture((x, y) => Math.abs(Math.abs(x - y) - 14) < 1.5 ? 255 : 0);
const diagonalWall = { walls: [{ id: 'd', x1: 40, y1: 40, x2: 320, y2: 320 }] };
assert.ok(Math.abs(infer(diagonal, diagonalWall).get('d') - 20) < 1);
console.log('AI wall profiles: paired strokes, angles, openings, furniture, ambiguous lines and missing images passed');
