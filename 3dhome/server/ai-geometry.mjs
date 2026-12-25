/** Bounded, data-only contracts for untrusted vision results and AI-created floors. */
import { buildRecognizedZones } from '../js/areas.js';
import { WALL_T } from '../js/constants.js';

export const CATALOG = Object.freeze(['sofa', 'coffeeTable', 'loungeChair', 'tv', 'diningSet', 'bed',
  'nightstand', 'wardrobe', 'sideboard', 'toilet', 'sink', 'desk', 'officeChair', 'fridge',
  'counter', 'bench', 'rack', 'fan', 'wallAc', 'treadmill', 'curtain', 'rollerBlind', 'rug', 'box']);
const LIMITS = { walls: 300, openings: 200, rooms: 100, furniture: 300, dimensions: 40 };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (value, key, fallback) => Object.hasOwn(value, key) ? value[key] : fallback;

export class GeometryValidationError extends RangeError {
  constructor(message) { super(message); this.status = 400; this.code = 'invalid_request'; }
}
const invalid = message => { throw new GeometryValidationError(message); };

export function number(value, name, minimum = -500, maximum = 500) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) invalid(`${name} 超出有效范围`);
  return value;
}

function label(value, fallback = '', limit = 120) {
  if (typeof value !== 'string') invalid('名称必须是文字');
  return value.trim().slice(0, limit) || fallback;
}

function readRecognitionItem(kind, item, index, width, height, ids, draft = false) {
  if (!record(item)) invalid(`${kind === 'rooms' ? '区域名称' : kind} 包含无效对象`);
  const id = field(item, 'id', `${kind}-${index + 1}`);
  if (typeof id !== 'string' || !id.trim() || id.length > 80 || ids.has(id)) invalid('识别对象标识缺失或重复');
  const out = { id, name: label(field(item, 'name', '')) };
  for (const axis of ['walls', 'dimensions'].includes(kind) ? ['x1', 'y1', 'x2', 'y2'] : ['x', 'y']) {
    out[axis] = number(item[axis], axis, 0, axis.startsWith('x') ? width : height);
  }
  if (kind === 'walls') {
    if (!draft && Math.hypot(out.x2 - out.x1, out.y2 - out.y1) < 1) invalid('墙线端点重合');
    if (item.thickness != null) out.thickness = number(item.thickness, '墙厚像素', .5, 200);
  } else if (kind === 'openings') {
    if (!['door', 'window'].includes(item.type)) invalid('门窗类型无效');
    out.type = item.type; out.wallId = label(field(item, 'wallId', ''), '', 80);
    out.width = number(item.width, '门窗像素宽度', 1, Math.max(width, height));
    if (item.type === 'door' && item.inferred === true) out.inferred = true;
    for (const key of ['height', 'sillHeight']) if (Object.hasOwn(item, key)) out[key] = number(item[key], key, key === 'sillHeight' ? 0 : .1, 10);
  } else if (kind === 'furniture') {
    out.type = label(field(item, 'type', ''), 'unknown', 60);
    for (const key of ['width', 'depth']) out[key] = number(item[key], key, 1, Math.max(width, height));
    out.rotation = number(field(item, 'rotation', 0), '旋转角度', -3600, 3600);
    if (Object.hasOwn(item, 'height')) out.height = number(item.height, '家具高度', .02, 10);
  } else if (kind === 'dimensions') out.lengthMeters = number(item.lengthMeters, '标注长度', .05, 500);
  ids.add(id);
  return out;
}

/** Image coordinates are pixels, origin top-left; vertical dimensions are metres. */
export function validateRecognition(data, width, height, { draft = false } = {}) {
  if (!record(data) || data.version !== 1) invalid('模型没有返回有效的户型识别数据（version 1）');
  number(width, '图片宽度', 16, 2400); number(height, '图片高度', 16, 2400);
  const result = { version: 1, imageWidth: width, imageHeight: height }, ids = new Set();
  for (const [kind, limit] of Object.entries(LIMITS)) {
    const values = field(data, kind, []);
    const title = kind === 'rooms' ? '区域名称' : kind;
    if (!Array.isArray(values) || values.length > limit) invalid(`${title} 数量超出上限`);
    result[kind] = Array.from(values, (item, index) => readRecognitionItem(kind, item, index, width, height, ids, draft));
  }
  if (!draft && !result.walls.length) invalid('图片中没有识别出墙体，请使用清晰的户型平面图');
  const warnings = field(data, 'warnings', []);
  if (!Array.isArray(warnings)) invalid('识别提示格式无效');
  result.warnings = warnings.slice(0, 30).map(value => label(value, '', 300));
  return result;
}

