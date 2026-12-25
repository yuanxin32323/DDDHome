import { clickEditor } from './editor-ui-helpers.mjs';
import assert from "node:assert/strict";
import { loadingScreenFlow } from './loading-screen-check.mjs';
import { haSettingsPersistenceFlow } from './ha-settings-persistence-check.mjs';
import { editorNavigationFlow } from './editor-navigation-check.mjs';
import { editorMenuFlow } from './editor-menu-check.mjs';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';
import { labelInteractionFlow } from "./test-label-interactions.mjs";
import { stableLabelFlow } from "./stable-label-check.mjs";
import { runExperienceChecks } from "./test-experience.mjs";
import { rightDragFlow } from './right-drag-check.mjs';
import { referenceVisualFlow } from './reference-visual-check.mjs';
import { deviceDisplayFlow } from './device-display-check.mjs';
import { labelCollapseFlow } from './label-collapse-check.mjs';
import { furnitureWorkflowFlow } from './furniture-workflow-check.mjs';
import { furnitureGalleryCheck } from './furniture-gallery-check.mjs';
import { furnitureControlsFlow } from './furniture-controls-check.mjs';
import { editorInputFlow } from './editor-input-check.mjs';
import { zoneSelectionFlow } from './zone-selection-check.mjs';
import { panelOverlayFlow } from './panel-overlay-check.mjs';
import { allFloorPreviewFlow } from './all-floor-preview-check.mjs';
import { selectionScanFlow } from './selection-scan-check.mjs';
import { nightEnvironmentFlow } from './night-environment-check.mjs';
import { unlimitedLightsFlow } from './unlimited-lights-check.mjs';
import { deviceLayersFlow } from './device-layers-check.mjs';
import { deviceDragFlow } from './device-drag-check.mjs';
import { organizationHistoryFlow, organizationCancelFlow, organizationTransferFlow } from './device-organization-boundaries-check.mjs';
import { chromium } from "playwright";
import { plan4fFlow } from './plan-4f-check.mjs';
import { furniturePlacementFlow } from './furniture-placement-check.mjs';
import { floorHeightFlow } from './floor-height-check.mjs';
import { openingDimensionsFlow } from './opening-dimensions-check.mjs';
import { floorSceneTagsFlow } from './floor-scene-tags-check.mjs';
import { allSecurityFlow } from './all-security-check.mjs';
import { modelFocusFlow } from './model-focus-check.mjs';
import { anchoredTransformFlow } from './anchored-transform-check.mjs';
import { previewRotationFlow } from './preview-rotation-check.mjs';
import { focusAllFlow } from './focus-all-check.mjs';
import { haPendingInputFlow } from './ha-pending-input-check.mjs';
import { floorLiveStateFlow } from './floor-live-state-check.mjs';
import { touchEditorFlow, catalogStateGestureFlow } from './touch-editor-check.mjs';
import { floorGestureFlow, allEditEntryFlow } from './floor-gesture-check.mjs';
import { tabletWorkspaceFlow } from './tablet-workspace-check.mjs';
import { previewUiFlow } from './preview-ui-check.mjs';
import { uiAuditFlow } from './ui-audit-check.mjs';
import { reliabilityFlow } from './reliability-check.mjs';
import { touchOrderFlow } from './touch-order-check.mjs';
import { editorSwitchingFlow } from './editor-switching-check.mjs';
import { selectionUIFlow, collectionUIFlow } from './selection-ui-check.mjs';
import { rotationUIFlow } from './rotation-ui-check.mjs';
import { resizeHandlesFlow } from './resize-handles-check.mjs';

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function waitForBoot(page) {
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
}

async function activateTool(page, tool) {
  await clickEditor(page, `[data-tool="${tool}"]`);
  await page.waitForTimeout(30);
}

async function longPress(page, locator, duration = 560) {
  const box = await locator.boundingBox();
  assert.ok(box, "long-press target must be visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(duration);
  await page.mouse.up();
  await page.waitForTimeout(60);
}

async function createLight(page) {
  await page.locator("#btn-edit-toggle").click();
  await activateTool(page, "device");
  await placeFromCatalog(page, '.device-catalog-item[data-device-type="light"]');
  const canvas = page.locator("#scene");
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 400 && box.height > 250, "editor canvas must retain a usable area");
  await expectText(page.locator("#device-name"), "灯光 1");
  await page.locator("#btn-edit-toggle").click();
  await page.waitForTimeout(300);
}

async function placeFromCatalog(page, selector) {
  await page.locator(`${selector} .device-keyboard-place`).click();
  await page.waitForTimeout(150);
  await page.locator('#selection-actions [data-action="properties"]').click();
}

async function expectText(locator, expected) {
  assert.equal(await locator.inputValue(), expected);
}

async function desktopFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);

  assert.match(await page.locator("#ha-status-text").innerText(), /未连接/);
  await createLight(page);
  const card = page.getByRole("button", { name: /灯光 1/ });
  await longPress(page, card);

  assert.equal(await page.locator(".device-config-only:visible").count(), 0, "preview must hide device configuration");
  const panel = await page.locator("#control-panel").boundingBox();
  const switcher = await page.locator("#view-switcher").boundingBox();
  assert.ok(panel && switcher);
  assert.equal(await page.locator("#home-panel-group, #btn-scenes-toggle, #btn-device-list").count(), 0);
  assert.equal(overlaps(panel, switcher), false, "device panel must not cover the view switcher");

  await page.getByRole("button", { name: "平面", exact: true }).click();
  assert.ok((await page.getByRole("button", { name: "平面", exact: true }).getAttribute("class"))?.includes("active"));
  await page.getByRole("button", { name: "3D", exact: true }).click();
  assert.ok((await page.getByRole("button", { name: "3D", exact: true }).getAttribute("class"))?.includes("active"));

  const activeFloor = page.locator(".floor-button.active:not(.all-btn)");
  const activeFloorId = await activeFloor.getAttribute("data-floor-id");
  const floorButtons = page.locator(".floor-button:not(.all-btn):not(.floor-add-btn)");
  assert.ok((await floorButtons.count()) >= 1);
  await floorButtons.last().click();
  assert.ok((await floorButtons.last().getAttribute("class"))?.includes("active"));
  const allFloors = page.getByRole("button", { name: "All", exact: true });
  await allFloors.click();
  assert.ok((await allFloors.getAttribute("class"))?.includes("active"));
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await clickEditor(page, `.floor-button[data-floor-id="${activeFloorId}"]`);
  await page.waitForTimeout(180);
  await longPress(page, card);

  assert.equal(await page.locator('#toggle-power').isChecked(), false, 'new local light starts off');
  await page.locator("#control-panel label.switch").click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#toggle-power').isChecked(), true, 'preview control turns the current light on');
  await page.locator("#control-panel label.switch").click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#toggle-power').isChecked(), false);
  assert.match(await card.innerText(), /关/);
  await page.locator('#panel-close').click();
  assert.equal(await page.locator('#device-list-panel:visible, #scene-selector, [data-scene]').count(), 0);

  const canvasShot = await page.locator("#scene").screenshot();
  const pixels = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const sample = document.createElement("canvas");
    sample.width = 64;
    sample.height = 36;
    const ctx = sample.getContext("2d");
    ctx.drawImage(image, 0, 0, sample.width, sample.height);
    const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
    const colors = new Set();
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) opaque += 1;
      colors.add(`${data[i] >> 4}:${data[i + 1] >> 4}:${data[i + 2] >> 4}:${data[i + 3] >> 4}`);
    }
    return { colors: colors.size, opaque };
  }, canvasShot.toString("base64"));
  assert.ok(pixels.opaque > 1000 && pixels.colors > 8, `3D canvas looks blank: ${JSON.stringify(pixels)}`);
  assert.deepEqual(errors, []);
  await context.close();
}

