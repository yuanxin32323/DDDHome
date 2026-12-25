import assert from "node:assert/strict";
import { hidePanel, openExclusivePanel, showPanel } from "../js/utils.js";

const panelIds = ["control-panel", "edit-panel", "zone-panel", "catalog-panel", "device-catalog-panel", "settings-panel", "new-floor-panel", "shortcuts-panel"];
const panels = new Map(panelIds.map((id) => {
  const classes = new Set(["hidden"]);
  return [id, {
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
    },
  }];
}));
const previousDocument = globalThis.document;
const previousRaf = globalThis.requestAnimationFrame;
let frames = [];
let editing = false;
globalThis.document = { getElementById: (id) => panels.get(id), body: { classList: { contains: () => editing } }, dispatchEvent() {} };
const previousCustomEvent = globalThis.CustomEvent;
globalThis.CustomEvent ||= class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
globalThis.requestAnimationFrame = (callback) => frames.push(callback);
const flushFrames = () => {
  const pending = frames;
  frames = [];
  pending.forEach((callback) => callback());
};
const assertOnlyVisible = (expected) => {
  for (const [id, panel] of panels) {
    assert.equal(panel.classList.contains("hidden"), id !== expected, `${id}: hidden state`);
    assert.equal(panel.classList.contains("panel-visible"), id === expected, `${id}: animated state`);
  }
};

try {
  openExclusivePanel("device-catalog-panel");
  flushFrames();
  assertOnlyVisible("device-catalog-panel");

  openExclusivePanel("control-panel");
  flushFrames();
  assertOnlyVisible("control-panel");

  openExclusivePanel("device-catalog-panel");
  flushFrames();
  assertOnlyVisible("device-catalog-panel");

  // Rapid panel switches must not let an earlier animation revive a closed panel.
  openExclusivePanel("control-panel");
  openExclusivePanel("device-catalog-panel");
  openExclusivePanel("settings-panel");
  flushFrames();
  assertOnlyVisible("settings-panel");

  hidePanel("settings-panel");
  showPanel("device-catalog-panel");
  hidePanel("device-catalog-panel");
  flushFrames();
  assertOnlyVisible(null);

  for (const id of panelIds) {
    openExclusivePanel("device-catalog-panel");
    flushFrames();
    openExclusivePanel(id);
    flushFrames();
    assertOnlyVisible(id);
  }

  editing = true;
  for (const [id, panel] of panels) panel.dataset = { panelScope: id.includes('catalog') ? 'library' : id === 'settings-panel' ? 'modal' : 'properties' };
  openExclusivePanel('edit-panel');
  openExclusivePanel('catalog-panel');
  openExclusivePanel('settings-panel');
  flushFrames();
  for (const id of ['edit-panel', 'catalog-panel', 'settings-panel']) assert.equal(panels.get(id).classList.contains('hidden'), false, 'editing scopes coexist');
  openExclusivePanel('device-catalog-panel');
  flushFrames();
  assert.equal(panels.get('catalog-panel').classList.contains('hidden'), true);
  assert.equal(panels.get('edit-panel').classList.contains('hidden'), false);

  console.log("Panel visibility: device catalog exclusion, reverse switching, animation races, and all panel peers passed");
} finally {
  if (previousCustomEvent === undefined) delete globalThis.CustomEvent;
  else globalThis.CustomEvent = previousCustomEvent;
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
  if (previousRaf === undefined) delete globalThis.requestAnimationFrame;
  else globalThis.requestAnimationFrame = previousRaf;
}