/** Only a user-edited draft can lock a facing. AI output and final floors
 * deliberately go through separate allowlists that never copy this flag. */
export function validateDraftRecognition(data, width, height) {
  const result = validateRecognition(data, width, height, { draft: true });
  for (const [index, item] of result.furniture.entries()) {
    const source = data.furniture[index];
    if (!Object.hasOwn(source, 'facingLocked')) continue;
    if (typeof source.facingLocked !== 'boolean') invalid('家具朝向锁定状态须为布尔值');
    item.facingLocked = source.facingLocked;
  }
  return result;
}

/** A second provider response may contribute furniture only, never geometry or bindings. */
export function validateFurnitureLayer(data, structure) {
  if (!record(data) || data.version !== 1 || !Array.isArray(data.furniture) || data.furniture.length > LIMITS.furniture) {
    invalid('家具识别数据无效');
  }
  const ids = new Set(), furniture = [];
  for (const [index, raw] of data.furniture.entries()) {
    try {
      furniture.push(readRecognitionItem('furniture', raw, index, structure.imageWidth, structure.imageHeight, ids));
    } catch (error) {
      if (!(error instanceof GeometryValidationError)) throw error;
      // Skip just the invalid optional object. The strict draft/floor validators are unchanged.
    }
  }
  // The two independent calls do not know each other's IDs. Never rename a wall.
  const reserved = new Set(['walls', 'openings', 'rooms', 'dimensions'].flatMap(kind => structure[kind].map(item => item.id)));
  let next = 0;
  for (const item of furniture) {
    if (!reserved.has(item.id)) continue;
    do { item.id = 'ai-furniture-' + (++next); } while (ids.has(item.id) || reserved.has(item.id));
  }
  return furniture;
}

export function validateCalibration(value, width, height) {
  if (!record(value) || value.confirmed !== true) invalid('请先确认实际比例');
  for (const key of ['a', 'b']) {
    if (!record(value[key])) invalid('请选择两个标定点');
    number(value[key].x, '标定点 X', 0, width); number(value[key].y, '标定点 Y', 0, height);
  }
  number(value.metres, '实际长度', .05, 500);
  const distance = Math.hypot(value.a.x - value.b.x, value.a.y - value.b.y);
  if (distance < 5) invalid('标定点距离过近，请选择较长的尺寸线');
  return value.metres / distance;
}

function projection(point, wall) {
  const dx = wall.x2 - wall.x1, dz = wall.z2 - wall.z1, length = Math.hypot(dx, dz);
  return { along: ((point.x - wall.x1) * dx + (point.z - wall.z1) * dz) / length,
    distance: Math.abs((point.x - wall.x1) * dz - (point.z - wall.z1) * dx) / length, length };
}

