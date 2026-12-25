import test from 'node:test';
import assert from 'node:assert/strict';
import { findOuterLoop, pointInPolygon, polygonArea } from '../js/draw-geom.js';
import { validAreaBoundary } from '../js/areas.js';
import { floorShapeGeometry } from '../js/floor-geometry.js';

function line(...points) {
  return points.slice(1).map(([x2, z2], i) => ({ x1: points[i][0], z1: points[i][1], x2, z2 }));
}

const reverse = ({ x1, z1, x2, z2 }) => ({ x1: x2, z1: z2, x2: x1, z2: z1 });
const rectangle = line([0,0], [2,0], [8,0], [8,6], [0,6], [0,0]);
const inside = (8 - .12) * (6 - .12); // 60 mm inward from each wall centreline.

function checkPlate(walls, expected) {
  const original = structuredClone(walls);
  for (const input of [walls, [...walls].reverse(), walls.map(reverse), walls.map(reverse).reverse()]) {
    const plate = floorShapeGeometry(input);
    assert.ok(plate, 'a bounded floor is expected');
    const { geometry, points } = plate;
    try {
      assert.ok(validAreaBoundary(points));
      assert.ok(Math.abs(Math.abs(polygonArea(points)) - expected) < 1e-6);
      const { index, attributes: { position } } = geometry;
      let covered = 0;
      for (let i = 0; i < index.count; i += 3) {
        const triangle = [0, 1, 2].map(offset => {
          const v = index.getX(i + offset);
          return { x: position.getX(v), z: position.getZ(v) };
        });
        covered += Math.abs(polygonArea(triangle));
      }
      assert.ok(Math.abs(covered - expected) < 1e-4, 'triangulated area ' + covered + ' vs ' + expected);
    } finally {
      geometry.dispose();
    }
  }
  assert.deepEqual(walls, original);
}

test('free partitions, unsplit T-junctions and crossed partitions never cut the floor', () => {
  const branch = line([2,0], [2,2], [4,2], [4,3]);
  const loop = findOuterLoop([...rectangle, ...branch]);
  assert.equal(loop.area, 48);
  assert.ok(validAreaBoundary(loop.points));
  checkPlate([...rectangle, ...branch], inside);
  const spine = line([2,0], [2,6]);
  checkPlate([...rectangle, ...spine], inside);
  checkPlate([...rectangle, ...spine, ...line([0,3], [8,3]), reverse(spine[0])], inside);
});

test('a re-entrant corner stays outside even with an unfinished wall against it', () => {
  const walls = line([0,0], [2,0], [8,0], [8,6], [5,6], [5,3], [3,3], [3,6], [0,6], [0,0]);
  walls.push(...line([2,0], [2,4], [3,4]));
  checkPlate(walls, inside - (2 + .12) * 3);
  const plate = floorShapeGeometry(walls);
  assert.ok(!pointInPolygon(4, 5, plate.points));
  plate.geometry.dispose();
});

test('a small exterior gap does not make an enclosed partition win', () => {
  for (const x of [7.995, 8.021]) {
    const walls = [...line([0,0], [x,0]), ...line([x + .005,0], [8,6], [0,6], [0,0])];
    checkPlate([...walls, ...line([2,0], [2,6])], inside);
  }
});

test('a shared corner or a single connecting wall does not create a folded perimeter', () => {
  for (const x of [8, 10]) {
    const extra = line([x,6], [x+2,6], [x+2,8], [x,8], [x,6]);
    if (x > 8) extra.push(...line([8,6], [x,6]));
    checkPlate([...rectangle, ...extra], inside);
  }
});

test('a neck narrower than two insets keeps its simple centreline outline', () => {
  checkPlate(line([0,0], [2,0], [2,1.95], [4,1.95], [4,0], [6,0], [6,4],
    [4,4], [4,2], [2,2], [2,4], [0,4], [0,0]), 16.1);
});

test('use unsplit crossings at the corners but never invent a missing wall', () => {
  const walls = [...line([-1,0], [9,0]), ...line([8,-1], [8,7]),
    ...line([9,6], [-1,6]), ...line([0,7], [0,-1])];
  checkPlate(walls, inside);
  assert.equal(floorShapeGeometry(walls.slice(1)), null);
  assert.equal(floorShapeGeometry([]), null);
});
