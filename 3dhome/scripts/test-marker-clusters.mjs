import assert from 'node:assert/strict';
import { clusterMarkers, placeMarkerGroups } from '../js/marker-clusters.js';

let result = clusterMarkers([{ id: 'a', x: 43, y: 20 }, { id: 'b', x: 44, y: 20 }]);
assert.equal(result.clusters.length, 1);
assert.deepEqual(result.clusters[0].ids, ['a', 'b']);
result = clusterMarkers([{ id: 'a', x: 43, y: 20 }, { id: 'b', x: 55, y: 20 }], result.cells);
assert.equal(result.clusters.length, 1, '8px hysteresis preserves the cell across its edge');
result = clusterMarkers([{ id: 'a', x: 43, y: 20 }, { id: 'b', x: 56, y: 20 }], result.cells);
assert.equal(result.clusters.length, 0, 'crossing expanded cell boundary separates markers');
result = clusterMarkers([{ id: 'a', x: 20, y: 20 }, { id: 'b', x: 21, y: 20 }], new Map(), new Set(['a']));
assert.equal(result.clusters.length, 0, 'selected and dragged markers remain individually accessible');
assert.equal(result.singles.length, 2);
assert.equal(result.cells.has('a'), false);
assert.equal(clusterMarkers([], result.cells).cells.size, 0, 'removed markers do not retain stale cells');
assert.equal(clusterMarkers([{ id: 'a', x: NaN, y: 0 }]).singles.length, 0);
const dense = Array.from({ length: 30 }, (_, i) => ({ id: `device-${i}`, x: 110 + i % 5, y: 110 + i % 3 }));
const placed = placeMarkerGroups(dense, new Set(['device-0']), 390, 500);
assert.deepEqual(placed.placements.get('device-0'), { x: 110, y: 110 });
const boxes = [...placed.placements.values()].map((point) => ({ left: point.x - 22, right: point.x + 22, top: point.y - 22, bottom: point.y + 22 }));
for (let i = 0; i < boxes.length; i += 1) {
  for (const b of boxes.slice(i + 1)) {
    const a = boxes[i];
    assert.equal(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top, false);
  }
}
assert.equal(placed.overflow.length, 0);
assert.deepEqual(placeMarkerGroups(dense, new Set(['device-0']), 390, 500, placed.placements).placements, placed.placements);
assert.equal(placeMarkerGroups(dense, new Set(), 44, 44).overflow.length, 30);
console.log('marker cluster tests passed');
