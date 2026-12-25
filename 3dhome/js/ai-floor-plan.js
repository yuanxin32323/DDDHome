/** Image recognition -> validated, editable v5 floor. No app state or DOM imports. */
import { FURNITURE_CATALOG } from './defaults.js';
import { WALL_H, WALL_T } from './constants.js';
import { findOuterLoop, projectPointToSegment, pointInPolygon } from './draw-geom.js';
import { normalizeWalls } from './wall-topology.js';
import { hasBoundary, buildRecognizedZones } from './areas.js';
import { isFixtureLabel, repairWallSteps } from './ai-repair.js';
import { createFurnitureReview } from './furniture-orientation.js';

export { normalizeWalls };

const types = new Set(FURNITURE_CATALOG.map(item => item.type));
const round = value => Math.round(value * 1000) / 1000;
const valid = value => typeof value === 'number' && Number.isFinite(value);

export function calibrationScale(calibration, width, height) {
  if (!calibration?.confirmed || !valid(calibration.metres) || calibration.metres < .05 || calibration.metres > 500) return null;
  const { a, b } = calibration;
  if (![a, b].every(p => p && valid(p.x) && valid(p.y) && p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height)) return null;
  const pixels = Math.hypot(a.x - b.x, a.y - b.y);
  return pixels >= 5 ? calibration.metres / pixels : null;
}

