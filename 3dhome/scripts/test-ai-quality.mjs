import assert from 'node:assert/strict';
import { qualityFixtures, scoreRecognition, meetsQualityTargets } from './ai-quality-fixtures.mjs';
import { compileFloorDraft, calibrationScale } from '../js/ai-floor-plan.js';
import { furnitureMetrics } from '../js/ai-preview.js';

for (const fixture of qualityFixtures()) {
  const result = compileFloorDraft(fixture.recognition, { calibration: fixture.calibration, furnitureMetrics });
  assert.equal(result.validGeometry, true, `${fixture.id}: ${JSON.stringify(result.issues)}`);
  const score = scoreRecognition(fixture.recognition, fixture.recognition, calibrationScale(fixture.calibration, 600, 400),
    { compiledFurniture: result.displayRecognition.furniture });
  assert.equal(score.wallEndpointP90Metres, 0); assert.equal(score.openingF1, 1); assert.equal(score.furnitureTypeAccuracy, 1);
  assert.equal(score.furnitureFacingAccuracy, 1, fixture.id);
  assert.equal(score.compiledFurnitureFacingAccuracy, 1, fixture.id);
  assert.ok(score.wallLengthPrecision > .999999 && score.wallLengthRecall > .999999);
  assert.ok(meetsQualityTargets(score, result.validGeometry));
  assert.ok(!meetsQualityTargets(score, false));
}
const reference = qualityFixtures()[0].recognition, wrong = structuredClone(reference);
for (const wall of wrong.walls) { wall.x1 += 20; wall.x2 += 20; }
wrong.openings.pop(); wrong.furniture[0].type = 'bed';
const score = scoreRecognition(reference, wrong, .02);
assert.ok(score.wallEndpointP90Metres >= .39); assert.ok(score.openingF1 < .85); assert.equal(score.furnitureTypeAccuracy, 0);
const empty = scoreRecognition(reference, { walls: [] }, .02);
assert.equal(empty.wallEndpointP90Metres, null);
assert.equal(empty.wallLengthPrecision, 0);
assert.equal(empty.wallLengthRecall, 0);

// A plausible, valid extra partition can leave every reference endpoint
// exactly in place. Bidirectional coverage must still catch it and its inverse.
const hallucinated = structuredClone(reference);
hallucinated.walls.push({ id: 'invented', x1: 225, y1: 50, x2: 225, y2: 350 });
assert.ok(compileFloorDraft(hallucinated, { calibration: qualityFixtures()[0].calibration, furnitureMetrics }).validGeometry);
const extra = scoreRecognition(reference, hallucinated, .02);
assert.equal(extra.wallEndpointP90Metres, 0);
assert.equal(extra.wallLengthPrecision, 1600 / 1900);
assert.equal(extra.wallLengthRecall, 1);
assert.equal(meetsQualityTargets(extra, true), false);
const missing = scoreRecognition(hallucinated, reference, .02);
assert.equal(missing.wallLengthPrecision, 1);
assert.equal(missing.wallLengthRecall, 1600 / 1900);
assert.equal(meetsQualityTargets(missing, true), false);

const line = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
const againstLine = (...walls) => scoreRecognition({ walls: [line(0, 0, 500, 0)] }, { walls }, .02);
assert.equal(againstLine(line(0, 0, 250, 0), line(500, 0, 230, 0)).wallLengthRecall, 1);
assert.equal(againstLine(line(0, 0, 250, 0), line(250, 0, 0, 0)).wallLengthRecall, .5);
assert.equal(againstLine(line(0, 7, 500, 7)).wallLengthRecall, 1);
assert.equal(againstLine(line(0, 8, 500, 8)).wallLengthRecall, 0);
assert.equal(againstLine(line(0, 0, 500, 10)).wallLengthRecall, .75);
assert.equal(againstLine(line(0, 0, 500, 100)).wallLengthRecall, 0);
assert.equal(againstLine(line(250, 5, 250, -5)).wallLengthPrecision, 0);
assert.throws(() => scoreRecognition(reference, reference, null), RangeError);

