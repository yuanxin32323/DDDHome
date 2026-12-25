import assert from "node:assert/strict";
import { assignLabelTargets, createLabelGlide, stepLabelMotion } from "../js/label-motion.js";

const slots = [{ x: 60, y: 74 }, { x: 60, y: 124 }, { x: 182, y: 74 }];
const previous = new Map(slots.map((slot, i) => [String(i), stepLabelMotion(null, slot, 0)]));
const stable = assignLabelTargets(["2", "0", "1"], slots, previous);
for (const [id, point] of stable) assert.deepEqual(point, slots[Number(id)], "rotation must not swap occupied slots");
const displaced = assignLabelTargets(["2", "0", "1"], [slots[1], slots[2], { x: 182, y: 124 }], previous);
assert.deepEqual(displaced.get("1"), slots[1]);
assert.deepEqual(displaced.get("2"), slots[2]);
assert.deepEqual(displaced.get("0"), { x: 182, y: 124 });

const target = { x: 182, y: 124 };
let point = stepLabelMotion(previous.get("0"), target, 1 / 60);
assert.ok(point.x > 60 && point.x < target.x, "first frame must interpolate, not jump");
assert.ok(point.moving);
for (let i = 0; i < 100; i += 1) {
  const lastX = point.x;
  point = stepLabelMotion(point, target, 1 / 60);
  assert.ok(point.x >= lastX && point.x <= target.x, "fixed target must settle without overshoot");
}
assert.equal(point.moving, false);
assert.equal(point.x, target.x);
assert.equal(point.y, target.y);
const reduced = stepLabelMotion(previous.get("0"), target, 1 / 60, true);
assert.equal(reduced.x, target.x);
assert.equal(reduced.moving, false);
const resumed = stepLabelMotion(previous.get("0"), target, 20);
assert.ok(resumed.x < target.x, "resuming a background tab must not jump to the target");

// A landscape/portrait switch can move controls almost an entire screen.
// Check continuity, finite settling, reversal and the zero-motion path.
for (const fps of [30, 60, 120]) {
  let old = stepLabelMotion(null, { x: 1240, y: 230 }, 0);
  for (let i = 0; i < 2 * fps; i++) {
    const next = stepLabelMotion(old, i < fps / 4 ? { x: 160, y: 750 } : target, 1 / fps);
    assert.ok(Math.hypot(next.x - old.x, next.y - old.y) <= 1440 / fps + 1e-6);
    old = next;
  }
  assert.deepEqual(old, stepLabelMotion(null, target, 0), 'motion sleeps after a reversal');
}
// The camera owns the anchor. Only collision displacement can lag behind it.
const begin = createLabelGlide();
const label = {}, origin = { x: 100, y: 100 }, shifted = { x: 180, y: 100 };
assert.deepEqual(begin('preview', 0).at(label, origin, origin), origin);
const avoiding = begin('preview', 1 / 60);
const visual = avoiding.at(label, origin, shifted);
assert.ok(avoiding.moving && visual.x > origin.x && visual.x < shifted.x);
const panned = begin('preview', 1 / 60, false, true).at(label, shifted, shifted);
assert.ok(Math.abs((panned.x - shifted.x) - (visual.x - origin.x)) < 1e-6);
assert.deepEqual(begin('preview', 1 / 60, true).at(label, shifted, shifted), shifted);
assert.deepEqual(begin('edit', 1 / 60).at(label, origin, shifted), shifted, 'mode change clears old offset');
begin('edit', 1 / 60);
assert.deepEqual(begin('edit', 1 / 60).at(label, origin, origin), origin, 'a hidden label does not fly in');
console.log("Label motion: stable assignments, bounded reflow, reversal, projection, settling and reduced motion passed");
