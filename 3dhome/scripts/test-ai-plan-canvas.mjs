/** Pure SVG/CTM interaction tests. No browser, application scene, user files or HA. */
import assert from 'node:assert/strict';
import { createPlanCanvas } from '../js/ai-plan-canvas.js';
import { renderAiInspector } from '../js/ai-inspector.js';
import { frontAngle, frontOffset, widthAlongZ } from '../js/furniture-facing.js';

class Element {
  constructor(tag) { this.tagName = tag; this.attributes = {}; this.dataset = {}; this.children = []; this.style = {}; }
  setAttribute(key, value) {
    this.attributes[key] = String(value);
    if (key.startsWith('data-')) this.dataset[key.slice(5)] = String(value);
  }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(type, fn) { this['on' + type] = fn; }
  append(...nodes) { for (const value of nodes) { value.parent = this; this.children.push(value); } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  closest(selector) { return selector === '[data-kind]' && this.dataset.kind ? this : this.parent?.closest(selector) || null; }
  find(predicate) { return predicate(this) ? this : this.children.map(child => child.find(predicate)).find(Boolean); }
}
function inverse(matrix) {
  return { a: 1 / matrix.a, d: 1 / matrix.d, e: -matrix.e / matrix.a, f: -matrix.f / matrix.d };
}
class Svg extends Element {
  constructor(rect = { left: 100, top: 80, width: 900, height: 600 }) { super('svg'); this.rect = rect; this.listeners = new Map(); this.captured = new Set(); }
  getBoundingClientRect() { return this.rect; }
  getScreenCTM() {
    const [x, y, width, height] = this.attributes.viewBox.split(' ').map(Number), rect = this.rect;
    const scale = Math.min(rect.width / width, rect.height / height);
    const matrix = { a: scale, d: scale, e: rect.left + (rect.width - width * scale) / 2 - x * scale,
      f: rect.top + (rect.height - height * scale) / 2 - y * scale };
    return { ...matrix, inverse: () => inverse(matrix) };
  }
  createSVGPoint() { return { x: 0, y: 0, matrixTransform(matrix) { return { x: this.x * matrix.a + matrix.e, y: this.y * matrix.d + matrix.f }; } }; }
  addEventListener(type, callback, options) { this.listeners.set(type, { callback, options }); }
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); this.emit('lostpointercapture', { pointerId: id }); }
  emit(type, fields = {}) {
    const event = { button: 0, pointerId: 1, clientX: 0, clientY: 0, target: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...fields };
    this.listeners.get(type)?.callback(event); return event;
  }
}
globalThis.document = {
  createElementNS: (_namespace, tag) => new Element(tag), createElement: tag => new Element(tag),
  createTextNode: textContent => Object.assign(new Element('#text'), { textContent }),
};
const almost = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-7, `${message}: ${actual} vs ${expected}`);
const imagePoint = (svg, x, y) => { const m = svg.getScreenCTM(); return { clientX: m.a * x + m.e, clientY: m.d * y + m.f }; };
const pointer = (svg, type, x, y, fields) => svg.emit(type, { ...imagePoint(svg, x, y), ...fields });
const initial = { width: 600, height: 400, image: 'data:image/png;base64,fixture', mode: 'select' };