const bare = { ...reference, furniture: [] }, structure = { mode: 'structure' };
const structureScore = scoreRecognition(reference, bare, .02, { ...structure, compiledFurniture: [] });
assert.equal(structureScore.furnitureTypeAccuracy, null);
assert.equal(structureScore.furnitureFacingAccuracy, null);
assert.equal(structureScore.compiledFurnitureFacingAccuracy, null);
assert.equal(meetsQualityTargets(structureScore, true, structure), true);
assert.equal(meetsQualityTargets(extra, true, structure), false);
assert.equal(meetsQualityTargets(scoreRecognition(reference, bare, .02), true), false);

// The same footprints and types can be perfectly placed but face the wall.
const { recognition: cabinets, calibration } = qualityFixtures().find(f => f.id === 'cabinet-facing');
const reversed = structuredClone(cabinets);
for (const f of reversed.furniture) f.rotation += 180;
const repaired = compileFloorDraft(reversed, { calibration, furnitureMetrics });
assert.equal(repaired.validGeometry, true, JSON.stringify(repaired.issues));
const corrected = scoreRecognition(cabinets, reversed, .02, { compiledFurniture: repaired.displayRecognition.furniture });
assert.equal(corrected.furnitureFacingCount, 3);
assert.equal(corrected.furnitureTypeAccuracy, 1);
assert.equal(corrected.furnitureFacingAccuracy, 0);
assert.equal(corrected.compiledFurnitureFacingAccuracy, 1);
assert.equal(meetsQualityTargets(corrected, true), false, 'repairs must not mask poor raw recognition');
const degraded = scoreRecognition(cabinets, cabinets, .02, { compiledFurniture: reversed.furniture });
assert.equal(degraded.furnitureFacingAccuracy, 1);
assert.equal(degraded.compiledFurnitureFacingAccuracy, 0);
assert.equal(meetsQualityTargets(degraded, true), false, 'a bad automatic flip also fails');

const unit = { type: 'wardrobe', x: 200, y: 200, rotation: 355 };
const facingScore = (expected, actual) => scoreRecognition({ ...reference, furniture: expected }, { ...reference, furniture: actual }, .02);
const check = (...detected) => facingScore([unit], detected).furnitureFacingAccuracy;
assert.equal(check({ ...unit, rotation: 15 }), 1, 'wrap and inclusive 20° tolerance');
assert.equal(check({ ...unit, rotation: 15.01 }), 0);
assert.equal(check({ ...unit, rotation: -365 }), 1);
assert.equal(check({ ...unit, rotation: NaN }), 0);
assert.equal(check({ ...unit, x: 250 }), 1);
assert.equal(check({ ...unit, x: 251 }), 0);
assert.equal(check({ ...unit, type: 'unknown' }), 0);
assert.equal(check({ ...unit, type: 'sideboard' }), 0);
assert.equal(check(), 0);
assert.equal(check({ ...unit, rotation: 175 }, { ...unit, x: 201 }), 0, 'nearest location wins over better angle');
assert.equal(check({ ...unit, type: 'sideboard' }, { ...unit, x: 201 }), 1, 'match only the same type');
assert.equal(facingScore([unit, { ...unit, x: 205 }], [unit]).furnitureFacingAccuracy, .5, 'one prediction cannot match two cabinets');
const rug = { type: 'rug', x: 10, y: 10, rotation: 0 };
const symmetric = facingScore([rug], [{ ...rug, rotation: 90 }]);
assert.equal(symmetric.furnitureFacingAccuracy, null);
assert.ok(meetsQualityTargets(symmetric, true));
const row = Array.from({ length: 5 }, (_, i) => ({ ...unit, x: i * 90 + 95 }));
const four = facingScore(row, row.slice(1));
assert.equal(four.furnitureFacingAccuracy, .8);
assert.ok(meetsQualityTargets(four, true));
const hidden = facingScore([unit, ...row.slice(1).map(f => ({ ...f, type: 'rug' }))],
  [{ ...unit, type: 'unknown' }, ...row.slice(1).map(f => ({ ...f, type: 'rug' }))]);
assert.equal(hidden.furnitureTypeAccuracy, .8);
assert.equal(hidden.furnitureFacingAccuracy, 0);
assert.equal(meetsQualityTargets(hidden, true), false, 'unknown must not remove a required front');
console.log('AI reference scorer: wall coverage, openings, raw/compiled furniture facing and optional furniture; no model accuracy claim');
