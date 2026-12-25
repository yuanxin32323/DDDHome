import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import * as THREE from 'three';
import { floorFramingHeight } from '../js/floor-height.js';

// Execute the real view behavior with scene/UI ports stubbed; no layout or HA I/O.
const source = (await fs.readFile(new URL('../js/view.js', import.meta.url), 'utf8'))
  .replace(/import[\s\S]*?from\s+"[^"]+";/g, '')
  .replace(/export\s+(?=(?:function|const|let)\b)/g, '');
const state = { activeFloorId: 'f1', viewMode: '3d', floorsStore: [{ id: 'f1' }], orthoHalfHeight: 8 };
const perspCamera = new THREE.PerspectiveCamera(38, 1.5, 0.1, 500);
const orthoCamera = new THREE.OrthographicCamera(-12, 12, 8, -8, 0.1, 500);
const orbit = { target: new THREE.Vector3(), mouseButtons: {}, update() {}, resetPan() {}, stopDamping() {} };
const document = { body: { classList: { toggle() {}, contains() { return false; } } }, querySelectorAll: () => [], getElementById: () => null };
const context = vm.createContext({ THREE, state, perspCamera, orthoCamera, orbit, document, floorFramingHeight,
  performance, DRAW_TOOLS: ['wall', 'rect'], transform: {},
  saved3d: { pos: new THREE.Vector3(), target: new THREE.Vector3() },
  wrap: { clientWidth: 390, clientHeight: 640 },
  computeBoundsFromWalls: () => ({ minX: -5, maxX: 5, minZ: -4, maxZ: 4 }),
  toast() {}, resize() {}, setActiveCamera() {}, applySceneFog() {}, setPlanPerfMode() {}, requestRender() {},
});
vm.runInContext(source, context);
const run = (code) => vm.runInContext(code, context);
perspCamera.position.set(-9, 10, 5);
orbit.target.set(1, 0.4, -2);
const originalPos = perspCamera.position.clone();
const originalTarget = orbit.target.clone();
orbit.enabled = true;
run('reframePreview({ width: 390, height: 844, previousAspect: 1.6 })');
assert.ok(perspCamera.position.distanceTo(orbit.target) > originalPos.distanceTo(originalTarget));
assert.ok(perspCamera.position.clone().sub(orbit.target).angleTo(originalPos.clone().sub(originalTarget)) < 1e-6);
run('reframePreview({ width: 1440, height: 900, previousAspect: 390/844 })');
assert.ok(perspCamera.position.distanceTo(originalPos) < 1e-9, 'portrait round-trip restores relative zoom');
assert.ok(orbit.target.equals(originalTarget), 'resize keeps the user target');
run('setViewMode("plan", { silent: true, instant: true })');
orthoCamera.position.set(3, 40, -1);
orthoCamera.zoom = 2.5;
state.orthoHalfHeight = 9;
orbit.target.set(3, 0, -1);
run('setViewMode("3d", { silent: true }); tickViewTween(performance.now() + 200)');
assert.equal(run('isViewTweening()'), true, 'a slow frame cannot skip most of the transition');
run('for (let i = 1; i <= 30; i++) tickViewTween(performance.now() + 200 + 30 * i)');
assert.ok(perspCamera.position.distanceTo(originalPos) < 1e-9, 'animated return restores 3D pose');
assert.ok(orbit.target.distanceTo(originalTarget) < 1e-9, 'animated return restores target');
run('setViewMode("plan", { silent: true }); interruptViewTransition()');
assert.equal(orthoCamera.zoom, 2.5);
assert.equal(state.orthoHalfHeight, 9);
assert.equal(orbit.target.x, 3);
assert.equal(run('isViewTweening()'), false);
assert.equal(orbit.enabled, true);
run('captureFloorView()');
state.activeFloorId = 'f2';
run('restoreFloorView()');
assert.equal(orthoCamera.zoom, 1, 'new floor fits');
assert.ok(state.orthoHalfHeight >= 10 / (390 / 640) / (2 * 0.76));
state.activeFloorId = 'f1';
run('restoreFloorView()');
assert.equal(orthoCamera.zoom, 2.5, 'returning floor restores plan zoom');
assert.equal(orbit.target.x, 3);
state.viewMode = '3d';
run('apply3dOrbitSettings()');
assert.equal(orbit.mouseButtons.MIDDLE, THREE.MOUSE.PAN);
assert.equal(orbit.touches.TWO, THREE.TOUCH.DOLLY_PAN);
assert.equal(orbit.minPolarAngle, THREE.MathUtils.degToRad(35));
assert.equal(orbit.maxPolarAngle, THREE.MathUtils.degToRad(70));
state.editMode = true;
for (const tool of ['select', 'furniture', 'device']) {
  state.currentTool = tool;
  run('syncOrbitMouseForTool()');
  assert.equal(orbit.mouseButtons.RIGHT, THREE.MOUSE.PAN);
  assert.equal(orbit.mouseButtons.LEFT, tool === 'select' ? THREE.MOUSE.ROTATE : -1);
}
state.currentTool = 'wall';
state.viewMode = '3d';
run('syncOrbitMouseForTool()');
assert.equal(orbit.mouseButtons.LEFT, -1);
assert.equal(orbit.mouseButtons.RIGHT, THREE.MOUSE.PAN);
state.viewMode = 'plan';
run('syncOrbitMouseForTool()');
assert.equal(orbit.mouseButtons.RIGHT, THREE.MOUSE.PAN);
state.currentTool = 'select';
run('syncOrbitMouseForTool()');
assert.equal(orbit.mouseButtons.RIGHT, -1, 'selection mode retains entity context menus');
run('clearViewSessions()');
assert.equal(run('floorCameraPose("f1")'), null);
console.log('View sessions, animated restoration, interruption, fitting and navigation passed.');