{
  const svg = new Svg(), points = [], selections = [];
  const view = createPlanCanvas(svg, { calibrate: p => points.push(p), select: hit => selections.push(hit),
    move: () => assert.fail('pan cannot move a selected object') });
  const snapSource = { walls: [
    { id: 'h', x1: 50, y1: 100, x2: 500, y2: 100 },
    { id: 'v', x1: 200, y1: 50, x2: 200, y2: 300 },
  ], dimensions: [{ id: 'dim', x1: 30, y1: 20, x2: 510, y2: 20 }] };
  const data = { ...initial, mode: 'calibrate', snapSource };
  const tap = (x, y, fields) => {
    pointer(svg, 'pointerdown', x, y, fields); pointer(svg, 'pointerup', x, y, fields);
    return points.at(-1);
  };
  view.draw(data);
  const guide = svg.find(e => e.attributes.class === 'ai-cal-guide');
  pointer(svg, 'pointermove', 203, 102);
  assert.equal(guide.attributes.visibility, 'visible');
  assert.ok(guide.attributes.transform.startsWith('translate(200 100)'));
  assert.deepEqual(tap(203, 102), { x: 200, y: 100 });
  assert.equal(guide.attributes.visibility, 'hidden');
  assert.deepEqual(tap(53, 102), { x: 50, y: 100 });
  assert.deepEqual(tap(33, 23), { x: 30, y: 20 });
  almost(tap(300, 104).y, 100, 'wall projection');
  almost(tap(300, 108).y, 108, 'outside mouse snap radius');
  almost(tap(300, 108, { pointerType: 'touch' }).y, 100, 'larger touch radius');
  almost(tap(203, 102, { altKey: true }).x, 203, 'Alt bypasses snap');
  view.draw({ ...data, calibrationPoints: [{ x: 90, y: 160 }] });
  almost(tap(320, 164).y, 160, 'second point horizontal snap');
  almost(tap(87, 350).x, 90, 'second point vertical snap');
  const mark = svg.find(e => e.attributes.class === 'ai-cal-mark');
  assert.equal(mark.tagName, 'path');
  assert.equal(mark.attributes.stroke, '#d3202f');
  assert.equal(mark.attributes['vector-effect'], 'non-scaling-stroke');
  assert.equal(svg.find(e => e.tagName === 'circle'), undefined);
  const screenScale = () => Number(mark.attributes.transform.split('scale(')[1].slice(0, -1)) * svg.getScreenCTM().a;
  almost(screenScale(), 1, 'cross uses display pixels');
  view.zoomAt(16, imagePoint(svg, 200, 100));
  almost(screenScale(), 1, 'zoom leaves cross size unchanged');
  almost(tap(200.2, 100.1).x, 200, 'zoomed snap');
  almost(tap(201, 101).x, 201, 'screen-pixel radius at high zoom');
  view.fit();
  view.draw({ ...data, snapSource: null });
  almost(tap(203, 102).x, 203, 'disabled snap');
  const selection = { kind: 'walls', id: 'h' };
  view.draw({ ...initial, mode: 'pan', recognition: snapSource, selection });
  const target = svg.find(e => e.dataset.id === 'h');
  tap(150, 100, { target }); assert.deepEqual(selections, [selection]);
  pointer(svg, 'pointerdown', 150, 100, { target }); pointer(svg, 'pointermove', 200, 100, { target });
  pointer(svg, 'pointerup', 200, 100, { target });
  assert.equal(selections.length, 1, 'drag never counts as a click');
  almost(view.getView().x, -50, 'dragging on a wall pans the view');
}

{
  for (const type of ['wardrobe', 'wardrobeWhite', 'sideboard', 'rack']) {
    assert.equal(frontOffset(type), 0);
    assert.equal(widthAlongZ(type), true);
  }
  for (const type of ['counter', 'fridge', 'sink', 'toilet', 'desk', 'tv', 'sofa', 'loungeChair',
    'bed', 'officeChair', 'fan', 'treadmill', 'wallAc']) assert.equal(frontOffset(type), 90);
  for (const type of ['coffeeTable', 'diningSet', 'nightstand', 'bench', 'curtain', 'rollerBlind', 'rug', 'box', 'unknown']) {
    assert.equal(frontAngle({ type, rotation: 45 }), null);
  }
  assert.equal(frontAngle({ type: 'counter', rotation: 630 }), 0);
  assert.equal(frontAngle({ type: 'wardrobe', rotation: -450.5 }), 269.5);
  assert.equal(frontAngle({ type: 'wardrobe', rotation: NaN }), null);
  assert.equal(frontAngle({ type: 'bed' }), 90);
  const svg = new Svg(), view = createPlanCanvas(svg, {});
  const furniture = ['wardrobe', 'counter', 'bed', 'rug'].map((type, i) => ({
    id: type, type, x: 100 * (i + 1), y: 50, width: 50, depth: 100, rotation: 90,
  }));
  const selection = { kind: 'furniture', id: 'wardrobe' };
  view.draw({ ...initial, recognition: { furniture }, selection });
  const shape = id => svg.find(el => el.dataset.id === id);
  const arrow = id => shape(id).find(el => el.attributes.class === 'ai-front-arrow');
  assert.match(shape('wardrobe').attributes['aria-label'], /柜门朝下/);
  assert.match(shape('bed').attributes['aria-label'], /床尾朝左/);
  assert.equal(arrow('wardrobe').dataset['front-angle'], '90');
  assert.match(arrow('counter').attributes.transform, /rotate\(180\)/);
  assert.equal(arrow('wardrobe').attributes['pointer-events'], 'none');
  assert.notEqual(arrow('wardrobe').attributes.fill, arrow('counter').attributes.fill);
  assert.equal(arrow('rug'), undefined);
  view.draw(initial);
  assert.equal(shape('wardrobe'), undefined, 'the original-only plan has no overlays');
}