async function sceneHaFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { refreshDeviceViews } = await import("/js/device-state.js");
    const { registerSceneHooks } = await import("/js/scenes.js");
    state.devices = [
      { id: "dev-scene-ok", type: "light", name: "同步灯", room: "", x: 0, z: 0, y: 1.2, on: true, brightness: 100, kelvin: 4000, entityId: "light.scene_ok" },
      { id: "dev-scene-fail", type: "light", name: "故障灯", room: "", x: 1, z: 0, y: 1.2, on: true, brightness: 100, kelvin: 4000, entityId: "light.scene_fail" },
    ];
    state.deviceCollections = [];
    state.devices.forEach(device => { device.layerId = 'lighting'; device.collectionId = null; });
    refreshDeviceViews({ save: false });
    registerSceneHooks({
      isConnected: () => true,
      canControl: () => true,
      setLight: async (device) => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        if (device.entityId === "light.scene_fail") throw new Error("mock failure");
      },
    });
  });
  // Legacy lighting presets are separate from floor scene/script tags.
  const result = await page.evaluate(async () => (await import('/js/scenes.js')).applySceneMode('away', {}, { execution: 'ha' }));
  assert.equal(result.succeeded, 1);
  assert.equal(result.failed, 1);
  const resultToast = page.locator(".toast-item").filter({ hasText: "1 个成功" });
  await resultToast.waitFor({ state: "visible", timeout: 7000 });
  assert.match(await resultToast.innerText(), /1 个成功，1 个失败.*故障灯/);
  const remoteState = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    return Object.fromEntries(state.devices.map((device) => [device.entityId, device.on]));
  });
  assert.equal(remoteState["light.scene_ok"], false);
  assert.equal(remoteState["light.scene_fail"], true, "failed HA device must roll back");
  await context.close();
}

async function lightingFocusFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { refreshDeviceViews } = await import("/js/device-state.js");
    state.currentMode = "lighting";
    state.expandedCollectionId = null;
    state.deviceCollections = [{ id: 'office-group', name: '办公区', layerId: 'lighting', x: 0, y: 1.2, z: 0 }];
    state.devices = [
      { id: "office-1", type: "light", name: "办公主灯", room: "办公区", x: -0.25, z: 0, y: 1.2, on: false, brightness: 0, kelvin: 4000 },
      { id: "office-2", type: "light", name: "办公辅灯", room: "办公区", x: 0, z: 0.08, y: 1.2, on: false, brightness: 0, kelvin: 4000 },
      { id: "office-3", type: "light", name: "办公壁灯", room: "办公区", x: 0.2, z: -0.04, y: 1.2, on: true, brightness: 45, kelvin: 3500 },
      { id: "living-1", type: "light", name: "客厅主灯", room: "客厅", x: 3, z: 0, y: 1.2, on: true, brightness: 80, kelvin: 4000 },
      { id: "bed-1", type: "light", name: "卧室灯", room: "卧室", x: -3, z: 0, y: 1.2, on: false, brightness: 0, kelvin: 4000 },
    ];
    state.devices.forEach(device => { device.layerId = 'lighting'; device.collectionId = device.id.startsWith('office-') ? 'office-group' : null; });
    refreshDeviceViews({ rebuildLabels: true, save: false });
  });
  await page.waitForTimeout(800);

  const officeCluster = page.locator('[data-id="office-group"]');
  assert.equal(await officeCluster.locator('.value').textContent(), '开 1 · 关 2', 'collapsed collection reports light on/off counts');
  assert.ok(await officeCluster.evaluate(el => el.classList.contains('on')), 'lit collection is highlighted');
  await officeCluster.evaluate(el => { window.collectionCountLabel = el; });
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    Object.assign(state.devices.find(device => device.id === 'office-1'), { on: true, brightness: 0 });
    Object.assign(state.devices.find(device => device.id === 'office-2'), { on: true, brightness: 60 });
    refreshDeviceViews({ save: false });
  });
  assert.equal(await officeCluster.locator('.value').textContent(), '开 2 · 关 1', 'state refresh updates counts and treats zero brightness as off');
  assert.equal(await officeCluster.evaluate(el => el === window.collectionCountLabel), true, 'state updates preserve the collection label DOM');
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    window.collectionPowerBefore = state.devices.filter(device => device.collectionId === 'office-group').map(device => ({ id: device.id, on: device.on, brightness: device.brightness }));
    for (const device of state.devices.filter(device => device.collectionId === 'office-group')) device.on = false;
    (await import('/js/device-state.js')).refreshDeviceViews({ save: false });
  });
  assert.ok(await officeCluster.evaluate(el => el.classList.contains('off') && !el.classList.contains('on')), 'all-off removes collection highlight immediately');
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    for (const saved of window.collectionPowerBefore) Object.assign(state.devices.find(device => device.id === saved.id), saved);
    delete window.collectionPowerBefore;
    (await import('/js/device-state.js')).refreshDeviceViews({ save: false });
  });
  assert.ok(await officeCluster.evaluate(el => el.classList.contains('on')), 'turning lights back on restores collection highlight');
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    state.editMode = true;
    refreshDeviceViews({ rebuildLabels: true, save: false });
  });
  assert.equal(await officeCluster.locator('.value').textContent(), '开 2 · 关 1', 'editing shows the same collapsed light counts');
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    state.editMode = false;
    for (const id of ['office-1', 'office-2']) Object.assign(state.devices.find(device => device.id === id), { on: false, brightness: 0 });
    refreshDeviceViews({ rebuildLabels: true, save: false });
    delete window.collectionCountLabel;
  });
  // Device view refreshes schedule the preview camera frame asynchronously.
  // Compare both states in that frame, not one in the editor's offset frame.
  await page.waitForFunction(async () => {
    const { orbit } = await import('/js/scene.js');
    return orbit.frame.y === 0 && orbit.frame.x > 0 && !document.getElementById('room-deck').hidden;
  });
  const collapsedClusterBox = await officeCluster.boundingBox();
  assert.ok(collapsedClusterBox);
  await officeCluster.click();
  await page.waitForTimeout(700);
  assert.equal(await officeCluster.locator('.value').textContent(), '3 个设备', 'expanded collection retains its member count');
  const expandedClusterBox = await officeCluster.boundingBox();
  assert.ok(expandedClusterBox);
  assert.ok(
    Math.abs((collapsedClusterBox.x + collapsedClusterBox.width / 2) - (expandedClusterBox.x + expandedClusterBox.width / 2)) < 2 &&
      Math.abs((collapsedClusterBox.y + collapsedClusterBox.height) - (expandedClusterBox.y + expandedClusterBox.height)) < 2,
    `expanded cluster control must stay at its original projected anchor: ${JSON.stringify({collapsedClusterBox, expandedClusterBox})}`
  );
  assert.equal(await page.locator("#labels .device-label").count(), 4, "expanded collection isolates its anchor and members");
  assert.equal(await page.locator('#labels [data-id="living-1"], #labels [data-id="bed-1"]').count(), 0);

  const lightLabels = await page.locator(".device-label.expanded-light").all();
  assert.equal(lightLabels.length, 3);
  const boxes = [];
  for (const label of lightLabels) boxes.push(await label.boundingBox());
  for (let i = 0; i < boxes.length; i += 1) {
    assert.ok(boxes[i], "expanded light label must be visible");
    for (let j = i + 1; j < boxes.length; j += 1) {
      assert.equal(overlaps(boxes[i], boxes[j]), false, "expanded light labels must not overlap");
    }
  }
  const leaderWidths = await page.locator(".device-label-leader").evaluateAll((leaders) =>
    leaders.map((leader) => Number.parseFloat(leader.style.width || "0"))
  );
  assert.equal(leaderWidths.length, 3);
  assert.ok(leaderWidths.every((width) => width > 6), `every expanded light needs a visible leader: ${leaderWidths}`);
  if (process.env.LIGHTING_SCREENSHOT) await page.screenshot({ path: process.env.LIGHTING_SCREENSHOT });

  const panel = page.locator("#control-panel");
  assert.equal(await panel.isVisible(), false);
  await page.locator('.device-label[data-id="office-1"]').click();
  await page.waitForTimeout(80);
  const afterShortPress = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    return state.devices.find((device) => device.id === "office-1")?.on;
  });
  assert.equal(afterShortPress, true, "short press must toggle the light");
  assert.equal(await panel.isVisible(), false, "short press must not open details");

  const heldLabel = page.locator('.device-label[data-id="office-1"]');
  await longPress(page, heldLabel);
  assert.equal(await panel.isVisible(), true, "long press must open device details");
  assert.equal(await page.locator("#brightness-row").isVisible(), true);
  assert.equal(await page.locator("#kelvin-row").isVisible(), true);
  const afterLongPress = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    return state.devices.find((device) => device.id === "office-1")?.on;
  });
  assert.equal(afterLongPress, true, "long press must not toggle the light");
  const screenshot = await page.screenshot();
  assert.ok(screenshot.length > 10_000, "lighting focus screenshot must be non-empty");
  assert.deepEqual(errors, []);
  await context.close();
}

