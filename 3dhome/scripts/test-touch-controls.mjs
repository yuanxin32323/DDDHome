import assert from 'node:assert/strict';
import { initTouchControls } from '../js/touch-controls.js';

// Exercise the shipped state machine with DOM-like controls and native event
// metadata. No browser, user layout, or HA service participates in these tests.
function fixture() {
  const previous = { window: globalThis.window, document: globalThis.document, performance: globalThis.performance };
  const windowListeners = new Map(), documentListeners = new Map(), controls = new Map();
  let clock = 0;
  const add = (listeners, type, fn) => listeners.set(type, [...(listeners.get(type) || []), fn]);
  const event = values => ({ defaultPrevented: false, immediateStopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.immediateStopped = true; }, ...values });
  const dispatch = (listeners, type, values) => {
    const current = event(values);
    for (const listener of listeners.get(type) || []) { listener(current); if (current.immediateStopped) break; }
    return current;
  };
  const doc = { hidden: false, addEventListener: (type, fn) => add(documentListeners, type, fn), getElementById: id => controls.get(id) || null };
  globalThis.window = { addEventListener: (type, fn) => add(windowListeners, type, fn) };
  globalThis.document = doc;
  globalThis.performance = { now: () => clock };
  initTouchControls();
  const control = ({ id = '', tagName = 'BUTTON', rowId = null, x = 50, y = 50, onFocus = null } = {}) => {
    const row = rowId ? { dataset: { id: rowId } } : null;
    const button = { id, tagName, rowId, x, y, calls: 0, disabled: false, isConnected: true, visible: true,
      closest(selector) { return selector === '.floor-scene-row' ? row : selector === 'button, summary' ? this : null; },
      checkVisibility() { return this.visible; },
      getBoundingClientRect() { return { left: this.x - 22, right: this.x + 22, top: this.y - 22, bottom: this.y + 22 }; },
      focus() { onFocus?.(this); },
      click() {
        const click = dispatch(documentListeners, 'click', { target: this, isTrusted: false, detail: 0, clientX: 0, clientY: 0 });
        if (!click.defaultPrevented && !this.disabled) this.calls++;
      },
    };
    if (id) controls.set(id, button);
    return button;
  };
  const pointer = (type, button, id, options = {}) => dispatch(windowListeners, type, {
    pointerType: 'touch', pointerId: id, isPrimary: true,
    target: button || { closest: () => null }, clientX: button?.x ?? 0, clientY: button?.y ?? 0, ...options,
  });
  const nativeClick = (button, id, options = {}) => {
    const click = dispatch(documentListeners, 'click', { target: button, isTrusted: true, detail: 1,
      pointerType: 'touch', ...(id === null ? {} : { pointerId: id }), clientX: button.x, clientY: button.y, ...options });
    if (!click.defaultPrevented && !button.disabled) button.calls++;
    return click;
  };
  return { control, pointer, nativeClick, doc,
    tap(button, id, options) { pointer('pointerdown', button, id, options); return pointer('pointerup', button, id, options); },
    remove(button) { button.isConnected = false; if (controls.get(button.id) === button) controls.delete(button.id); },
    tick(ms) { clock += ms; },
    blur() { dispatch(windowListeners, 'blur', {}); },
    visibility(hidden) { doc.hidden = hidden; dispatch(documentListeners, 'visibilitychange', {}); },
    dispose() { Object.assign(globalThis, previous); },
  };
}

let passed = 0;
function check(name, run) {
  const test = fixture();
  try { run(test); passed++; console.log(`  PASS ${name}`); } finally { test.dispose(); }
}

check('button/summary taps activate once and consume their retargeted native click', t => {
  for (const [id, tagName] of [[1, 'BUTTON'], [2, 'SUMMARY']]) {
    const button = t.control({ tagName, x: id * 60 });
    const other = t.control({ x: button.x });
    assert.equal(t.tap(button, id).defaultPrevented, true);
    assert.equal(button.calls, 1);
    assert.equal(t.nativeClick(other, id).defaultPrevented, true);
    assert.equal(other.calls, 0);
  }
});