export function compileFloorDraft(recognition, options = {}) {
  const issues = [], repairs = [], skippedFurniture = [];
  const { autoRepair = true, autoOrient = true, includeFurniture = true } = options;
  const issue = (level, message, kind = null, id = null) => issues.push({ level, message, kind, id });
  const width = recognition?.imageWidth, height = recognition?.imageHeight;
  const empty = { floor: null, issues, canApply: false, validGeometry: false, scale: null, repairs, skippedFurniture, displayRecognition: recognition };
  if (!valid(width) || !valid(height) || width < 16 || height < 16 || width > 2400 || height > 2400) {
    issue('error', '图片尺寸无效'); return empty;
  }
  const scale = calibrationScale(options.calibration, width, height);
  if (!scale) issue('error', '请在原图上确认一段实际长度后应用');
  const s = scale || 10 / width;
  const heightMetres = options.floorHeight ?? WALL_H;
  if (!valid(heightMetres) || heightMetres < 1 || heightMetres > 10) { issue('error', '层高须为 1～10 米'); return empty; }
  const world = (x, y) => ({ x: round((x - width / 2) * s), z: round((y - height / 2) * s) });
  const ids = new Set();
  const source = {};
  const limits = { walls: 300, openings: 200, rooms: 100, furniture: 300, dimensions: 40 };
  for (const [kind, limit] of Object.entries(limits)) {
    const array = kind === 'furniture' && !includeFurniture ? [] : recognition[kind] || [];
    if (!Array.isArray(array) || array.length > limit) { issue('error', `${kind === 'rooms' ? '区域名称' : kind} 数量无效`); return empty; }
    source[kind] = [];
    for (const item of array) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 80 || ids.has(item.id)) {
        issue('error', '对象标识缺失或重复', kind, item?.id); continue;
      }
      ids.add(item.id);
      const axes = ['walls', 'dimensions'].includes(kind) ? ['x1', 'y1', 'x2', 'y2'] : ['x', 'y'];
      if (axes.some(axis => !valid(item[axis]) || item[axis] < 0 || item[axis] > (axis[0] === 'x' ? width : height))) {
        issue('error', '坐标必须在图片范围内', kind, item.id); continue;
      }
      source[kind].push(item);
    }
  }
  const rawWalls = source.walls.map(item => {
    const a = world(item.x1, item.y1), b = world(item.x2, item.y2);
    return { id: item.id, name: item.name || '墙体', x1: a.x, z1: a.z, x2: b.x, z2: b.z,
      height: heightMetres, thickness: WALL_T };
  });
  if (autoRepair && scale) {
    repairWallSteps(rawWalls, source.openings.map(o => ({ ...world(o.x, o.y), wallId: o.wallId, width: o.width * s })), repairs);
  }
  // Never let the ordinary 5 cm endpoint snap erase an unresolved short
  // step (especially an exterior notch) or an opening's host.
  const hasShortEdge = rawWalls.some(w => Math.hypot(w.x2 - w.x1, w.z2 - w.z1) <= .05);
  let segments = normalizeWalls(rawWalls, hasShortEdge ? 0 : .05, 900);
  if (!segments.length && rawWalls.some(w => w.x1 !== w.x2 || w.z1 !== w.z2)) {
    issue('error', '墙线无法完整拆分，已保留原始墙线，请核对交点', 'walls');
    segments = rawWalls.filter(w => w.x1 !== w.x2 || w.z1 !== w.z2).map(w => ({ ...w, sources: new Set([w.id]) }));
  }
  // Show compiled positions on the image, but preserve source IDs for editing
  // and undo. Splitting an input wall must not create new selectable objects.
  const displayRecognition = { ...recognition, ...source, walls: [], openings: [], furniture: [] };
  const pixels = (value, extent) => Math.min(extent, Math.max(0, value / s + extent / 2));
  const sourcesById = new Map(source.walls.map(w => [w.id, w]));
  for (const w of rawWalls) {
    const parts = segments.filter(part => part.sources.has(w.id));
    if (!parts.length) issue('error', '墙段端点重合，该段未导入', 'walls', w.id);
    const item = { ...sourcesById.get(w.id) };
    for (const end of [1, 2]) {
      let x = w['x' + end], z = w['z' + end], nearest = Infinity;
      for (const part of parts) for (const n of [1, 2]) {
        const d = Math.hypot(part['x' + n] - w['x' + end], part['z' + n] - w['z' + end]);
        if (d < nearest) { nearest = d; x = part['x' + n]; z = part['z' + n]; }
      }
      item['x' + end] = pixels(x, width); item['y' + end] = pixels(z, height);
    }
    displayRecognition.walls.push(item);
  }
  let wallSequence = 0;
  const walls = [];
  for (const wall of segments) {
    // A provider's label ID can coincide with a generated segment suffix.
    // Keep recognition IDs stable for selection and warning links.
    while (ids.has(wall.id)) wall.id = 'ai-wall-' + (++wallSequence);
    ids.add(wall.id);
    const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
    const id = [...wall.sources][0];
    if (length > 200 || [wall.x1, wall.x2, wall.z1, wall.z2].some(v => Math.abs(v) > 500)) {
      issue('error', '墙长超过 200 米或坐标超出 ±500 米，该段未导入，请核对比例', 'walls', id); continue;
    }
    if (length < .15) issue('error', `墙段长 ${length.toFixed(3)} 米，短于 0.15 米，请检查相邻交点`, 'walls', id);
    walls.push(wall);
  }
  const outer = findOuterLoop(walls, { quantize: .001, minArea: .1 });
  if (!outer) issue('error', '外墙轮廓未闭合，请补齐墙线或修正端点', 'walls');
  const inside = point => outer && (pointInPolygon(point.x, point.z, outer.points) || outer.points.some((a, i) => {
    const b = outer.points[(i + 1) % outer.points.length];
    return projectPointToSegment(point.x, point.z, a.x, a.z, b.x, b.z).dist < .06;
  }));
  if (outer) for (const wall of walls) if (!inside({ x: wall.x1, z: wall.z1 }) || !inside({ x: wall.x2, z: wall.z2 })) {
    issue('error', '存在外轮廓之外的墙线，请核对是否误识别了尺寸线', 'walls', [...wall.sources][0]);
  }
  const floor = { name: String(options.name || 'AI 户型').trim().slice(0, 120) || 'AI 户型', floorHeight: heightMetres,
    walls: walls.map(({ sources, ...wall }) => wall), doors: [], windows: [], furniture: [],
    devices: [], deviceCollections: [], sceneTags: [] };
  const intervals = new Map();
  for (const item of source.openings) {
    const displayed = { ...item };
    displayRecognition.openings.push(displayed);
    const position = world(item.x, item.y), widthMetres = item.width * s;
    const matching = walls.filter(w => w.sources.has(item.wallId)).map(wall => ({ wall,
      hit: projectPointToSegment(position.x, position.z, wall.x1, wall.z1, wall.x2, wall.z2) }))
      .sort((a, b) => a.hit.dist - b.hit.dist);
    const match = matching.find(({ hit }) => hit.t * hit.length - widthMetres / 2 >= -.001 && hit.t * hit.length + widthMetres / 2 <= hit.length + .001);
    if (!['door', 'window'].includes(item.type) || !valid(item.width) || !match || match.hit.dist > Math.max(.12, match.wall.thickness)) {
      issue('error', '门窗缺少合适的所属墙体或跨越交点，未导入', 'openings', item.id); continue;
    }
    const h = item.height ?? (item.type === 'door' ? Math.min(2.05, heightMetres) : 1);
    const sill = item.type === 'window' ? item.sillHeight ?? .9 : 0;
    if (widthMetres < .2 || widthMetres > 20 || !valid(h) || h < .1 || !valid(sill) || sill < 0 || h + sill > heightMetres + .001) {
      issue('error', '门窗尺寸超出墙体，未导入，请修改宽度、高度或窗台', 'openings', item.id); continue;
    }
    const list = intervals.get(match.wall.id) || [];
    const start = match.hit.t * match.hit.length - widthMetres / 2, end = start + widthMetres;
    if (list.some(other => Math.min(end, other.end) - Math.max(start, other.start) > .01)) issue('error', '同一墙体上的门窗重叠', 'openings', item.id);
    list.push({ start, end }); intervals.set(match.wall.id, list);
    const opening = { id: item.id, name: item.name || (item.type === 'door' ? '门' : '窗'), x: round(match.hit.x), z: round(match.hit.z),
      wallId: match.wall.id, width: round(widthMetres), height: h,
      rotY: -Math.atan2(match.wall.z2 - match.wall.z1, match.wall.x2 - match.wall.x1) };
    if (item.type === 'window') opening.sillHeight = sill;
    floor[item.type === 'door' ? 'doors' : 'windows'].push(opening);
    displayed.x = pixels(opening.x, width); displayed.y = pixels(opening.z, height);
    if (autoRepair && scale && match.hit.dist > .005) repairs.push({ kind: 'openings', id: item.id,
      message: `${item.type === 'door' ? '门' : '窗'}已贴合所属墙体，移动 ${(match.hit.dist * 100).toFixed(1)} 厘米` });
  }
  const review = createFurnitureReview({ floor, items: source.furniture, scale, world, autoOrient, repairs, issue });
  for (const raw of source.furniture) {
    if (!types.has(raw.type)) { skippedFurniture.push(raw); continue; }
    if (![raw.width, raw.depth].every(v => valid(v) && v > 0) || !valid(raw.rotation ?? 0)
        || Math.abs(raw.rotation || 0) > 3600 || (raw.height !== undefined && (!valid(raw.height) || raw.height < .02 || raw.height > 10))) {
      displayRecognition.furniture.push(raw);
      issue('error', '家具尺寸或角度无效，未导入', 'furniture', raw.id); continue;
    }
    const item = review(raw);
    displayRecognition.furniture.push(item);
    const metrics = options.furnitureMetrics?.(item.type);
    if (!metrics) { issue('error', '家具模型尺寸未就绪，未导入', 'furniture', item.id); continue; }
    const position = world(item.x, item.y), rotY = -(item.rotation || 0) * Math.PI / 180;
    const sx = item.width * s / metrics.width, sz = item.depth * s / metrics.depth;
    const sy = item.height === undefined ? 1 : item.height / metrics.height;
    if (![sx, sy, sz].every(v => valid(v) && v >= .01 && v <= 30)) { issue('error', '家具缩放超出有效范围，未导入', 'furniture', item.id); continue; }
    // Image marks the footprint center, while model roots may be offset locally.
    const cx = metrics.centerX * sx, cz = metrics.centerZ * sz;
    const x = position.x - Math.cos(rotY) * cx - Math.sin(rotY) * cz;
    const z = position.z + Math.sin(rotY) * cx - Math.cos(rotY) * cz;
    const headroom = heightMetres - (metrics.minY + metrics.height) * sy;
    const y = item.type === 'wallAc' ? headroom - .1
      : item.type === 'rollerBlind' ? Math.min(0, headroom) : -metrics.minY * sy;
    if ([x, z].some(v => !valid(v) || Math.abs(v) > 500) || !valid(y) || Math.abs(y) > 10) {
      issue('error', '家具位置超出有效范围，未导入，请核对比例', 'furniture', item.id); continue;
    }
    if (metrics.height * sy > heightMetres + .01) issue('error', '家具高度超过层高', 'furniture', item.id);
    floor.furniture.push({ id: item.id, type: item.type, name: String(item.name || FURNITURE_CATALOG.find(v => v.type === item.type)?.name).slice(0, 120),
      x: round(x), z: round(z), y: round(y), rotY, scale: { x: sx, y: sy, z: sz }, entityId: null });
    if (outer && !inside(position)) issue('warning', '家具位于户型之外，请核对位置', 'furniture', item.id);
  }
  if (skippedFurniture.length) issue('warning', `${skippedFurniture.length} 件家具未匹配模型，暂不导入，可手动选择类型`, 'furniture');
  // The v1 recognition protocol stores label positions, not boundaries. Only
  // the converted zones go into the preview and the new floor.
  displayRecognition.rooms = source.rooms.filter(item => {
    if (!autoRepair || !isFixtureLabel(item.name)) return true;
    repairs.push({ kind: 'rooms', id: item.id, message: `“${item.name}”是设施标注，不单独划为房间` });
    return false;
  });
  const pins = [];
  for (const item of displayRecognition.rooms) {
    const position = world(item.x, item.y);
    if (Math.abs(position.x) > 500 || Math.abs(position.z) > 500) {
      issue('error', '区域位置超出有效范围，未导入，请核对比例', 'rooms', item.id); continue;
    }
    pins.push({ id: item.id, name: String(item.name || '').trim().slice(0, 120), ...position });
  }
  floor.zones = buildRecognizedZones(floor, pins);
  const labelIds = new Set(pins.map(pin => pin.id));
  for (const zone of floor.zones) {
    // A generated center can fall on a shared edge or inside a nested loop.
    // It must not become an additional recognition pin on server validation.
    if (!labelIds.has(zone.id)) zone.fromWalls = true;
    if (hasBoundary(zone)) continue;
    const reason = outer && !inside(zone) ? '位于户型之外' : '没有独立闭合边界';
    issue('warning', `“${zone.name}”${reason}，保留为待确认区域，不自动补墙`, 'rooms', zone.id);
  }
  for (const warning of recognition.warnings || []) if (typeof warning === 'string') issue('warning', warning.slice(0, 300));
  if (!source.dimensions.length && !scale) issue('info', '原图没有可靠尺寸标注，比例需要手动确认');
  issue('info', '墙厚固定为 120 mm，层高和门窗高度可调整' + (includeFurniture ? '；家具为内置模型近似' : ''));
  const xs = walls.flatMap(w => [w.x1, w.x2]), zs = walls.flatMap(w => [w.z1, w.z2]);
  floor.floorBounds = walls.length ? { minX: Math.min(...xs) - .4, maxX: Math.max(...xs) + .4, minZ: Math.min(...zs) - .4, maxZ: Math.max(...zs) + .4 } : null;
  return { floor, issues, scale, repairs, skippedFurniture, displayRecognition,
    canApply: !!scale, validGeometry: !!scale && !issues.some(item => item.level === 'error') };
}
