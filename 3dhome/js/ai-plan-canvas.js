import { describeFront, frontAngle, widthAlongZ } from './furniture-facing.js';
import { projectPointToSegment } from './draw-geom.js';
import { normalizeWalls } from './wall-topology.js';

const NS = 'http://www.w3.org/2000/svg';
function node(tag, attributes = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

function drawFront(group, item, width, depth, thickness, selected) {
  const angle = frontAngle(item);
  if (angle === null) return;
  const reach = widthAlongZ(item.type) ? width : depth;
  // Point to the usable edge, keeping the arrow inside the furniture shape
  // so adjacent walls and openings remain visible and selectable.
  const size = Math.min(thickness * (selected ? 7 : 5), Math.min(width, depth) * .8);
  if (!(size > 0)) return;
  group.append(node('path', {
    class: 'ai-front-arrow', 'data-front-angle': angle, 'aria-hidden': true, 'pointer-events': 'none',
    d: 'M0 0 L-.58 -.46 V-.2 H-1 V.2 H-.58 V.46 Z',
    transform: `translate(${item.x} ${item.y}) rotate(${angle}) translate(${reach * .44} 0) scale(${size})`,
    fill: selected ? '#c44300' : '#4b3090', stroke: '#fff', 'stroke-width': .1, 'stroke-linejoin': 'round',
  }));
}

// Calibration happens before the recognition overlay is visible. Split in
// source pixels so T-junctions and crossings are available without a scale.
function calibrationLines(source) {
  const walls = (source.walls || []).map(w => ({ id: w.id, x1: w.x1, z1: w.y1, x2: w.x2, z2: w.y2 }));
  const split = normalizeWalls(walls, 0, 900);
  return [...(source.dimensions || []).map(d => ({ x1: d.x1, z1: d.y1, x2: d.x2, z2: d.y2 })),
    ...(split.length ? split : walls)];
}

function snapPoint(p, lines, start, radius) {
  let endpoint, edge;
  const usable = (x, y) => !start || Math.hypot(x - start.x, y - start.y) >= 5;
  for (const { x1, z1, x2, z2 } of lines) {
    const hit = projectPointToSegment(p.x, p.y, x1, z1, x2, z2);
    if (hit.dist > radius) continue;
    for (const [x, y] of [[x1, z1], [x2, z2]]) {
      const dist = Math.hypot(p.x - x, p.y - y);
      if (dist <= radius && (!endpoint || dist < endpoint.dist) && usable(x, y)) endpoint = { x, y, dist };
    }
    if ((!edge || hit.dist < edge.dist) && usable(hit.x, hit.z)) edge = { x: hit.x, y: hit.z, dist: hit.dist };
  }
  const hit = endpoint || edge;
  if (hit) return { x: hit.x, y: hit.y };
  if (start) {
    const dx = Math.abs(p.x - start.x), dy = Math.abs(p.y - start.y);
    if (dy < Math.min(radius, dx * .1) && dx >= 5) return { x: p.x, y: start.y };
    if (dx < Math.min(radius, dy * .1) && dy >= 5) return { x: start.x, y: p.y };
  }
  return p;
}

export function createPlanCanvas(svg, hooks) {
  const MIN_ZOOM = .25, MAX_ZOOM = 16, ZOOM_STEP = 1.25;
  let data = {}, drag = null, pinch = null, view = null, multiTouch = false, lastView = '';
  const pointers = new Map();
  let lines = [], marks = [], guide;
  const pixelSize = () => 1 / (svg.getScreenCTM()?.a || 1);
  function calibrationPoint(event, p) {
    if (!data.snapSource || event.altKey) return p;
    return snapPoint(p, lines, data.calibrationPoints?.[0], (event.pointerType === 'touch' ? 14 : 9) * pixelSize());
  }
  function cross(className, stroke) {
    const path = node('path', { class: className, d: 'M-8 0H8 M0 -8V8', fill: 'none', stroke,
      'stroke-width': 1.3, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' });
    svg.append(path);
    return path;
  }
  function placeCross(path, point, unit) {
    path.setAttribute('transform', `translate(${point.x} ${point.y}) scale(${unit})`);
  }
  function updateMarks() {
    if (!marks.length) return;
    const unit = pixelSize();
    marks.forEach((path, i) => placeCross(path, data.calibrationPoints[i], unit));
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(updateMarks).observe(svg);
  const hideGuide = () => guide?.setAttribute('visibility', 'hidden');
  function previewSnap(event) {
    if (!guide || multiTouch) return;
    const raw = point(event), target = raw && calibrationPoint(event, raw);
    if (target === raw) return hideGuide();
    placeCross(guide, target, pixelSize());
    guide.setAttribute('visibility', 'visible');
  }
  svg.style.touchAction = 'none';
  const ready = () => Number.isFinite(data.width) && data.width > 0 && Number.isFinite(data.height) && data.height > 0;
  const dimensions = () => ({ width: ready() ? data.width : 800, height: ready() ? data.height : 600 });
  function getView() {
    const size = dimensions(), zoom = view?.zoom || 1;
    return { zoom, percent: Math.round(zoom * 100), x: view?.x || 0, y: view?.y || 0,
      width: size.width / zoom, height: size.height / zoom, ready: ready(),
      canZoomIn: ready() && zoom < MAX_ZOOM, canZoomOut: ready() && zoom > MIN_ZOOM };
  }
  function applyView(next = view) {
    if (next) view = { x: next.x, y: next.y, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next.zoom)) };
    const current = getView();
    svg.setAttribute('viewBox', `${current.x} ${current.y} ${current.width} ${current.height}`);
    updateMarks(); hideGuide();
    const signature = JSON.stringify(current);
    if (signature !== lastView) { lastView = signature; hooks.onViewChange?.(current); }
    return current;
  }
  function transform(client, inverse) {
    if (!inverse) return null;
    const value = svg.createSVGPoint(); value.x = client.clientX; value.y = client.clientY;
    const projected = value.matrixTransform(inverse);
    return Number.isFinite(projected.x) && Number.isFinite(projected.y) ? { x: projected.x, y: projected.y } : null;
  }
  const inverseMatrix = () => {
    try { return svg.getScreenCTM()?.inverse(); } catch { return null; }
  };
  const point = event => {
    const projected = transform(event, inverseMatrix());
    return projected && { x: Math.max(0, Math.min(data.width || 1, projected.x)), y: Math.max(0, Math.min(data.height || 1, projected.y)) };
  };
  function stopDrag() {
    const previous = drag; drag = null;
    if (previous?.moving) hooks.cancelMove?.(previous.original);
  }
  function releasePointer(id) {
    if (svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
  }
  function cancel() {
    hideGuide();
    stopDrag(); pinch = null; multiTouch = false;
    const ids = [...pointers.keys()]; pointers.clear();
    for (const id of ids) releasePointer(id);
  }
  function zoomAt(zoom, client) {
    if (!ready() || !Number.isFinite(zoom)) return getView();
    cancel();
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    const before = getView(), rect = svg.getBoundingClientRect();
    client ||= { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    const anchor = transform(client, inverseMatrix()) || { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    const ratio = before.zoom / zoom;
    return applyView({ x: anchor.x - (anchor.x - before.x) * ratio, y: anchor.y - (anchor.y - before.y) * ratio, zoom });
  }
  function reset() { cancel(); return applyView({ x: 0, y: 0, zoom: 1 }); }
  // Older saved jobs can still contain the entire sheet and its title block.
  // Reframe the SVG only; keep the pixel space, original image and scale intact.
  function frameWalls() {
    const walls = data.recognition?.walls || [];
    if (!walls.length || !ready()) return;
    const xs = walls.flatMap(w => [w.x1, w.x2]), ys = walls.flatMap(w => [w.y1, w.y2]);
    const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
    const zoom = Math.min(4, .91 * data.width / (right - left), .91 * data.height / (bottom - top));
    if (zoom > 1.2 && right > left && bottom > top) {
      applyView({ zoom, x: (left + right - data.width / zoom) / 2, y: (top + bottom - data.height / zoom) / 2 });
    }
  }
  function focus({ kind, id }) {
    const item = data.recognition?.[kind]?.find(v => v.id === id);
    if (!item || !ready()) return;
    const wall = kind === 'walls';
    const x = wall ? (item.x1 + item.x2) / 2 : item.x;
    const y = wall ? (item.y1 + item.y2) / 2 : item.y;
    const size = wall ? Math.hypot(item.x2 - item.x1, item.y2 - item.y1) : Math.max(item.width || 0, item.depth || 0);
    if (![x, y, size].every(Number.isFinite)) return;
    const zoom = Math.min(5, Math.max(1, Math.min(data.width, data.height) / Math.max(1, 1.6 * size)));
    cancel();
    return applyView({ x: x - data.width / (2 * zoom), y: y - data.height / (2 * zoom), zoom });
  }
  function draw(next) {
    data = next;
    marks = []; guide = null;
    lines = data.snapSource ? calibrationLines(data.snapSource) : [];
    svg.replaceChildren();
    const { image, width, height, recognition, selection, calibrationPoints = [], crop } = data;
    applyView(view || { x: 0, y: 0, zoom: 1 });
    if (image) svg.append(node('image', { href: image, width, height, opacity: .8 }));
    else svg.append(node('rect', { width: width || 800, height: height || 600, fill: '#e3e7eb' }));
    const thickness = Math.max(1.5, (width || 800) / 350);
    for (const kind of ['walls', 'openings', 'furniture', 'rooms']) for (const item of recognition?.[kind] || []) {
      const selected = selection?.kind === kind && selection.id === item.id;
      const color = selected ? '#ef6400' : kind === 'walls' ? '#147561' : kind === 'openings' ? item.type === 'door' ? '#b9650a' : '#176bc2' : kind === 'rooms' ? '#343f5f' : '#7653bd';
      const label = item.name || (kind === 'rooms' ? '区域' : '');
      const facing = kind === 'furniture' && describeFront(item);
      const title = (label || `${kind} ${item.id}`) + (facing ? ' · ' + facing : '');
      const group = node('g', { 'data-kind': kind, 'data-id': item.id, tabindex: 0, role: 'button', 'aria-label': title });
      group.append(node('title', {}, title));
      if (kind === 'walls') {
        if (![item.x1, item.y1, item.x2, item.y2].every(Number.isFinite)) continue;
        group.append(node('line', { x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, stroke: 'transparent', 'stroke-width': thickness * 7 }));
        group.append(node('line', { x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, stroke: color, 'stroke-width': thickness * (selected ? 2 : 1.2) }));
        if (selected) for (const end of [1, 2]) group.append(node('circle', { cx: item[`x${end}`], cy: item[`y${end}`], r: thickness * 3, fill: '#fff', stroke: color, 'stroke-width': thickness, 'data-end': end }));
      } else {
        if (![item.x, item.y].every(Number.isFinite)) continue;
        if (kind === 'rooms') group.append(node('text', { x: item.x, y: item.y, 'text-anchor': 'middle', fill: color, 'font-size': thickness * 5.5, 'paint-order': 'stroke', stroke: '#fff', 'stroke-width': thickness * .6 }, label));
        else {
          let angle = item.rotation || 0, w = item.width || thickness * 6, h = item.depth || thickness * 5;
          if (kind === 'openings') {
            const wall = recognition.walls.find(wall => wall.id === item.wallId);
            if (wall) angle = Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1) * 180 / Math.PI;
            h = thickness * 4;
          }
          group.append(node('rect', { x: item.x - w / 2, y: item.y - h / 2, width: Math.max(1, w), height: Math.max(1, h),
            fill: color, 'fill-opacity': selected ? .3 : .1, stroke: color, 'stroke-width': thickness * (selected ? 1.7 : 1),
            ...(item.inferred || item.type === 'unknown' ? { 'stroke-dasharray': `${thickness * 3} ${thickness}` } : {}),
            transform: `rotate(${angle} ${item.x} ${item.y})` }));
          if (facing) drawFront(group, item, w, h, thickness, selected);
        }
      }
      svg.append(group);
    }
    if (calibrationPoints.length === 2) svg.append(node('line', { x1: calibrationPoints[0].x, y1: calibrationPoints[0].y,
      x2: calibrationPoints[1].x, y2: calibrationPoints[1].y, stroke: '#d3202f', 'stroke-width': 1,
      'vector-effect': 'non-scaling-stroke', 'stroke-dasharray': '5 4', 'pointer-events': 'none' }));
    marks = calibrationPoints.map(() => cross('ai-cal-mark', '#d3202f'));
    updateMarks();
    if (data.snapSource) { guide = cross('ai-cal-guide', '#007a65'); hideGuide(); }
    if (crop) svg.append(node('rect', { x: Math.min(crop.a.x, crop.b.x), y: Math.min(crop.a.y, crop.b.y), width: Math.abs(crop.b.x - crop.a.x),
      height: Math.abs(crop.b.y - crop.a.y), fill: '#fff', 'fill-opacity': .15, stroke: '#d27000', 'stroke-width': thickness * 2, 'stroke-dasharray': `${thickness * 3}` }));
  }
  const clientPoint = event => ({ clientX: event.clientX, clientY: event.clientY });
  function pinchPoints() {
    if (!pinch) return null;
    const a = pointers.get(pinch.ids[0]), b = pointers.get(pinch.ids[1]);
    if (!a || !b) return null;
    return { center: { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 },
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
  }
  function beginPinch() {
    stopDrag(); multiTouch = true;
    pinch = { ids: [...pointers.keys()].slice(0, 2), inverse: inverseMatrix(), view: getView() };
    const pair = pinchPoints();
    if (!pair || !pinch.inverse) { pinch = null; return; }
    pinch.anchor = transform(pair.center, pinch.inverse);
    pinch.distance = Math.max(2, pair.distance);
  }
  function movePinch() {
    const pair = pinchPoints();
    if (!pair || !pinch.anchor) return;
    const center = transform(pair.center, pinch.inverse);
    if (!center) return;
    const before = pinch.view;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, before.zoom * pair.distance / pinch.distance));
    const ratio = before.zoom / zoom;
    applyView({ x: pinch.anchor.x - (center.x - before.x) * ratio,
      y: pinch.anchor.y - (center.y - before.y) * ratio, zoom });
  }
  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !ready()) return;
    if (pointers.has(event.pointerId)) cancel();
    pointers.set(event.pointerId, clientPoint(event));
    svg.setPointerCapture(event.pointerId); event.preventDefault();
    if (pointers.size > 1) { hideGuide(); beginPinch(); return; }
    if (multiTouch) return;
    const p = point(event), target = event.target.closest('[data-kind]');
    previewSnap(event);
    if (!p) { pointers.delete(event.pointerId); releasePointer(event.pointerId); return; }
    const selection = target ? { kind: target.dataset.kind, id: target.dataset.id } : null;
    const current = selection && data.recognition?.[selection.kind]?.find(v => v.id === selection.id);
    const inverse = inverseMatrix();
    drag = { id: event.pointerId, start: p, client: clientPoint(event), mode: data.mode, selection, end: event.target.dataset.end,
      inverse, rawStart: transform(event, inverse), view: getView(),
      original: current ? structuredClone(current) : null, moving: false,
      canMove: current && data.selection?.kind === selection.kind && data.selection?.id === selection.id && data.mode === 'select' };
  });
  svg.addEventListener('pointerleave', hideGuide);
  svg.addEventListener('pointermove', event => {
    previewSnap(event);
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, clientPoint(event));
    if (pinch) { event.preventDefault(); movePinch(); return; }
    if (multiTouch) return;
    if (!drag || drag.id !== event.pointerId || pointers.size !== 1) return;
    if (drag.mode === 'pan') {
      if (!drag.panned && Math.hypot(event.clientX - drag.client.clientX, event.clientY - drag.client.clientY) < 4) return;
      drag.panned = true;
      const current = transform(event, drag.inverse);
      if (current && drag.rawStart) applyView({ x: drag.view.x - current.x + drag.rawStart.x,
        y: drag.view.y - current.y + drag.rawStart.y, zoom: drag.view.zoom });
      event.preventDefault(); return;
    }
    const p = point(event);
    if (!p) return;
    if (drag.mode === 'crop') hooks.crop?.({ a: drag.start, b: p });
    else if (drag.canMove && (drag.moving || Math.hypot(event.clientX - drag.client.clientX, event.clientY - drag.client.clientY) > 3)) {
      if (!drag.moving) hooks.beginMove?.();
      drag.moving = true;
      hooks.move?.(drag.selection, drag.original, { x: p.x - drag.start.x, y: p.y - drag.start.y }, drag.end, p);
    }
  });
  function up(event, cancelled = false) {
    hideGuide();
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (multiTouch) {
      pinch = null; stopDrag(); releasePointer(event.pointerId);
      if (pointers.size >= 2) beginPinch();
      else if (!pointers.size) multiTouch = false;
      return;
    }
    if (!drag || drag.id !== event.pointerId) { releasePointer(event.pointerId); return; }
    const current = drag, p = cancelled ? null : point(event); drag = null;
    releasePointer(event.pointerId);
    if (cancelled) { if (current.moving) hooks.cancelMove?.(current.original); return; }
    if (!p) return;
    if (current.mode === 'pan') {
      if (!current.panned && current.selection) hooks.select?.(current.selection);
      return;
    }
    if (current.moving) hooks.endMove?.();
    else if (current.mode === 'calibrate') hooks.calibrate?.(calibrationPoint(event, p));
    else if (current.mode === 'crop') hooks.crop?.({ a: current.start, b: p });
    else hooks.select?.(current.selection);
  }
  svg.addEventListener('pointerup', event => up(event));
  svg.addEventListener('pointercancel', event => up(event, true));
  svg.addEventListener('lostpointercapture', event => up(event, true));
  svg.addEventListener('wheel', event => {
    if (!ready()) return;
    event.preventDefault(); cancel();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.getBoundingClientRect().height : 1);
    zoomAt(getView().zoom * Math.exp(-Math.max(-600, Math.min(600, delta)) * .002), event);
  }, { passive: false });
  svg.addEventListener('keydown', event => {
    if (['Enter', ' '].includes(event.key)) {
      const target = event.target.closest('[data-kind]');
      if (target) { hooks.select?.({ kind: target.dataset.kind, id: target.dataset.id }); event.preventDefault(); }
    }
    if (event.key === 'Escape') cancel();
  });
  return { draw, cancel, getView, zoomAt, focus, frameWalls,
    zoomIn: () => zoomAt(getView().zoom * ZOOM_STEP), zoomOut: () => zoomAt(getView().zoom / ZOOM_STEP),
    fit: reset, reset,
    clear() { cancel(); data = {}; view = null; marks = []; guide = null; lines = []; svg.replaceChildren(); applyView(); } };
}