async function denseLightingLayoutFlow(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { refreshDeviceViews } = await import("/js/device-state.js");
    state.currentMode = "lighting";
    state.expandedCollectionId = null;
    state.deviceCollections = [{ id: 'dense-group', name: '密集区', layerId: 'lighting', x: 0, y: 1.2, z: 0 }];
    state.devices = Array.from({ length: 12 }, (_, index) => ({
      id: `dense-${index}`,
      type: "light",
      layerId: 'lighting',
      collectionId: 'dense-group',
      name: `灯光 ${index + 1}`,
      room: "密集区",
      x: (index % 4) * 0.08 - 0.12,
      z: Math.floor(index / 4) * 0.08 - 0.08,
      y: 1.2,
      on: index % 2 === 0,
      brightness: index % 2 === 0 ? 60 : 0,
      kelvin: 4000,
    }));
    state.devices.push({ id: "outside", type: "light", layerId: 'lighting', collectionId: null, name: "其它灯", room: "其它区域", x: 3, z: 3, y: 1.2, on: true, brightness: 80, kelvin: 4000 });
    refreshDeviceViews({ rebuildLabels: true, save: false });
  });
  await page.waitForTimeout(100);
  await page.locator('[data-id="dense-group"]').click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator('.device-label[data-id="outside"]').count(), 0, 'expansion hides unrelated same-layer labels');
  const readLayout = () => page.locator(".device-label.expanded-light").evaluateAll((labels) => labels.filter(label => getComputedStyle(label).visibility !== 'hidden').map((label) => {
    const rect = label.getBoundingClientRect();
    const wrap = document.getElementById('canvas-wrap').getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, left: rect.x + rect.width / 2 - wrap.x, top: rect.y + rect.height / 2 - wrap.y };
  }));
  const assertLayout = async () => {
    const settled = await page.evaluate(async () => {
      let previous = '';
      let stable = 0;
      const deadline = performance.now() + 15000;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        // Orbit damping can keep changing insignificant floating-point digits.
        const wrap = document.getElementById('canvas-wrap').getBoundingClientRect();
        const signature = [...document.querySelectorAll('.device-label')].map(label => {
          const rect = label.getBoundingClientRect();
          return `${(rect.x + rect.width / 2 - wrap.x).toFixed(1)}:${(rect.y + rect.height / 2 - wrap.y).toFixed(1)}:${label.style.visibility}`;
        }).join('|');
        stable = signature === previous ? stable + 1 : 0;
        previous = signature;
        if (stable >= 4) return true;
      }
      return false;
    });
    assert.ok(settled, 'dense layout must settle before testing stable-state collisions');
    const boxes = await readLayout();
    assert.ok(boxes.length > 0 && boxes.length <= 12);
    assert.equal(await page.locator('.device-label.expanded-light[data-kind="device"]').count(), 12, 'all collection members remain represented');
    assert.equal(await page.locator('#device-label-overflow').isVisible(), false, 'preview must not reopen the removed list');
    const clusterBox = await page.locator('[data-id="dense-group"]').boundingBox();
    assert.ok(clusterBox);
    const layoutDebug = await page.evaluate(async () => {
      const { state } = await import("/js/state.js");
      const cluster = document.querySelector('[data-id="dense-group"]');
      const wrap = document.getElementById("canvas-wrap")?.getBoundingClientRect();
      const clusterBox = cluster?.getBoundingClientRect();
      return { expanded: state.expandedCollectionId, clusterLeft: clusterBox && clusterBox.x + clusterBox.width / 2 - wrap.x, clusterTop: clusterBox && clusterBox.y + clusterBox.height / 2 - wrap.y, wrap: wrap && { x: wrap.x, y: wrap.y, width: wrap.width, height: wrap.height } };
    });
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
        `dense label must stay in ${viewport.width}x${viewport.height}: ${JSON.stringify({ box, layoutDebug })}`);
      assert.equal(overlaps(box, clusterBox), false,
        `cluster overlaps a light label in ${viewport.width}x${viewport.height}: ${JSON.stringify({ box, clusterBox, layoutDebug })}`);
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.equal(overlaps(box, boxes[j]), false, `dense labels overlap in ${viewport.width}x${viewport.height}`);
      }
    }
    const leaders = await page.locator(".device-label-leader").evaluateAll((items) => items.filter(item => getComputedStyle(item).display !== 'none').map((item) => Number.parseFloat(item.style.width || "0")));
    assert.equal(leaders.length, boxes.length);
    assert.ok(leaders.every((width) => width > 6));
  };
  await assertLayout();
  const canvas = await page.locator("#scene").boundingBox();
  assert.ok(canvas);
  const dragStart = await page.evaluate(() => {
    const rect = document.getElementById("scene")?.getBoundingClientRect();
    if (!rect) return null;
    const candidates = [[0.18, 0.78], [0.82, 0.78], [0.18, 0.55], [0.82, 0.55], [0.5, 0.82]];
    for (const [rx, ry] of candidates) {
      const x = rect.left + rect.width * rx;
      const y = rect.top + rect.height * ry;
      if (document.elementFromPoint(x, y)?.id === 'scene') return { x, y };
    }
    return { x: rect.left + 16, y: rect.bottom - 16 };
  });
  assert.ok(dragStart);
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.mouse.down();
  await page.mouse.move(Math.min(canvas.x + canvas.width - 16, dragStart.x + 70), dragStart.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(160);
  assert.ok(await page.locator(".device-label.expanded-light").count() > 0, "canvas drag preserves the expanded collection");
  assert.ok(await page.locator(".device-label-leader").count() > 0, "outside interaction preserves expanded leaders");
  await page.waitForTimeout(600);
  await assertLayout();
  await page.locator('[data-id="dense-group"]').click();
  await page.waitForTimeout(500);
  assert.equal(await page.locator(".device-label-leader").count(), 0, "collapsing must remove every leader");
  if (viewport.width >= 1024 && viewport.height >= 620) {
    assert.deepEqual(await page.locator('#room-deck .room-tile').evaluateAll(rows => rows.map(row => row.dataset.device).sort()),
      [...Array.from({ length: 12 }, (_, i) => `dense-${i}`), 'outside'].sort(), 'the room deck reaches every dense and independent device');
  }
  await context.close();
}

