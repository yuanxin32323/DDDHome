import { recognitionFixture, calibrationFixture } from './ai-fixtures.mjs';
import { frontAngle, frontOffset } from '../js/furniture-facing.js';

export function qualityFixtures() {
  const base = recognitionFixture(); base.rooms[0].name = '客厅';
  const cases = [];
  const add = (id, title, value, extra = {}) => cases.push({ id, title, recognition: value, calibration: calibrationFixture(), clarity: 'clear', ...extra });
  add('dimensioned', '清晰尺寸与基础家具', structuredClone(base));
  const noDimensions = structuredClone(base); noDimensions.dimensions = [];
  add('no-dimensions', '无尺寸图，人工标定', noDimensions);
  const rooms = structuredClone(base);
  rooms.walls = [['north-left', 50, 50, 300, 50], ['north-right', 300, 50, 550, 50], ['east', 550, 50, 550, 350],
    ['south-right', 550, 350, 300, 350], ['south-left', 300, 350, 50, 350], ['west', 50, 350, 50, 50], ['divider', 300, 50, 300, 350]]
    .map(([id, x1, y1, x2, y2]) => ({ id, x1, y1, x2, y2 }));
  rooms.openings[0] = { ...rooms.openings[0], wallId: 'north-left', x: 170 };
  rooms.openings.push({ id: 'interior-door', type: 'door', wallId: 'divider', x: 300, y: 230, width: 45 });
  rooms.rooms = [{ id: 'living', name: '客厅', x: 175, y: 160 }, { id: 'bedroom', name: '卧室', x: 425, y: 160 }];
  rooms.furniture.push({ id: 'bed', type: 'bed', name: '床', x: 425, y: 270, width: 100, depth: 90, rotation: 0 });
  add('two-rooms', '共享墙、交点与室内门', rooms);
  const slanted = structuredClone(base);
  slanted.walls = [['north', 50, 50, 500, 50], ['east', 500, 50, 550, 350], ['south', 550, 350, 50, 350], ['west', 50, 350, 50, 50]]
    .map(([id, x1, y1, x2, y2]) => ({ id, x1, y1, x2, y2 }));
  slanted.openings[1] = { ...slanted.openings[1], x: 525, y: 200 };
  slanted.dimensions[0] = { ...slanted.dimensions[0], x2: 500, lengthMeters: 9 };
  add('slanted', '斜墙与斜墙窗户', slanted, { calibration: { a: { x: 50, y: 50 }, b: { x: 500, y: 50 }, metres: 9, confirmed: true } });
  const concave = structuredClone(base);
  concave.walls = [['north', 50, 50, 550, 50], ['east', 550, 50, 550, 200], ['notch-h', 550, 200, 350, 200],
    ['notch-v', 350, 200, 350, 350], ['south', 350, 350, 50, 350], ['west', 50, 350, 50, 50]].map(([id, x1, y1, x2, y2]) => ({ id, x1, y1, x2, y2 }));
  concave.openings[1].y = 125; concave.openings[1].width = 45; concave.rooms[0].x = 220;
  add('concave', '凹形外轮廓', concave);
  add('blurred', '模糊扫描探索样本', structuredClone(base), { clarity: 'blurred', blur: 1.5 });
  const pdf = structuredClone(base); pdf.rooms[0].name = 'Living';
  add('pdf-page', 'PDF 第一页的实际栅格化结果', pdf, { pdfPage: 1 });
  const cabinets = structuredClone(base);
  cabinets.furniture = [
    { id: 'wardrobe', type: 'wardrobe', name: '衣柜', x: 531, y: 120, width: 30, depth: 90, rotation: 180 },
    { id: 'counter', type: 'counter', name: '橱柜', x: 340, y: 330, width: 132, depth: 32, rotation: 180 },
    { id: 'sideboard', type: 'sideboard', name: '餐边柜', x: 64, y: 200, width: 20, depth: 84, rotation: 0 },
  ];
  add('cabinet-facing', '三面靠墙柜体，柜门朝向室内', cabinets);
  return cases;
}

export const qualityThresholds = Object.freeze({
  wallEndpointP90Metres: .15, wallLengthPrecision: .95, wallLengthRecall: .95,
  openingF1: .85, furnitureTypeAccuracy: .8, furnitureFacingAccuracy: .8
});
export const wallTolerance = Object.freeze({ distanceMetres: .15, angleDegrees: 10 });
export const furnitureTolerance = Object.freeze({ distanceMetres: 1, angleDegrees: 20 });

// Project each candidate onto a measured wall. Clip it to the distance
// tolerance band first, then union the covered intervals so split/overlapping
// detections cannot pay for a different, missing stretch of wall.
function coveredFraction(measured, candidates, metresPerPixel) {
  let total = 0, covered = 0;
  const tolerance = wallTolerance.distanceMetres / metresPerPixel;
  const minCosine = Math.cos(wallTolerance.angleDegrees * Math.PI / 180);
  for (const wall of measured) {
    const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1, length = Math.hypot(dx, dy);
    if (!length) continue;
    total += length;
    const ux = dx / length, uy = dy / length, intervals = [];
    for (const c of candidates) {
      const vx = c.x2 - c.x1, vy = c.y2 - c.y1, span = Math.hypot(vx, vy);
      const projected = ux * vx + uy * vy;
      if (!span || Math.abs(projected) < span * minCosine) continue;
      const x = c.x1 - wall.x1, y = c.y1 - wall.y1;
      const start = ux * x + uy * y, distance = ux * y - uy * x, drift = ux * vy - uy * vx;
      let lo = 0, hi = 1;
      if (Math.abs(drift) < 1e-9) {
        if (Math.abs(distance) > tolerance) continue;
      } else {
        const t1 = (-tolerance - distance) / drift, t2 = (tolerance - distance) / drift;
        lo = Math.max(0, Math.min(t1, t2)); hi = Math.min(1, Math.max(t1, t2));
        if (lo >= hi) continue;
      }
      const a = start + lo * projected, b = start + hi * projected;
      intervals.push([Math.max(0, Math.min(a, b)), Math.min(length, Math.max(a, b))]);
    }
    let end = 0;
    for (const [left, right] of intervals.sort((a, b) => a[0] - b[0])) {
      covered += Math.max(0, right - Math.max(left, end));
      end = Math.max(end, right);
    }
  }
  return total ? Math.min(1, covered / total) : 0;
}