{
  const host = new Element('div'), selection = { kind: 'furniture', id: 'f' };
  let item = { id: 'f', type: 'wardrobe', width: 60, depth: 180, rotation: 180, x: 200, y: 200 };
  const field = key => host.find(el => el.dataset.field === key);
  const button = id => host.find(el => el.id === id);
  const draw = () => renderAiInspector(host, selection, { furniture: [item], imageWidth: 600, imageHeight: 400 }, {
    scale: .01, floorHeight: 2.4, remove() {},
    change(key, value) {
      item = { ...item, [key]: value };
      if (key === 'rotation') item.facingLocked = true;
      if (key === 'x') item = { ...item, rotation: 270, width: 70, depth: 160 };
      return item;
    },
    flip() { item = { ...item, rotation: 0, facingLocked: true }; draw(); },
    resetFacing() { item = { ...item, rotation: 180, facingLocked: false }; draw(); },
  });
  draw();
  assert.equal(field('depth').parent.children[0].textContent, '正面宽度（米）');
  assert.equal(field('depth').value, '1.800');
  assert.equal(field('width').parent.children[0].textContent, '深度（米）');
  assert.equal(button('ai-reset-facing').disabled, true);
  button('ai-flip-facing').onclick();
  assert.equal(button('ai-facing-state').textContent, '柜门朝右 · 手动固定');
  assert.equal(button('ai-reset-facing').disabled, false);
  button('ai-reset-facing').onclick();
  assert.equal(button('ai-facing-state').textContent, '柜门朝左');
  field('x').value = '0.0'; field('x').oninput();
  assert.equal(field('x').value, '0.0', 'editing the position preserves the current text');
  assert.equal(Number(field('rotation').value), 270);
  assert.equal(field('width').value, '0.700');
  assert.equal(field('depth').value, '1.600');
  field('depth').value = ''; field('depth').oninput(); field('depth').onblur();
  assert.equal(field('depth').value, '1.600', 'restore the latest inferred measurement');
  field('depth').value = '1.500'; field('depth').oninput();
  assert.equal(item.depth, 150, 'physical front width of wardrobe edits the local Z dimension');
  field('rotation').value = '90'; field('rotation').oninput();
  assert.equal(button('ai-facing-state').textContent, '柜门朝下 · 手动固定');
  assert.equal(button('ai-reset-facing').disabled, false);
  item.type = 'counter'; draw();
  assert.equal(field('width').parent.children[0].textContent, '正面宽度（米）');
  item.type = 'rug'; draw();
  assert.equal(button('ai-flip-facing'), undefined);
  assert.equal(button('ai-reset-facing'), undefined);
}