check('a marker delegated to canvas navigation does not also activate on touch release', t => {
  const marker = t.control();
  t.pointer('pointerdown', marker, 1);
  t.pointer('pointerdown', null, 1, { overlayTap: () => marker.click() });
  t.pointer('pointerup', null, 1, { clientX: marker.x, clientY: marker.y });
  assert.equal(marker.calls, 0);
  assert.equal(t.nativeClick(marker, 1).defaultPrevented, true);
  assert.equal(marker.calls, 0);
});

check('a second touchdown does not erase the first delayed native-click token', t => {
  const first = t.control(), second = t.control({ x: 150 });
  t.tap(first, 1);
  t.pointer('pointerdown', second, 2);
  assert.equal(t.nativeClick(first, 1).defaultPrevented, true);
  t.pointer('pointerup', second, 2);
  assert.equal(t.nativeClick(second, 2).defaultPrevented, true);
  assert.deepEqual([first.calls, second.calls], [1, 1]);
});

check('two rapid taps retain both tokens even when native clicks arrive in reverse order', t => {
  const first = t.control(), second = t.control({ x: 150 });
  t.tap(first, 1); t.tap(second, 2);
  assert.equal(t.nativeClick(second, 2).defaultPrevented, true);
  assert.equal(t.nativeClick(first, 1).defaultPrevented, true);
  assert.deepEqual([first.calls, second.calls], [1, 1]);
});

check('legacy MouseEvent touch clicks match coordinates across multiple taps', t => {
  const first = t.control(), second = t.control({ x: 150 });
  t.tap(first, 1); t.tap(second, 2);
  assert.equal(t.nativeClick(first, null, { pointerType: undefined }).defaultPrevented, true);
  assert.equal(t.nativeClick(second, null, { pointerType: undefined }).defaultPrevented, true);
  assert.deepEqual([first.calls, second.calls], [1, 1]);
});

check('reused pointer IDs do not swallow a click at an unrelated position', t => {
  const button = t.control(), unrelated = t.control({ x: 150 });
  t.tap(button, 1);
  assert.equal(t.nativeClick(unrelated, 1).defaultPrevented, false);
  assert.equal(unrelated.calls, 1);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
});

check('a second finger cancels selection actions and their ghost click until all fingers leave', t => {
  const button = t.control({ id: 'selection-action-properties' });
  t.pointer('pointerdown', button, 1);
  t.pointer('pointerdown', null, 2, { isPrimary: false });
  t.pointer('pointerup', button, 1);
  assert.equal(button.calls, 0);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
  t.pointer('pointerdown', button, 3, { isPrimary: false });
  t.pointer('pointerup', button, 3, { isPrimary: false });
  assert.equal(t.nativeClick(button, 3).defaultPrevented, true);
  t.pointer('pointerup', null, 2, { isPrimary: false });
  t.tap(button, 4);
  assert.equal(button.calls, 1);
  assert.equal(t.nativeClick(button, 4).defaultPrevented, true);
});

check('scrolling or dragging over a control never activates it through a later native click', t => {
  const button = t.control();
  t.pointer('pointerdown', button, 1);
  t.pointer('pointermove', button, 1, { clientY: 65 });
  t.pointer('pointerup', button, 1, { clientY: 65 });
  assert.equal(button.calls, 0);
  assert.equal(t.nativeClick(button, 1, { clientY: 65 }).defaultPrevented, true);
});

check('pointercancel rejects the subsequent ghost click and permits a new tap', t => {
  const button = t.control();
  t.pointer('pointerdown', button, 1);
  t.pointer('pointercancel', button, 1);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
  assert.equal(button.calls, 0);
  t.tap(button, 2);
  assert.equal(button.calls, 1);
});

check('focus-time form replacement invokes the new stable-ID closure once', t => {
  let replacement;
  const original = t.control({ id: 'ep-entity-picker-button', onFocus: current => {
    t.remove(current); replacement = t.control({ id: current.id });
  } });
  t.tap(original, 1);
  assert.equal(original.calls, 0);
  assert.equal(replacement.calls, 1);
  assert.equal(t.nativeClick(replacement, 1).defaultPrevented, true);
  assert.equal(replacement.calls, 1);
});