// Match on type and position only. Do not choose the more flattering angle
// among nearby repeated units, or drop missing / unknown items from the truth.
function facingAccuracy(targets, predictions, metresPerPixel) {
  if (!targets.length) return null;
  const used = new Set();
  let correct = 0;
  for (const item of targets) {
    let best = null, distance = Infinity;
    for (const candidate of predictions) {
      if (used.has(candidate) || candidate.type !== item.type) continue;
      const gap = Math.hypot(item.x - candidate.x, item.y - candidate.y) * metresPerPixel;
      if (gap <= furnitureTolerance.distanceMetres && gap < distance) {
        best = candidate; distance = gap;
      }
    }
    if (!best) continue;
    used.add(best);
    const expected = frontAngle(item), actual = frontAngle(best);
    if (expected === null || actual === null) continue;
    const difference = Math.abs(expected - actual);
    if (Math.min(difference, 360 - difference) <= furnitureTolerance.angleDegrees) correct++;
  }
  return correct / targets.length;
}

export function meetsQualityTargets(score, validGeometry, { mode = 'layered' } = {}) {
  const facingOK = score.furnitureFacingCount === 0 ||
    (score.furnitureFacingAccuracy >= qualityThresholds.furnitureFacingAccuracy &&
     (score.compiledFurnitureFacingAccuracy === undefined ||
      score.compiledFurnitureFacingAccuracy >= qualityThresholds.furnitureFacingAccuracy));
  return validGeometry && score.wallEndpointP90Metres !== null &&
    score.wallEndpointP90Metres <= qualityThresholds.wallEndpointP90Metres &&
    score.wallLengthPrecision >= qualityThresholds.wallLengthPrecision &&
    score.wallLengthRecall >= qualityThresholds.wallLengthRecall &&
    score.openingF1 >= qualityThresholds.openingF1 &&
    (mode === 'structure' || (score.furnitureTypeAccuracy >= qualityThresholds.furnitureTypeAccuracy && facingOK));
}

export function scoreRecognition(expected, actual, metresPerPixel, { mode = 'layered', compiledFurniture } = {}) {
  if (!Number.isFinite(metresPerPixel) || metresPerPixel <= 0) throw new RangeError('A valid scale is required for recognition scoring');
  const percentile = values => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * .9) - 1] : 0;
  const points = value => (value.walls || []).flatMap(w => [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]);
  const reference = points(expected), predicted = points(actual);
  const distances = reference.map(point => predicted.length ? Math.min(...predicted.map(p => Math.hypot(point.x - p.x, point.y - p.y))) * metresPerPixel : null);
  const truthOpenings = expected.openings || [], found = actual.openings || [], used = new Set();
  let matches = 0;
  for (const item of truthOpenings) {
    const candidates = found.map((p, index) => ({ p, index, distance: Math.hypot(item.x - p.x, item.y - p.y) * metresPerPixel }))
      .filter(v => !used.has(v.index) && v.p.type === item.type && v.distance <= .3 && Math.abs(v.p.width - item.width) * metresPerPixel <= .25)
      .sort((a, b) => a.distance - b.distance);
    if (candidates.length) { matches++; used.add(candidates[0].index); }
  }
  const precision = found.length ? matches / found.length : truthOpenings.length ? 0 : 1;
  const recall = truthOpenings.length ? matches / truthOpenings.length : found.length ? 0 : 1;
  const expectedFurniture = mode === 'structure' ? [] : expected.furniture || [];
  const actualFurniture = mode === 'structure' ? [] : actual.furniture || [], seen = new Set();
  let correct = 0;
  for (const item of expectedFurniture) {
    const near = actualFurniture.map((p, index) => ({ p, index, distance: Math.hypot(item.x - p.x, item.y - p.y) * metresPerPixel }))
      .filter(v => !seen.has(v.index) && v.distance <= furnitureTolerance.distanceMetres).sort((a, b) => a.distance - b.distance)[0];
    if (near) { seen.add(near.index); if (near.p.type === item.type) correct++; }
  }
  const targets = expectedFurniture.filter(item => frontOffset(item.type) !== null);
  const endpointP90 = distances.includes(null) ? null : percentile(distances);
  return { wallEndpointP90Metres: endpointP90,
    wallLengthPrecision: coveredFraction(actual.walls || [], expected.walls || [], metresPerPixel),
    wallLengthRecall: coveredFraction(expected.walls || [], actual.walls || [], metresPerPixel),
    openingPrecision: precision, openingRecall: recall,
    openingF1: precision + recall ? 2 * precision * recall / (precision + recall) : 0,
    furnitureFacingCount: targets.length,
    furnitureFacingAccuracy: facingAccuracy(targets, actualFurniture, metresPerPixel),
    ...(compiledFurniture !== undefined && {
      compiledFurnitureFacingAccuracy: facingAccuracy(targets, compiledFurniture, metresPerPixel)
    }),
    furnitureTypeAccuracy: mode === 'structure' ? null
      : expectedFurniture.length || actualFurniture.length ? correct / Math.max(expectedFurniture.length, actualFurniture.length) : 1 };
}