async function haLifecycleFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const result = await page.evaluate(async () => {
    const OriginalWebSocket = window.WebSocket;
    const sockets = [];
    class FakeWebSocket {
      static OPEN = 1;
      constructor(url) {
        this.url = url;
        this.readyState = FakeWebSocket.OPEN;
        sockets.push(this);
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: "auth_required" }) }));
      }
      send(raw) {
        const message = JSON.parse(raw);
        if (message.type === "auth") {
          queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: "auth_ok", ha_version: "mock" }) }));
          return;
        }
        const result = message.type === "get_states"
          ? [{ entity_id: "light.lifecycle", state: "on", attributes: { brightness: 255 } }]
          : null;
        queueMicrotask(() => this.onmessage?.({
          data: JSON.stringify({ id: message.id, type: "result", success: true, result }),
        }));
      }
      close() {
        this.readyState = 3;
        queueMicrotask(() => this.onclose?.());
      }
    }
    window.WebSocket = FakeWebSocket;
    const { HomeAssistantClient } = await import("/js/ha-client.js");
    const client = new HomeAssistantClient();
    const statuses = [];
    const events = [];
    client.onStatus((status) => statuses.push(status));
    client.onState((entityId, state) => events.push({ entityId, state }));
    const waitFor = async (predicate) => {
      for (let i = 0; i < 50 && !predicate(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      return predicate();
    };
    client.connect("http://mock-ha:8123", "test-token");
    const firstConnected = await waitFor(() => client.status === "connected" && client.states.has("light.lifecycle"));
    const oldSocket = sockets[0];
    oldSocket.close();
    await waitFor(() => client.status === "disconnected");
    client._open();
    const reconnected = await waitFor(() => sockets.length === 2 && client.status === "connected");
    oldSocket.onmessage?.({ data: JSON.stringify({ type: "auth_invalid", message: "stale" }) });
    sockets[1].onmessage?.({
      data: JSON.stringify({
        type: "event",
        event: {
          event_type: "state_changed",
          data: {
            entity_id: "light.lifecycle",
            old_state: { entity_id: "light.lifecycle", state: "on", attributes: {} },
            new_state: null,
          },
        },
      }),
    });
    const entityDeleted = !client.states.has("light.lifecycle") && events.some((event) => event.entityId === "light.lifecycle" && event.state === null);
    const staleIgnored = client.status === "connected";
    client.disconnect();
    window.WebSocket = OriginalWebSocket;
    return { firstConnected, reconnected, entityDeleted, staleIgnored, statuses, socketCount: sockets.length };
  });
  assert.equal(result.firstConnected, true);
  assert.equal(result.reconnected, true);
  assert.equal(result.entityDeleted, true);
  assert.equal(result.staleIgnored, true);
  assert.equal(result.socketCount, 2);
  assert.ok(result.statuses.includes("disconnected") && result.statuses.filter((status) => status === "connected").length >= 2);
  await context.close();
}

