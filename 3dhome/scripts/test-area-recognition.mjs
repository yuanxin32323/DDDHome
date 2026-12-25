import assert from 'node:assert/strict';
import test from 'node:test';
import { areaAt, containsPoint, deviceArea, deviceAreaName, assignDeviceArea, buildRecognizedZones, validAreaBoundary } from '../js/areas.js';
import { zoneStatus, zoneOccupied } from '../js/home-logic.js';
import { polygonArea } from '../js/draw-geom.js';
import { normalizeWalls } from '../js/wall-topology.js';

const box = (left, top, right, bottom) => [
  { x: left, z: top }, { x: right, z: top }, { x: right, z: bottom }, { x: left, z: bottom },
];
const walls = (points, prefix = 'wall') => points.map(({ x: x1, z: z1 }, i) => {
  const { x: x2, z: z2 } = points[(i + 1) % points.length];
  return { id: prefix + i, x1, z1, x2, z2 };
});
const pin = (id, x, z) => ({ id, name: id, x, z });
const square = box(0, 0, 4, 4);
const divider = { id: 'divider', x1: 2, z1: 0, x2: 2, z2: 4 };

test('手动归属按 ID 统一安防和设备分区，同名区域无唯一对应时不误判', () => {
  const left = { id: 'left', name: '客厅', points: square };
  const right = { id: 'right', name: '书房', points: box(4, 0, 8, 4) };
  const zones = [left, right];
  const d = { type: 'binary_sensor', deviceClass: 'motion', on: true, x: 1, z: 2, room: '书房', zoneId: right.id };
  assignDeviceArea(d, zones);
  assert.equal(d.zoneId, right.id);
  right.name = '办公室';
  assert.equal(deviceAreaName(d, zones), right.name);
  assert.equal(zoneStatus(left, [d], null, zones), 'idle');
  assert.equal(zoneOccupied(right, [d], null, zones), true);
  d.roomAuto = true;
  assignDeviceArea(d, zones);
  assert.ok(!('zoneId' in d));
  assert.equal(zoneStatus(left, [d], null, zones), 'occupied');
  assert.equal(deviceArea({ room: '客厅', x: 5, z: 2 }, zones), right);
  assert.equal(deviceArea({ room: '客厅' }, [left, { ...right, name: '客厅' }]), null);
});

function checkArea(zone, area) {
  assert.ok(validAreaBoundary(zone.points), zone.name + ' must have a simple boundary');
  assert.ok(containsPoint(zone.points, zone), zone.name + ' must contain its own label');
  assert.equal(Math.abs(polygonArea(zone.points)), area);
}

function recognized({ walls, rooms }) {
  return buildRecognizedZones({ walls: normalizeWalls(walls, .001, 1800) }, rooms);
}

test('相邻区域按 T 形交点拆分，分离且反向的墙圈仍独立匹配，不取外包轮廓', () => {
  const floor = {
    walls: [...walls(square), divider, ...walls(box(6, 0, 9, 3).reverse(), 'other')],
    rooms: [pin('左', 1, 1), pin('右', 3, 1), pin('独立', 7, 1)],
  };
  const before = structuredClone(floor);
  const zones = recognized(floor);
  assert.equal(zones.length, 3);
  for (const label of floor.rooms) {
    const zone = areaAt(zones, label);
    assert.equal(zone?.id, label.id);
    checkArea(zone, label.id === '独立' ? 9 : 8);
  }
  assert.equal(areaAt(zones, { x: 5, z: 1 }), null);
  assert.deepEqual(floor, before);
});

test('未封闭的内部短隔墙不会让外墙圈折返或丢失', () => {
  const [zone] = recognized({ walls: [...walls(square), { ...divider, z2: 1 }], rooms: [pin('书房', 1, 2)] });
  checkArea(zone, 16);
});

test('257 边闭合轮廓不被截断', () => {
  const points = Array.from({ length: 257 }, (_, i) => {
    const angle = i * 2 * Math.PI / 257;
    return { x: 10 * Math.cos(angle), z: 10 * Math.sin(angle) };
  });
  const [zone] = recognized({ walls: walls(points), rooms: [pin('展厅', 0, 0)] });
  assert.ok(validAreaBoundary(zone.points));
  assert.ok(Math.abs(Math.abs(polygonArea(zone.points)) - polygonArea(points)) < .1);
});

test('多个名称共用一个墙圈、标签位于共边或嵌套区域时不猜测边界', () => {
  for (const { segments, labels } of [
    { segments: walls(square), labels: [pin('起居', 1, 1), pin('餐厅', 3, 1)] },
    { segments: [...walls(square), divider], labels: [pin('共边', 2, 2)] },
    { segments: [...walls(square), ...walls(box(1, 1, 3, 3), 'inner')], labels: [pin('嵌套', 2, 2)] },
  ]) {
    const zones = recognized({ walls: segments, rooms: labels });
    assert.deepEqual(zones.map(({ id, name, x, z, points }) => ({ id, name, x, z, points })),
      labels.map(label => ({ ...label, points: [] })));
  }
});
