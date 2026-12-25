import assert from 'node:assert/strict';
import { refinePlan } from '../js/ai-plan-alignment.js';
import { validateDraftRecognition } from '../server/ai-geometry.mjs';

const width = 800, height = 600;
function drawing({ hatch = false, solid = true } = {}) {
  const ink = new Uint8Array(width * height);
  const fill = (x, y, w, h, value = 140) => {
    for (let i = y; i < y + h; i++) ink.fill(value, i * width + x, i * width + x + w);
  };
  if (solid) {
    fill(40, 40, 720, 18); fill(40, 40, 18, 520);
    fill(742, 40, 18, 520); fill(40, 542, 720, 18);
  }
  fill(315, 40, 180, 18, 0);
  for (const y of [40,46,51,57]) fill(315, y, 180, 1);
  if (hatch) for (let i = 0; i < 180; i++) fill(315 + i, 47 + i % 4, 1, 1);
  return { width, height, ink };
}
const source = { version: 1, imageWidth: width, imageHeight: height, walls: [
  ['a', 55, 55, 500, 55], ['b', 500, 55, 745, 55], ['c', 745, 55, 745, 555],
  ['d', 745, 555, 55, 555], ['e', 55, 555, 55, 55], ['table', 190, 185, 380, 185],
].map(([id,x1,y1,x2,y2]) => ({ id,x1,y1,x2,y2 })), openings: [], rooms: [], furniture: [], dimensions: [] };
const raw = structuredClone(source);
const { recognition: aligned, added } = refinePlan(drawing(), source);
assert.deepEqual(source, raw, 'never mutate the original recognition');
assert.equal(added.length, 1);
assert.equal(aligned.openings[0].wallId, 'a');
assert.ok(Math.abs(aligned.openings[0].width - 180) < 3);
assert.equal(aligned.walls[0].y1, 48.5);
assert.equal(aligned.walls[1].y2, 48.5);
assert.equal(aligned.walls[0].x1, aligned.walls[4].x2);
assert.deepEqual(aligned.walls[5], raw.walls[5]);
validateDraftRecognition(aligned, width, height);
assert.equal(refinePlan(drawing(), aligned).added.length, 0);
assert.equal(refinePlan(drawing({ hatch: true }), source).added.length, 0);
assert.equal(refinePlan(drawing({ solid: false }), source).recognition, source);
assert.equal(refinePlan(null, source).recognition, source);
const door = { ...source, openings: [{ id: 'door', type:'door', wallId:'a', x:405, y:55, width:155 }] };
const retained = refinePlan(drawing(), door).recognition.openings;
assert.equal(retained.length, 1);
assert.equal(retained[0].type, 'door');
assert.equal(retained[0].y, 48.5);
const corner = structuredClone(source);
corner.walls[0].x1 = corner.walls[4].x1 = corner.walls[4].x2 = 39;
corner.openings.push({ id: 'end-door', type: 'door', wallId: 'a', x: 91, y: 55, width: 100 });
const protectedWall = refinePlan(drawing(), corner).recognition.walls[0];
assert.equal(protectedWall.x1, 39, 'shortening this wall would cut off a door');
assert.equal(protectedWall.y1, 48.5, 'the other axis still aligns');
const diagonal = structuredClone(source);
diagonal.walls.push({ id: 'diagonal', x1: 55, y1: 55, x2: 190, y2: 210 });
const kept = refinePlan(drawing(), diagonal).recognition.walls;
assert.deepEqual(kept.at(-1), diagonal.walls.at(-1));
assert.equal(kept[0].x1, 55);
assert.equal(kept[0].y1, 55);
console.log('CAD line alignment: shared junctions, missing window, hatching, door protection and fallback passed');