function validateWallTopology(walls) {
  const segments = [...walls.values()];
  for (let index = 0; index < segments.length; index++) {
    const a = segments[index], ax = a.x2 - a.x1, az = a.z2 - a.z1;
    for (const b of segments.slice(index + 1)) {
      const bx = b.x2 - b.x1, bz = b.z2 - b.z1, cx = b.x1 - a.x1, cz = b.z1 - a.z1;
      const denominator = ax * bz - az * bx;
      if (Math.abs(denominator) < 1e-9) {
        if (Math.abs(cx * az - cz * ax) / Math.hypot(ax, az) < .001) {
          const length = Math.hypot(ax, az), first = (cx * ax + cz * az) / length;
          const last = ((b.x2 - a.x1) * ax + (b.z2 - a.z1) * az) / length;
          if (Math.min(length, Math.max(first, last)) - Math.max(0, Math.min(first, last)) > .002) invalid('墙线重复或部分重叠');
        }
        continue;
      }
      const t = (cx * bz - cz * bx) / denominator, u = (cx * az - cz * ax) / denominator;
      if (t >= -.00001 && t <= 1.00001 && u >= -.00001 && u <= 1.00001
          && (Math.min(Math.abs(t), Math.abs(1 - t)) * Math.hypot(ax, az) > .002
              || Math.min(Math.abs(u), Math.abs(1 - u)) * Math.hypot(bx, bz) > .002)) invalid('墙体交点未拆分为共同端点');
    }
  }
  const graph = new Map(), points = new Map();
  const node = (x, z) => {
    const point = [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000], key = point.join(',');
    points.set(key, point); if (!graph.has(key)) graph.set(key, new Set()); return key;
  };
  for (const wall of segments) {
    const a = node(wall.x1, wall.z1), b = node(wall.x2, wall.z2);
    graph.get(a).add(b); graph.get(b).add(a);
  }
  const seen = new Set(); let hasCycle = false;
  for (const start of graph.keys()) {
    if (seen.has(start)) continue;
    const stack = [[start, null]];
    while (stack.length) {
      const [current, parent] = stack.pop();
      if (seen.has(current)) { hasCycle = true; continue; }
      seen.add(current);
      for (const neighbor of graph.get(current)) if (neighbor !== parent) stack.push([neighbor, current]);
    }
  }
  if (!hasCycle) invalid('外墙轮廓未闭合');
  const faces = [], directed = new Set();
  for (const [a, neighbors] of graph) for (const b of neighbors) {
    const start = [a, b], startKey = `${a}|${b}`;
    if (directed.has(startKey)) continue;
    let edge = start, closed = false; const vertices = [];
    for (let step = 0; step < walls.size * 2 + 2; step++) {
      const edgeKey = edge.join('|'); if (directed.has(edgeKey)) break;
      directed.add(edgeKey);
      const [from, to] = edge, pivot = points.get(to);
      vertices.push(points.get(from));
      const ordered = [...graph.get(to)].sort((left, right) => {
        const l = points.get(left), r = points.get(right);
        return Math.atan2(l[1] - pivot[1], l[0] - pivot[0]) - Math.atan2(r[1] - pivot[1], r[0] - pivot[0]);
      });
      edge = [to, ordered[(ordered.indexOf(from) - 1 + ordered.length) % ordered.length]];
      if (edge.join('|') === startKey) { closed = true; break; }
    }
    if (closed && vertices.length >= 3) {
      const area = Math.abs(vertices.reduce((sum, point, index) => {
        const next = vertices[(index + 1) % vertices.length]; return sum + point[0] * next[1] - next[0] * point[1];
      }, 0)) / 2;
      if (area >= .1) faces.push({ area, vertices });
    }
  }
  if (!faces.length) invalid('外墙轮廓面积无效');
  const outer = faces.reduce((largest, face) => face.area > largest.area ? face : largest).vertices;
  for (const point of points.values()) {
    let inside = false, boundary = false;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length], dx = b[0] - a[0], dz = b[1] - a[1], lengthSq = dx * dx + dz * dz;
      if (lengthSq) {
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq));
        boundary ||= Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dz) < .06;
      }
      if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    if (!inside && !boundary) invalid('存在外墙轮廓之外的墙线');
  }
}

// Never accept client polygons or device bindings as trusted floor data.
function validatedZones(floor, result, ids) {
  const zones = floor.zones ?? [];
  if (Object.hasOwn(floor, 'rooms') || !Array.isArray(zones)) invalid('区域数据无效');
  // Each edge occurs on at most two faces and each face has >= 3 edges.
  if (zones.length > LIMITS.rooms + Math.floor(result.walls.length * 2 / 3)) invalid('区域数量超出上限');
  const submitted = new Map();
  let pending = 0;
  const pins = [];
  for (const item of zones) {
    if (!record(item) || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 120 || ids.has(item.id)) invalid('区域标识缺失或重复');
    ids.add(item.id);
    if (item.entityId != null || Object.keys(item).some(key => !['id', 'name', 'x', 'z', 'entityId', 'points', 'fromWalls'].includes(key))) {
      invalid('AI 建模不能创建区域绑定或额外属性');
    }
    if (Object.hasOwn(item, 'fromWalls') && item.fromWalls !== true) invalid('区域来源无效');
    if (!Array.isArray(item.points) || item.points.length > result.walls.length) invalid('区域边界无效');
    if (!item.points.length && ++pending > LIMITS.rooms) invalid('待确认区域数量超出上限');
    submitted.set(item.id, item);
    const pin = { id: item.id, name: label(field(item, 'name', '')), x: number(item.x, '区域 X'), z: number(item.z, '区域 Z') };
    if (!item.fromWalls) pins.push(pin);
  }
  const rebuilt = buildRecognizedZones(result, pins);
  if (submitted.size) {
    if (submitted.size !== rebuilt.length) invalid('区域数量与闭合墙线不一致');
    for (const zone of rebuilt) {
      const item = submitted.get(zone.id);
      if (!item || item.x !== zone.x || item.z !== zone.z || (item.fromWalls && item.name !== zone.name) ||
          item.points.length !== zone.points.length || zone.points.some(({ x, z }, i) =>
            !record(item.points[i]) || item.points[i].x !== x || item.points[i].z !== z)) invalid('区域边界与闭合墙线不一致');
    }
  }
  return rebuilt;
}