async function deviceCatalogFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { ha } = await import("/js/devices-panel.js");
    const { refreshDeviceViews } = await import("/js/device-state.js");
    const { refreshDeviceCatalog } = await import("/js/device-catalog.js");
    state.devices = [];
    ha.status = "connected";
    ha.states = new Map([
      ["light.office", { entity_id: "light.office", state: "on", attributes: { friendly_name: "办公灯", brightness: 128, color_temp_kelvin: 3500 } }],
      ["switch.coffee", { entity_id: "switch.coffee", state: "off", attributes: { friendly_name: "咖啡机" } }],
      ["sensor.temperature", { entity_id: "sensor.temperature", state: "23.6", attributes: { friendly_name: "室温", unit_of_measurement: "°C" } }],
    ]);
    refreshDeviceViews({ rebuildLabels: true, save: false });
    refreshDeviceCatalog();
  });
  await page.locator("#btn-edit-toggle").click();
  await activateTool(page, "device");
  await page.locator('#device-catalog-filter').selectOption('all');
  assert.equal(await page.locator(".device-catalog-item").count(), 3, "catalog must list supported HA entities");
  assert.match(await page.locator("#device-catalog-source").innerText(), /Home Assistant/);
  assert.match(await page.locator('[data-device-key="light.office"]').innerText(), /办公灯[\s\S]*light\.office/);

  await placeFromCatalog(page, '[data-device-key="light.office"]');
  const canvas = page.locator("canvas");
  const canvasBox = await canvas.boundingBox();
  assert.ok(canvasBox);
  await page.waitForTimeout(100);
  const placed = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const dev = state.devices[0];
    return dev && { id: dev.id, entityId: dev.entityId, name: dev.name, on: dev.on, brightness: dev.brightness, kelvin: dev.kelvin, x: dev.x, z: dev.z };
  });
  assert.equal(placed?.entityId, "light.office");
  assert.equal(placed?.name, "办公灯");
  assert.equal(placed?.on, true);
  assert.ok(placed?.brightness >= 49 && placed?.brightness <= 51);
  assert.equal(placed?.kelvin, 3500);
  assert.equal(await page.locator('#labels .device-label[data-kind="device"]').count(), 1, "edit mode must show placed devices");

  const marker = page.locator(`.device-label[data-id="${placed.id}"]`);
  const markerBox = await marker.boundingBox();
  assert.ok(markerBox);
  await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(markerBox.x + markerBox.width / 2 + 70, markerBox.y + markerBox.height / 2 + 25, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const moved = await page.evaluate(async (id) => {
    const { state } = await import("/js/state.js");
    const dev = state.devices.find((item) => item.id === id);
    return dev && { x: dev.x, z: dev.z };
  }, placed.id);
  assert.ok(moved && (moved.x !== placed.x || moved.z !== placed.z), "dragging a marker must update device coordinates");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(80);
  const undone = await page.evaluate(async (id) => {
    const { state } = await import("/js/state.js");
    const dev = state.devices.find((item) => item.id === id);
    return dev && { x: dev.x, z: dev.z };
  }, placed.id);
  assert.deepEqual(undone, { x: placed.x, z: placed.z }, "device drag must be undoable");
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(80);

  await page.locator(`.device-label[data-id="${placed.id}"]`).click();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.device-label[data-kind="device"]').count(), 0, "Delete must remove the selected device");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.device-label[data-kind="device"]').count(), 1, "deleted device must restore through undo");

  await activateTool(page, "device");
  await page.locator('#device-catalog-filter').selectOption('all');
  assert.equal(await page.locator('[data-device-key="light.office"] .device-keyboard-place').isDisabled(), true, "placed HA entity must be disabled in catalog");
  await page.locator('[data-device-key="switch.coffee"] .device-drag-handle').dragTo(canvas, {
    targetPosition: { x: canvasBox.width * 0.45, y: canvasBox.height * 0.58 },
  });
  await page.waitForTimeout(100);
  const entityIds = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    return state.devices.map((dev) => dev.entityId).sort();
  });
  assert.deepEqual(entityIds, ["light.office", "switch.coffee"], "drag-drop must place and bind the selected HA entity");

  const coffee = await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    return state.devices.find((dev) => dev.entityId === "switch.coffee")?.id;
  });
  await page.locator(`.device-label[data-id="${coffee}"]`).click();
  assert.equal(await page.locator("#btn-delete-device").isVisible(), true, "device panel must expose deletion in edit mode");
  await page.locator("#btn-delete-device").click();
  await page.locator("#modal-confirm").click();
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.device-label[data-kind="device"]').count(), 1, "panel deletion must remove only the selected device");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.device-label[data-kind="device"]').count(), 2, "panel deletion must be undoable");

  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    const { refreshDeviceCatalog } = await import('/js/device-catalog.js');
    for (let i = 0; i < 24; i++) {
      const id = `light.repeat_${i}`;
      ha.states.set(id, { entity_id: id, state: 'off', attributes: { friendly_name: `连续放置灯 ${i}` } });
    }
    refreshDeviceCatalog();
  });
  await activateTool(page, 'device');
  await page.locator('#device-catalog-filter').selectOption('light');
  await page.locator('#device-catalog-search').fill('连续放置');
  const repeatHandle = page.locator('[data-device-key="light.repeat_9"] .device-drag-handle');
  await repeatHandle.scrollIntoViewIfNeeded();
  const savedCatalogScroll = await page.locator('#device-catalog-list').evaluate(el => el.scrollTop);
  assert.ok(savedCatalogScroll > 0, 'return test must exercise a scrolled catalog');
  const repeatCanvas = await canvas.boundingBox();
  await repeatHandle.dragTo(canvas, { targetPosition: { x: repeatCanvas.width * 0.35, y: repeatCanvas.height * 0.55 } });
  await page.locator('#selection-actions').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#control-panel').isVisible(), false, 'drag addition keeps full properties closed');
  await page.locator('#selection-actions [data-action="add"]').click();
  await page.locator('#device-catalog-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#device-catalog-panel').isVisible(), true, 'continue adding returns to the catalog');
  assert.equal(await page.locator('#control-panel').isVisible(), false, 'returned catalog must stay exclusive');
  assert.equal(await page.locator('#device-catalog-filter').inputValue(), 'light');
  assert.equal(await page.locator('#device-catalog-search').inputValue(), '连续放置');
  assert.ok(Math.abs(await page.locator('#device-catalog-list').evaluate(el => el.scrollTop) - savedCatalogScroll) < 1, 'catalog return must preserve its scroll position');
  assert.equal(await repeatHandle.isDisabled(), true, 'returned catalog refreshes placed-entity state');
  await placeFromCatalog(page, '[data-device-key="light.repeat_11"]');
  await page.locator('#panel-close').click();
  await page.locator('#selection-actions [data-action="add"]').click();
  await page.locator('#device-catalog-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#device-catalog-panel').isVisible(), true, 'continued placement needs no tool-menu reopen');
  assert.equal(await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return state.devices.filter(dev => dev.entityId?.startsWith('light.repeat_')).length;
  }), 2);
  await activateTool(page, 'select');
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { openPanel } = await import('/js/devices-panel.js');
    openPanel(state.devices[0].id);
  });
  await page.locator('#panel-close').click();
  assert.equal(await page.locator('#device-catalog-panel').isVisible(), false, 'ordinary selection must not reopen an old catalog');
  assert.deepEqual(errors, []);
  await context.close();
}