{
  const svg = new Svg({ left: 25, top: 35, width: 800, height: 800 }), changes = [];
  const view = createPlanCanvas(svg, { onViewChange: value => changes.push(value) }); view.draw(initial);
  const anchor = imagePoint(svg, 125, 90);
  view.zoomAt(3, anchor);
  const after = imagePoint(svg, 125, 90);
  almost(after.clientX, anchor.clientX, 'zoom retains pointer X through letterboxing');
  almost(after.clientY, anchor.clientY, 'zoom retains pointer Y through letterboxing');
  const zoomed = view.getView(); view.draw({ ...initial, selection: { kind: 'walls', id: 'test' } });
  assert.deepEqual(view.getView(), zoomed, 'recognition redraw does not reset view');
  view.draw({ ...initial, width: 400, height: 600 }); assert.equal(view.getView().zoom, 3, 'image changes require explicit reset');
  view.reset(); assert.deepEqual([view.getView().x, view.getView().y, view.getView().zoom, view.getView().width, view.getView().height], [0, 0, 1, 400, 600]);
  view.zoomAt(100); assert.equal(view.getView().zoom, 16); assert.equal(view.getView().canZoomIn, false);
  view.zoomAt(.001); assert.equal(view.getView().zoom, .25); assert.equal(view.getView().canZoomOut, false);
  view.fit(); view.zoomIn(); almost(view.getView().zoom, 1.25, 'zoom-in step'); view.zoomOut(); almost(view.getView().zoom, 1, 'zoom-out step');
  assert.equal(svg.listeners.get('wheel').options.passive, false);
  const wheel = svg.emit('wheel', { ...imagePoint(svg, 200, 300), deltaY: -120, deltaMode: 0 });
  assert.equal(wheel.defaultPrevented, true); assert.ok(view.getView().zoom > 1);
  assert.ok(changes.some(value => value.percent === 300));
  view.clear(); assert.equal(svg.children.length, 0); assert.equal(view.getView().ready, false);
  view.draw(initial); assert.equal(view.getView().zoom, 1);
}

{
  const svg = new Svg(), marks = [], selections = [];
  const view = createPlanCanvas(svg, { calibrate: value => marks.push(value), select: value => selections.push(value) });
  view.draw({ ...initial, mode: 'calibrate' }); view.zoomAt(4, imagePoint(svg, 240, 150));
  pointer(svg, 'pointerdown', 240, 150); pointer(svg, 'pointerup', 240, 150);
  almost(marks[0].x, 240, 'calibration X remains image pixels'); almost(marks[0].y, 150, 'calibration Y remains image pixels');
  view.draw({ ...initial, mode: 'pan' });
  const before = view.getView(), m = svg.getScreenCTM(), start = imagePoint(svg, 240, 150);
  svg.emit('pointerdown', start); svg.emit('pointermove', { clientX: start.clientX + 120, clientY: start.clientY + 48 });
  const first = view.getView();
  almost(first.x, before.x - 120 / m.a, 'pan uses current image scale'); almost(first.y, before.y - 48 / m.d, 'pan Y');
  svg.emit('pointermove', { clientX: start.clientX + 180, clientY: start.clientY + 60 });
  almost(view.getView().x, before.x - 180 / m.a, 'pan delta is measured from the start view, without feedback accumulation');
  svg.emit('pointerup', { clientX: start.clientX + 180, clientY: start.clientY + 60 });
  assert.equal(marks.length, 1); assert.deepEqual(selections, []); assert.equal(view.getView().zoom, 4);
}

{
  const svg = new Svg(); let crop, view;
  view = createPlanCanvas(svg, { crop(value) { crop = value; view.draw({ ...initial, mode: 'crop', crop }); } });
  view.draw({ ...initial, mode: 'crop' }); view.zoomAt(2);
  pointer(svg, 'pointerdown', 170, 110); pointer(svg, 'pointermove', 420, 270); pointer(svg, 'pointerup', 420, 270);
  almost(crop.a.x, 170, 'crop start X'); almost(crop.a.y, 110, 'crop start Y');
  almost(crop.b.x, 420, 'crop end X'); almost(crop.b.y, 270, 'crop end Y'); assert.equal(view.getView().zoom, 2);
}