check('scene-name submission can replace its row and still delete the same scene in one tap', t => {
  let replacement;
  const original = t.control({ id: 'floor-scene-delete-floor-tag', rowId: 'tag', onFocus: current => {
    t.remove(current); replacement = t.control({ id: current.id, rowId: current.rowId });
  } });
  t.tap(original, 1);
  assert.deepEqual([original.calls, replacement.calls], [0, 1]);
});

check('focus-time removal without a stable ID never invokes a detached closure', t => {
  const original = t.control({ onFocus: current => t.remove(current) });
  t.tap(original, 1);
  assert.equal(original.calls, 0);
  const other = t.control();
  assert.equal(t.nativeClick(other, 1).defaultPrevented, true);
  assert.equal(other.calls, 0);
});

check('replacement with a different row owner or element type is not activated', t => {
  for (const [id, tagName, rowId] of [['owner', 'BUTTON', 'other'], ['type', 'SUMMARY', 'tag']]) {
    let replacement;
    const original = t.control({ id, rowId: 'tag', onFocus: current => {
      t.remove(current); replacement = t.control({ id, tagName, rowId });
    } });
    t.tap(original, id === 'owner' ? 1 : 2);
    assert.deepEqual([original.calls, replacement.calls], [0, 0]);
  }
});

check('focus-time disable or hide prevents activation and suppresses the compatibility click', t => {
  for (const [id, change] of [[1, button => { button.disabled = true; }], [2, button => { button.visible = false; }]]) {
    const button = t.control({ onFocus: change });
    t.tap(button, id);
    assert.equal(button.calls, 0);
    assert.equal(t.nativeClick(button, id).defaultPrevented, true);
  }
});

check('true mouse input stays native beside a pending touch click', t => {
  const button = t.control();
  t.tap(button, 1);
  t.pointer('pointerdown', button, 9, { pointerType: 'mouse' });
  t.pointer('pointerup', button, 9, { pointerType: 'mouse' });
  assert.equal(button.calls, 1);
  assert.equal(t.nativeClick(button, 9, { pointerType: 'mouse', sourceCapabilities: { firesTouchEvents: false } }).defaultPrevented, false);
  assert.equal(button.calls, 2);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
});

check('legacy mouse sequences take priority without discarding an explicit touch ghost', t => {
  const button = t.control();
  t.tap(button, 1);
  t.pointer('pointerdown', button, 9, { pointerType: 'mouse' });
  t.pointer('pointerup', button, 9, { pointerType: 'mouse' });
  assert.equal(t.nativeClick(button, null, { pointerType: undefined }).defaultPrevented, false);
  assert.equal(t.nativeClick(button, null, { pointerType: undefined, sourceCapabilities: { firesTouchEvents: true } }).defaultPrevented, true);
  assert.equal(button.calls, 2);
});

check('keyboard and script clicks pass without consuming pending touch tokens', t => {
  const button = t.control();
  t.tap(button, 1);
  assert.equal(t.nativeClick(button, null, { pointerType: undefined, detail: 0 }).defaultPrevented, false);
  button.click();
  assert.equal(button.calls, 3);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
});

check('pen release and its native click activate exactly once', t => {
  const button = t.control();
  t.tap(button, 1, { pointerType: 'pen' });
  assert.equal(t.nativeClick(button, 1, { pointerType: 'pen', sourceCapabilities: { firesTouchEvents: false } }).defaultPrevented, true);
  assert.equal(button.calls, 1);
});

check('expired tokens no longer intercept later native clicks', t => {
  const button = t.control();
  t.tap(button, 1); t.tick(1000);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, false);
});

check('window blur and visibility loss clear incomplete gesture sessions', t => {
  const button = t.control();
  t.pointer('pointerdown', button, 1); t.blur(); t.pointer('pointerup', button, 1);
  assert.equal(button.calls, 0);
  assert.equal(t.nativeClick(button, 1).defaultPrevented, true);
  t.pointer('pointerdown', button, 2); t.visibility(true); t.pointer('pointerup', button, 2);
  assert.equal(button.calls, 0);
  assert.equal(t.nativeClick(button, 2).defaultPrevented, true);
  t.visibility(false); t.tap(button, 3);
  assert.equal(button.calls, 1);
});

console.log(`Touch controls: ${passed} state-machine regressions passed`);