async function editorFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  // A pending zone survives drawing a separate area, history and two saves.
  seedSQLite(context, { version: 5, activeFloorId: 'editor-fixture', floors: [{
    id: 'editor-fixture', name: 'Editor', walls: [], doors: [], windows: [], furniture: [],
    devices: [], deviceCollections: [],
    zones: [{ id: 'pending-zone', name: '已有房间', x: 3.5, z: 2.6, points: [] }],
    floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
  }] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  const workspace = name => page.locator(`#editor-workspaces [data-workspace="${name}"]`).click();
  const draw = async tool => {
    if (!await page.locator('#editor-layout-tools').isVisible()) await workspace('layout');
    await activateTool(page, tool);
    await page.locator('#editor-library').waitFor({ state: 'hidden' });
  };
  await page.locator("#btn-edit-toggle").click();
  await page.getByRole("button", { name: "平面", exact: true }).click();
  await page.waitForTimeout(250);
  const canvas = page.locator("#scene");
  const box = await canvas.boundingBox();
  assert.ok(box);
  const click = (x, y) => page.mouse.click(box.x + x, box.y + y);

  await draw("wall");
  await click(300, 185);
  await click(780, 185);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);

  const wallPoints = await page.evaluate(async () => {
    const { camera, canvas, entities } = await import("/js/scene.js");
    const { wallEndpoints } = await import("/js/entities.js");
    const wall = [...entities.values()].filter((obj) => obj.userData?.kind === "wall").at(-1);
    if (!wall) return null;
    const ends = wallEndpoints(wall);
    const rect = canvas.getBoundingClientRect();
    const project = (ratio) => {
      const x = ends.x1 + (ends.x2 - ends.x1) * ratio;
      const z = ends.z1 + (ends.z2 - ends.z1) * ratio;
      const p = wall.position.clone().set(x, 0, z);
      wall.parent.updateWorldMatrix(true, false);
      wall.parent.localToWorld(p);
      p.project(camera);
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    };
    return { door: project(0.32), window: project(0.68) };
  });
  assert.ok(wallPoints, "wall drawing must create a wall");

  await draw("door");
  await page.mouse.click(wallPoints.door.x, wallPoints.door.y);
  await draw("wall");
  await click(300, 285);
  await click(780, 285);
  await page.keyboard.press("Enter");
  const windowPoints = await page.evaluate(async () => {
    const { camera, canvas, entities } = await import("/js/scene.js");
    const { wallEndpoints } = await import("/js/entities.js");
    const { state } = await import('/js/state.js');
    window.editorInputSelectionReady = () => state.currentTool === 'select' && state.selected?.userData.kind === 'furniture';
    const usedWallIds = new Set(
      [...entities.values()]
        .filter((obj) => obj.userData?.kind === "door" || obj.userData?.kind === "window")
        .map((obj) => obj.userData.wallId)
    );
    const walls = [...entities.values()]
      .filter((obj) => obj.userData?.kind === "wall" && !usedWallIds.has(obj.userData.id))
      .filter((obj) => (obj.userData.length || 0) >= 1.6)
      .sort((a, b) => (b.userData.length || 0) - (a.userData.length || 0));
    const rect = canvas.getBoundingClientRect();
    return walls.flatMap((wall) => {
      const ends = wallEndpoints(wall);
      return [0.25, 0.5, 0.75].map((ratio) => {
        const p = wall.position.clone().set(
          ends.x1 + (ends.x2 - ends.x1) * ratio,
          0,
          ends.z1 + (ends.z2 - ends.z1) * ratio
        );
        wall.parent.updateWorldMatrix(true, false);
        wall.parent.localToWorld(p);
        p.project(camera);
        return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
      });
    });
  });
  await draw("window");
  for (const point of windowPoints) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(20);
    const created = await page.evaluate(async () => {
      const { entities } = await import("/js/scene.js");
      return [...entities.values()].some((obj) => obj.userData?.kind === "window");
    });
    if (created) break;
  }

  await workspace('furnish');
  await page.locator('#catalog-grid .catalog-item[data-furniture-type="sofaWhite"]').click();
  await page.waitForFunction(() => window.editorInputSelectionReady());
  await workspace('lighting');
  await page.locator('#device-catalog-list [data-model-id="ceiling-light-white"] .device-keyboard-place').click();
  await page.locator('#control-panel').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.length), 1, 'device placement adds one device');
  await page.locator("#btn-undo").click();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.length), 0, 'device undo removes the added device');
  await page.locator("#btn-redo").click();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.length), 1, 'device redo restores the device');
  await draw("zone");
  // Switching tools schedules layout, then ResizeObserver schedules projection.
  // Wait for both before a screen-space polygon; 30ms is not enough under suite load.
  const zoneViewportReady = await page.evaluate(async () => {
    const { camera, canvas } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    let previous = '';
    let stableFrames = 0;
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const rect = canvas.getBoundingClientRect();
      const aspect = (camera.right - camera.left) / (camera.top - camera.bottom);
      const signature = JSON.stringify([rect.toJSON(), camera.projectionMatrix.elements, camera.matrixWorld.elements]);
      const ready = !state.viewTweening && rect.width > 0 && rect.height > 0
        && Math.abs(aspect - rect.width / rect.height) < 0.001;
      stableFrames = ready && signature === previous ? stableFrames + 1 : 0;
      previous = signature;
      if (stableFrames >= 3) return true;
    }
    return false;
  });
  assert.ok(zoneViewportReady, 'zone drawing requires a settled canvas and matching camera projection');
  await click(360, 300);
  await click(430, 300);
  await click(430, 385);
  await click(360, 385); // Close on axis with the editor's default orthogonal constraint.
  await click(360, 300);
  await page.waitForTimeout(180);

  const readCounts = () => page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { entities } = await import("/js/scene.js");
    const kinds = {};
    for (const obj of entities.values()) kinds[obj.userData?.kind] = (kinds[obj.userData?.kind] || 0) + 1;
    return { devices: state.devices.length, hasRooms: 'rooms' in state,
      pendingZone: state.zones.some(zone => zone.id === 'pending-zone' && zone.name === '已有房间' && zone.points.length === 0),
      name: state.zones.find(zone => zone.points.length >= 3)?.name,
      zones: state.zones.filter(zone => zone.points.length >= 3).length, kinds };
  });
  const created = await readCounts();
  assert.ok(created.kinds.wall >= 1, `wall was not created: ${JSON.stringify(created)}`);
  assert.ok(created.kinds.furniture >= 1, `furniture was not created: ${JSON.stringify(created)}`);
  assert.ok(created.kinds.door >= 1, `door was not created: ${JSON.stringify(created)}`);
  assert.ok(created.kinds.window >= 1, `window was not created: ${JSON.stringify(created)}`);
  assert.equal(created.devices, 1);
  assert.ok(created.pendingZone && !created.hasRooms);
  assert.equal(created.zones, 1);

  await page.keyboard.press("Control+z");
  await page.waitForTimeout(120);
  assert.equal((await readCounts()).zones, 0, "Undo must revert the complete zone gesture");
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(120);
  assert.equal((await readCounts()).zones, 1, "Redo must restore the complete zone gesture");

  const saveWith = async (action, expectedName) => {
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      page.locator(action).click(),
    ]);
    const [saved] = (await (await context.request.get('/api/layout')).json()).floors;
    assert.equal('rooms' in saved, false, 'saving must not recreate the old name-pin collection');
    assert.equal(saved.zones.length, 2, 'save preserves exactly one pending and one drawn area');
    assert.equal(saved.zones.find(zone => zone.id === 'pending-zone')?.name, '已有房间');
    assert.equal(saved.zones.find(zone => zone.points.length >= 3)?.name, expectedName);
  };
  await saveWith('#btn-save', created.name);
  // Exit only writes dirty layouts. Rename through the area list after the
  // explicit save and check that leaving the editor persists that change.
  await workspace('layout');
  await page.locator('#floor-area-list [data-area-id]:not(.pending-area)').click();
  await page.locator('#zone-name').fill('新建客厅');
  await page.locator('#zone-name').press('Tab');
  assert.equal((await readCounts()).name, '新建客厅');
  await saveWith('#btn-edit-toggle', '新建客厅');
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const restored = await readCounts();
  assert.equal(restored.devices, created.devices);
  assert.equal(restored.zones, created.zones);
  assert.ok(restored.pendingZone && !restored.hasRooms);
  assert.equal(restored.name, '新建客厅');
  assert.equal(restored.kinds.wall, created.kinds.wall);
  assert.equal(restored.kinds.furniture, created.kinds.furniture);
  assert.equal(restored.kinds.door, created.kinds.door);
  assert.equal(restored.kinds.window, created.kinds.window);
  assert.deepEqual(errors, []);
  await context.close();
}