{
  const svg = new Svg(), calls = { begin: 0, cancel: 0, end: 0, select: 0 }, moves = [];
  const wall = { id: 'wall', x1: 100, y1: 100, x2: 500, y2: 100 };
  const data = { ...initial, recognition: { walls: [wall] }, selection: { kind: 'walls', id: 'wall' } };
  let view;
  view = createPlanCanvas(svg, { beginMove() { calls.begin++; }, endMove() { calls.end++; }, select() { calls.select++; },
    move(...args) { moves.push(args); view.draw(data); }, cancelMove(original) { calls.cancel++; assert.deepEqual(original, wall); view.draw(data); } });
  view.draw(data); view.zoomAt(2, imagePoint(svg, 100, 100));
  const target = svg.find(el => el.dataset.end === '1');
  pointer(svg, 'pointerdown', 100, 100, { target }); pointer(svg, 'pointermove', 120, 110, { target });
  assert.equal(calls.begin, 1); almost(moves[0][2].x, 20, 'wall delta is not multiplied by view zoom');
  almost(moves[0][2].y, 10, 'wall delta Y'); assert.equal(moves[0][3], '1');
  const first = imagePoint(svg, 120, 110), second = { clientX: first.clientX + 120, clientY: first.clientY };
  svg.emit('pointerdown', { pointerId: 2, ...second }); assert.equal(calls.cancel, 1, 'second finger cancels only the uncommitted model edit');
  const before = view.getView();
  svg.emit('pointermove', { pointerId: 2, clientX: second.clientX + 120, clientY: second.clientY });
  almost(view.getView().zoom, before.zoom * 2, 'two-finger distance controls zoom');
  svg.emit('pointerup', { pointerId: 2, clientX: second.clientX + 120, clientY: second.clientY });
  svg.emit('pointermove', { pointerId: 1, clientX: first.clientX + 30, clientY: first.clientY + 20 });
  svg.emit('pointerup', { pointerId: 1, ...first });
  assert.equal(calls.end, 0); assert.equal(calls.select, 0); assert.equal(moves.length, 1, 'remaining touch cannot become an edit gesture');
  assert.equal(svg.captured.size, 0);

  view.reset(); view.draw(data);
  const selected = svg.find(el => el.dataset.end === '1');
  pointer(svg, 'pointerdown', 100, 100, { target: selected }); pointer(svg, 'pointermove', 125, 110, { target: selected });
  view.zoomIn();
  assert.equal(calls.cancel, 2, 'toolbar zoom cancels an unfinished entity drag before changing coordinates');
  assert.equal(svg.captured.size, 0);
  pointer(svg, 'pointerup', 125, 110, { target: selected });
  assert.equal(calls.end, 0, 'released pointer cannot commit an edit cancelled by zoom');
}

{
  const svg = new Svg(), marks = [];
  const view = createPlanCanvas(svg, { calibrate: value => marks.push(value) }); view.draw({ ...initial, mode: 'calibrate' });
  const first = imagePoint(svg, 200, 200), second = imagePoint(svg, 400, 200);
  svg.emit('pointerdown', { pointerId: 1, ...first }); svg.emit('pointerdown', { pointerId: 2, ...second });
  svg.emit('pointermove', { pointerId: 1, clientX: first.clientX + 60, clientY: first.clientY + 30 });
  svg.emit('pointermove', { pointerId: 2, clientX: second.clientX + 60, clientY: second.clientY + 30 });
  almost(view.getView().zoom, 1, 'parallel two-finger pan retains zoom');
  almost(view.getView().x, -40, 'two-finger translation uses image pixels'); almost(view.getView().y, -20, 'two-finger translation Y');
  svg.emit('pointerup', { pointerId: 1, ...first }); svg.emit('pointerup', { pointerId: 2, ...second });
  assert.deepEqual(marks, [], 'pinch never leaves calibration marks');
  pointer(svg, 'pointerdown', 225, 130); pointer(svg, 'pointerup', 225, 130);
  almost(marks[0].x, 225, 'a new single touch works after pinch'); almost(marks[0].y, 130, 'new calibration Y');
  pointer(svg, 'pointerdown', 225, 130); svg.emit('pointercancel');
  assert.equal(marks.length, 1, 'cancelled single touch does not calibrate');
}

{
  const svg = new Svg(), view = createPlanCanvas(svg, {}); view.draw(initial);
  svg.getScreenCTM = () => null;
  svg.emit('pointerdown'); assert.equal(svg.captured.size, 0, 'hidden SVG never retains an unusable gesture');
  view.zoomIn(); assert.equal(view.getView().zoom, 1.25, 'toolbar zoom uses the view center while the SVG has no screen matrix');
}

console.log('AI plan canvas: facing arrows, inspector dimensions and controls, anchor zoom, redraw preservation, explicit reset, letterbox mapping, zoomed edits/crop/calibration, pan and pinch cancellation passed');