/** Validate a generated floor before it is added to the project. */
export function validateFloor(floor, { editable = false } = {}) {
  if (!record(floor)) invalid('楼层草稿无效');
  const result = { name: label(field(floor, 'name', 'AI 户型'), 'AI 户型'), floorHeight: number(floor.floorHeight, '层高', 1, 10) };
  const ids = new Set(), walls = new Map();
  for (const [kind, limit] of Object.entries({ walls: 900, doors: 200, windows: 200, furniture: 300 })) {
    const items = field(floor, kind, []);
    if (!Array.isArray(items) || items.length > limit) invalid(`${kind} 数量无效`);
    result[kind] = [];
    for (const item of items) {
      if (!record(item)) invalid('草稿对象无效');
      const id = item.id;
      if (typeof id !== 'string' || !id || id.length > 120 || ids.has(id)) invalid('草稿包含重复或无效标识');
      ids.add(id);
      const out = { id, name: label(field(item, 'name', '')) };
      for (const key of kind === 'walls' ? ['x1', 'z1', 'x2', 'z2'] : ['x', 'z']) out[key] = number(item[key], key);
      if (kind === 'walls') {
        const length = Math.hypot(out.x2 - out.x1, out.z2 - out.z1);
        if (length <= 0 || (!editable && length < .15) || length > 200) invalid('墙体长度须为 0.15～200 米');
        out.height = number(item.height, '墙高', 1, 10);
        out.thickness = WALL_T;
        if (out.height > result.floorHeight + 1e-6) invalid('墙体超出层高');
        walls.set(id, out);
      } else if (['doors', 'windows'].includes(kind)) {
        out.wallId = item.wallId;
        if (!walls.has(out.wallId)) invalid('门窗缺少所属墙体');
        out.width = number(item.width, '门窗宽度', .2, 20); out.height = number(item.height, '门窗高度', .1, 10);
        out.rotY = number(item.rotY, '门窗方向', -20, 20);
        const sill = kind === 'windows' ? number(field(item, 'sillHeight', 0), '窗台高度', 0, 10) : 0;
        if (kind === 'windows') out.sillHeight = sill;
        const wall = walls.get(out.wallId), { along, distance, length } = projection(out, wall);
        const tolerance = editable ? .0025 : .001; // Imported centers and widths round to 1 mm.
        if (distance > .02 || along - out.width / 2 < -tolerance || along + out.width / 2 > length + tolerance) invalid('门窗超出所属墙体');
        if (sill + out.height > wall.height + .001) invalid('门窗顶部超出墙高');
        const expected = -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1);
        if (Math.abs(Math.sin(out.rotY - expected)) > .01) invalid('门窗方向与所属墙体不一致');
      } else if (kind === 'furniture') {
        if (!CATALOG.includes(item.type)) invalid('请确认未知家具的模型类型');
        out.type = item.type; out.rotY = number(field(item, 'rotY', 0), '家具方向', -100, 100);
        out.y = number(field(item, 'y', 0), '家具高度', -10, 10);
        if (!record(item.scale)) invalid('家具缩放无效');
        out.scale = Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, number(item.scale[axis], '家具缩放', .01, 30)]));
        out.entityId = null;
      }
      result[kind].push(out);
    }
  }
  // The editor supports open wall runs and incomplete outlines. Keep all
  // object, binding, coordinate and zone validation even for editable floors.
  if (!editable) {
    if (!walls.size) invalid('楼层必须包含墙体');
    validateWallTopology(walls);
    const intervals = new Map();
    for (const opening of [...result.doors, ...result.windows]) {
      const { along } = projection(opening, walls.get(opening.wallId));
      const interval = [along - opening.width / 2, along + opening.width / 2], others = intervals.get(opening.wallId) || [];
      if (others.some(other => Math.min(interval[1], other[1]) - Math.max(interval[0], other[0]) > .01)) invalid('同一墙体上的门窗发生重叠');
      others.push(interval); intervals.set(opening.wallId, others);
    }
  }
  const xs = [...walls.values()].flatMap(wall => [wall.x1, wall.x2]), zs = [...walls.values()].flatMap(wall => [wall.z1, wall.z2]);
  if (!editable && (Math.max(...xs) - Math.min(...xs) < .2 || Math.max(...zs) - Math.min(...zs) < .2)) invalid('户型范围无效');
  result.floorBounds = walls.size
    ? { minX: Math.min(...xs) - .4, maxX: Math.max(...xs) + .4, minZ: Math.min(...zs) - .4, maxZ: Math.max(...zs) + .4 }
    : { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  for (const key of ['devices', 'deviceCollections', 'sceneTags']) {
    if (Object.hasOwn(floor, key) && floor[key] !== null && (!Array.isArray(floor[key]) || floor[key].length)) invalid('AI 建模不能创建智能设备、绑定或场景');
    result[key] = [];
  }
  result.zones = validatedZones(floor, result, ids);
  return result;
}