async function landscapeFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.locator("#btn-edit-toggle").click();
  await page.locator('#editor-floor-menu summary').click();
  const floorRail = await page.locator("#floor-rail").boundingBox();
  const switcher = await page.locator("#view-switcher").boundingBox();
  const toolbar = await page.locator("#edit-toolbar").boundingBox();
  assert.ok(floorRail && switcher && toolbar);
  assert.equal(overlaps(floorRail, switcher), false, "landscape floor rail must not cover view controls");
  assert.ok(toolbar.y >= 0 && toolbar.y + toolbar.height <= 390, "landscape toolbar must fit vertically");
  await page.locator('#editor-floor-menu summary').click();

  await activateTool(page, "device");
  await placeFromCatalog(page, '.device-catalog-item[data-device-type="light"]');
  const canvas = await page.locator("canvas").boundingBox();
  assert.ok(canvas);
  await page.waitForTimeout(120);
  const panel = await page.locator("#control-panel").boundingBox();
  const liveToolbar = await page.locator("#edit-toolbar").boundingBox();
  assert.ok(panel && liveToolbar);
  assert.equal(overlaps(panel, liveToolbar), false, "landscape property sheet must not cover the toolbar");
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 844 && panel.y >= 0, "landscape property sheet must remain visible");

  const sheetToggle = page.locator("#control-panel .panel-sheet-toggle");
  const expandedArea = panel.width * panel.height;
  await sheetToggle.click();
  await page.waitForTimeout(300);
  assert.equal(await sheetToggle.getAttribute("aria-expanded"), "false");
  const collapsed = await page.locator("#control-panel").boundingBox();
  assert.ok(collapsed && collapsed.width * collapsed.height < expandedArea, "landscape panel collapse must reduce its overlay footprint");
  assert.deepEqual(await page.locator("canvas").boundingBox(), canvas, "landscape panel collapse must preserve canvas dimensions");
  assert.ok(await page.locator('#edit-toolbar > [data-tool="select"]').isVisible(), 'Select remains fixed outside scrolling tools');
  await activateTool(page, 'wall');
  assert.ok(await page.locator('#edit-toolbar > [data-tool="select"]').isVisible());
  await context.close();
}

async function sqliteOnlyFlow(browser, baseUrl) {
  const bounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  const floor = (id, name) => ({
    id,
    name,
    walls: [],
    furniture: [],
    doors: [],
    windows: [],
    devices: [],
    zones: [{ id: `zone-${id}`, name, x: 0, z: 0, points: [] }],
    floorBounds: bounds,
  });
  const localLayout = {
    version: 5,
    revision: 7,
    updatedAt: "2026-09-03T10:00:01.000Z",
    activeFloorId: "local-floor",
    idSeq: 10,
    floors: [floor("local-floor", "本地 1F")],
  };
  const sqliteLayout = {
    version: 5,
    revision: 7,
    updatedAt: "2026-09-03T10:00:00.000Z",
    activeFloorId: "sqlite-floor",
    idSeq: 11,
    floors: [floor("sqlite-floor", "SQLite 1F")],
  };

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  seedSQLite(context, sqliteLayout);
  await context.addInitScript((layout) => {
    localStorage.setItem("3dhome-layout-v2", JSON.stringify(layout));
    window.layoutStorageAccesses = [];
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (key, ...args) {
        if (key.startsWith('3dhome-layout')) window.layoutStorageAccesses.push([method, key]);
        return original.call(this, key, ...args);
      };
    }
  }, localLayout);
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.locator('.floor-button.active[data-floor-id="sqlite-floor"]').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#modal-overlay').isVisible(), false, 'no browser/SQLite choice');
  assert.deepEqual(await page.evaluate(() => window.layoutStorageAccesses), [], 'browser layout ignored, even if newer');
  const saved = await context.request.get('/api/layout');
  assert.equal((await saved.json()).activeFloorId, 'sqlite-floor');
  await context.close();
}

async function mobileFlow(browser, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await waitForBoot(page);
  await page.locator("#btn-edit-toggle").click();
  await page.locator('#editor-floor-menu summary').click();
  const toolbar = await page.locator("#edit-toolbar").boundingBox();
  const floorRail = await page.locator("#floor-rail").boundingBox();
  assert.ok(toolbar && floorRail);
  assert.ok(toolbar.y + toolbar.height <= 844, "mobile toolbar must fit the viewport");
  assert.ok(floorRail.x >= 0 && floorRail.x + floorRail.width <= 390, "floor rail must fit horizontally");
  await page.locator('#editor-floor-menu summary').click();

  await activateTool(page, "device");
  await placeFromCatalog(page, '.device-catalog-item[data-device-type="light"]');
  const canvas = await page.locator("canvas").boundingBox();
  assert.ok(canvas);
  await page.waitForTimeout(120);
  const panel = await page.locator("#control-panel").boundingBox();
  const toolbarWithPanel = await page.locator("#edit-toolbar").boundingBox();
  const mobileMetrics = await page.evaluate(() => ({
    bodyClass: document.body.className,
    innerWidth: window.innerWidth,
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    scrollX: window.scrollX,
    panelStyle: (() => {
      const style = getComputedStyle(document.querySelector("#control-panel"));
      return { left: style.left, right: style.right, maxHeight: style.maxHeight, transform: style.transform };
    })(),
  }));
  assert.ok(panel && toolbarWithPanel);
  assert.ok(
    panel.x >= 0 && panel.x + panel.width <= 390,
    `mobile property panel must fit the viewport: ${JSON.stringify({ panel, mobileMetrics })}`
  );
  assert.ok(
    !overlaps(panel, toolbarWithPanel),
    `property panel must not cover the editor toolbar: ${JSON.stringify({ panel, toolbar: toolbarWithPanel })}`
  );

  const reduced = await page.locator("#control-panel").evaluate((el) => getComputedStyle(el).transitionDuration);
  const reducedSeconds = reduced.endsWith("ms") ? Number.parseFloat(reduced) / 1000 : Number.parseFloat(reduced);
  assert.ok(reducedSeconds <= 0.001, `reduced-motion transition is too long: ${reduced}`);
  await context.close();
}

