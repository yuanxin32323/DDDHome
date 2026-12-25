import assert from 'node:assert/strict';
import { balancedLightTargets, fadeLightIntensity, DEVICE_LIGHT_INTENSITY as full } from '../js/light-balance.js';

const lamp = (id, patch = {}) => ({ id, x: 0, y: 2.1, z: 0, floorId: 'one', intensity: full, ...patch });
assert.equal(balancedLightTargets([lamp('a')]).get('a'), full);
let previousTotal = 0;
for (const count of [1, 2, 4, 12, 30, 60]) {
  const input = Array.from({ length: count }, (_, i) => lamp(String(i)));
  const before = JSON.stringify(input);
  const values = [...balancedLightTargets(input).values()];
  assert.ok(values.every(value => value > 0));
  const total = values.reduce((a, b) => a + b, 0);
  assert.ok(total > previousTotal, 'additional co-located lights still brighten the area');
  assert.ok(Math.abs(total - full * Math.sqrt(count)) < 1e-8);
  assert.equal(JSON.stringify(input), before, 'balancing never mutates device inputs');
  previousTotal = total;
}
const separated = balancedLightTargets([lamp('a'), lamp('b', { x: 5 }), lamp('c', { floorId: 'two' }), lamp('off', { intensity: 0 })]);
assert.equal(separated.get('a'), full, 'off, distant and other-floor lights do not dim this light');
assert.equal(separated.get('off'), 0);
const dim = balancedLightTargets([lamp('a', { intensity: full * .1 }), lamp('b', { intensity: full * .1 })]);
assert.equal(dim.get('a'), full * .1, 'low combined output is preserved');
const at = x => balancedLightTargets([lamp('a'), lamp('b', { x })]).get('a');
assert.ok(Math.abs(at(2.999) - at(3.001)) < .001, 'no discontinuity at overlap boundary');
for (const [from, target] of [[0, full], [full, 0], [full, full / 3]]) {
  assert.equal(fadeLightIntensity(from, target, 0), from);
  assert.equal(fadeLightIntensity(from, target, .3), target);
  const middle = fadeLightIntensity(from, target, .15);
  assert.ok(middle > Math.min(from, target) && middle < Math.max(from, target));
}
console.log('Light balance: all lights retained, local soft compression, floor isolation, continuity and timed fades passed');