// Playwright resolves "/" against the fresh SQLite server for each context.
const baseUrl = '/';
const engine = await chromium.launch({ headless: true,
  args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
const browser = { newContext: options => newSQLiteContext(engine, options) };
try {
  const gpuSession = await engine.newBrowserCDPSession();
  const { gpu } = await gpuSession.send('SystemInfo.getInfo');
  console.log(`Browser GPU: ${gpu.auxAttributes?.glRenderer || gpu.devices?.map(device => device.deviceString).join(', ') || 'unknown'}`);
  await gpuSession.detach();
  const experienceArg = process.argv.find((arg) => arg.startsWith("--experience-stage="));
  const flowArg = process.argv.find(arg => arg.startsWith('--flow='));
  if (flowArg) {
    const flows = { furniturecontrols: furnitureControlsFlow, gallery: furnitureGalleryCheck, furniture: furnitureWorkflowFlow, collapse: labelCollapseFlow, devicedisplay: deviceDisplayFlow, reference: referenceVisualFlow, rightdrag: rightDragFlow, desktop: desktopFlow, lighting: lightingFocusFlow, scene: sceneHaFlow, lifecycle: haLifecycleFlow, catalog: deviceCatalogFlow, editor: editorFlow, mobile: mobileFlow, landscape: landscapeFlow, persistence: sqliteOnlyFlow };
    flows.paneloverlay = panelOverlayFlow;
    flows.plan4f = plan4fFlow;
    flows.furnitureplacement = furniturePlacementFlow;
    flows.tabletui = tabletWorkspaceFlow;
    flows.previewui = previewUiFlow;
    flows.uivisual = uiAuditFlow;
    flows.reliability = reliabilityFlow;
    flows.touchorder = touchOrderFlow;
    flows.editorswitch = editorSwitchingFlow;
    flows.selectionui = selectionUIFlow;
    flows.collectionui = collectionUIFlow;
    flows.rotationui = rotationUIFlow;
    flows.resizehandles = resizeHandlesFlow;
    flows.floorheight = floorHeightFlow;
    flows.openingdimensions = openingDimensionsFlow;
    flows.floorscenes = floorSceneTagsFlow;
    flows.allsecurity = allSecurityFlow;
    flows.modelfocus = modelFocusFlow;
    flows.anchoredtransform = anchoredTransformFlow;
    flows.previewrotation = previewRotationFlow;
    flows.focusall = focusAllFlow;
    flows.loading = loadingScreenFlow;
    flows.hasettings = haSettingsPersistenceFlow;
    flows.hapending = haPendingInputFlow;
    flows.floorlivestate = floorLiveStateFlow;
    flows.touch = touchEditorFlow;
    flows.catalogstate = catalogStateGestureFlow;
    flows.floorgesture = floorGestureFlow;
    flows.alleditentry = allEditEntryFlow;
    flows.editorinput = editorInputFlow;
    flows.zoneselection = zoneSelectionFlow;
    flows.editornavigation = editorNavigationFlow;
    flows.editormenu = editorMenuFlow;
    flows.allpreview = allFloorPreviewFlow;
    flows.selectionscan = selectionScanFlow;
    flows.night = nightEnvironmentFlow;
    flows.unlimitedlights = unlimitedLightsFlow;
    flows.layers = deviceLayersFlow;
    flows.devicedrag = deviceDragFlow;
    flows.organizationhistory = organizationHistoryFlow;
    flows.organizationcancel = organizationCancelFlow;
    flows.organizationtransfer = organizationTransferFlow;
    flows.labelinteraction = async (browser, baseUrl) => {
      for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) await labelInteractionFlow(browser, baseUrl, viewport);
    };
    flows.stablelabels = stableLabelFlow;
    flows.dense = async (browser, baseUrl) => {
      for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) await denseLightingLayoutFlow(browser, baseUrl, viewport);
    };
    for (const name of flowArg.split('=')[1].split(',')) await flows[name](browser, baseUrl);
  } else if (experienceArg) {
    await runExperienceChecks(browser, baseUrl, Number(experienceArg.split("=")[1]));
  } else {
  await floorHeightFlow(browser, baseUrl);
  await reliabilityFlow(browser, baseUrl);
  await touchOrderFlow(browser, baseUrl);
  await editorSwitchingFlow(browser, baseUrl);
  await selectionUIFlow(browser, baseUrl);
  await collectionUIFlow(browser, baseUrl);
  await rotationUIFlow(browser, baseUrl);
  await resizeHandlesFlow(browser, baseUrl);
  await tabletWorkspaceFlow(browser, baseUrl);
  await touchEditorFlow(browser, baseUrl);
  await floorGestureFlow(browser, baseUrl);
  await loadingScreenFlow(browser, baseUrl);
  await haSettingsPersistenceFlow(browser, baseUrl);
  await haPendingInputFlow(browser, baseUrl);
  await floorLiveStateFlow(browser, baseUrl);
  await openingDimensionsFlow(browser, baseUrl);
  await floorSceneTagsFlow(browser, baseUrl);
  await allSecurityFlow(browser, baseUrl);
  await modelFocusFlow(browser, baseUrl);
  await anchoredTransformFlow(browser, baseUrl);
  await previewRotationFlow(browser, baseUrl);
  await focusAllFlow(browser, baseUrl);
  await labelInteractionFlow(browser, baseUrl, { width: 1280, height: 720 });
  await stableLabelFlow(browser, baseUrl);
  await allFloorPreviewFlow(browser, baseUrl);
  await labelInteractionFlow(browser, baseUrl, { width: 390, height: 844 });
  await labelInteractionFlow(browser, baseUrl, { width: 844, height: 390 });
  if (!process.argv.includes("--label-interactions-only")) {
    await editorNavigationFlow(browser, baseUrl);
    await editorMenuFlow(browser, baseUrl);
    await deviceLayersFlow(browser, baseUrl);
    await deviceDragFlow(browser, baseUrl);
    await organizationHistoryFlow(browser, baseUrl);
    await organizationCancelFlow(browser, baseUrl);
    await organizationTransferFlow(browser, baseUrl);
    await runExperienceChecks(browser, baseUrl, 5);
    await panelOverlayFlow(browser, baseUrl);
    await desktopFlow(browser, baseUrl);
    await lightingFocusFlow(browser, baseUrl);
    await denseLightingLayoutFlow(browser, baseUrl, { width: 1280, height: 720 });
    await denseLightingLayoutFlow(browser, baseUrl, { width: 390, height: 844 });
    await denseLightingLayoutFlow(browser, baseUrl, { width: 844, height: 390 });
    await sceneHaFlow(browser, baseUrl);
    await haLifecycleFlow(browser, baseUrl);
    await deviceCatalogFlow(browser, baseUrl);
    await editorFlow(browser, baseUrl);
    await editorInputFlow(browser, baseUrl);
    await zoneSelectionFlow(browser, baseUrl);
    await rightDragFlow(browser, baseUrl);
    await referenceVisualFlow(browser, baseUrl);
    await deviceDisplayFlow(browser, baseUrl);
    await labelCollapseFlow(browser, baseUrl);
    await furnitureWorkflowFlow(browser, baseUrl);
    await furniturePlacementFlow(browser, baseUrl);
    await furnitureControlsFlow(browser, baseUrl);
    await selectionScanFlow(browser, baseUrl);
    await nightEnvironmentFlow(browser, baseUrl);
    await unlimitedLightsFlow(browser, baseUrl);
    await mobileFlow(browser, baseUrl);
    await landscapeFlow(browser, baseUrl);
    await sqliteOnlyFlow(browser, baseUrl);
    console.log("Browser E2E: desktop, editor, mobile, and landscape flows passed");
  }
  }
} finally {
  await engine.close();
}
