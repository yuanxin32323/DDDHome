import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";

async function checkEditorLabel(page, screenshot) {
  await page.locator("#mode-tabs #btn-edit-toggle").click();
  await page.locator("#editor-layers-toggle").click();
  const lock = page.locator('#editor-layer-menu [data-layer="labels"][data-setting="locked"]');
  assert.ok(await lock.isChecked(), "text labels are locked on entry");
  await lock.uncheck();
  await page.locator("#editor-layers-toggle").click();

  const catalog = page.locator("#editor-library #device-catalog-panel");
  const inspector = page.locator("#panel-dock #control-panel");
  const floor = page.locator("#editor-floor-properties");
  const marker = page.locator('#labels .device-label[data-id="motion-0"]');
  await page.evaluate(async () => {
    const { state } = await import("/js/state.js");
    const { refreshDeviceViews } = await import("/js/device-state.js");
    state.devices = [{ id: "motion-0", type: "light", layerId: "lighting", collectionId: null,
      name: "Test light", room: "Motion", x: 0, z: 0, y: 1.2, on: true, brightness: 60, kelvin: 4000 }];
    state.deviceCollections = [];
    state.expandedCollectionId = null;
    refreshDeviceViews({ rebuildLabels: true, save: false });
  });

  // The left library and right inspector now coexist. Selection must replace
  // the floor properties without covering the library or opening a preview card.
  for (const input of ["mouse", "keyboard"]) {
    await page.locator('#editor-workspaces [data-workspace="lighting"]').click();
    await catalog.waitFor({ state: "visible" });
    assert.ok(await floor.isVisible());
    assert.equal(await inspector.isVisible(), false);
    if (input === "mouse") await marker.click();
    else await marker.press("Enter");
    await inspector.locator("#device-name").waitFor({ state: "visible" });
    assert.equal(await inspector.locator("#device-name").inputValue(), "Test light");
    assert.equal(await floor.isVisible(), false);
    assert.equal(await page.locator("#device-card-dialog").isVisible(), false);
    const left = await catalog.boundingBox(), right = await inspector.boundingBox();
    assert.ok(left && right && left.x + left.width <= right.x, "catalog and selected properties remain separately accessible");
    if (input === "mouse") await page.screenshot({ path: screenshot });
    await page.keyboard.press("Escape");
    await floor.waitFor({ state: "visible" });
    assert.equal(await inspector.isVisible(), false);
    assert.equal(await catalog.isVisible(), false);
  }
  await page.locator("#editor-topbar #btn-edit-toggle").click();
}

export async function labelInteractionFlow(browser, baseUrl, viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: "no-preference" });
  const page = await context.newPage();
  const screenshotDir = process.env.UI_REGRESSION_SCREENSHOTS || path.join(tmpdir(), `3dhome-label-regression-${process.pid}`);
  await mkdir(screenshotDir, { recursive: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const editor = Math.min(viewport.width, viewport.height) >= 600;
    if (editor) await checkEditorLabel(page, path.join(screenshotDir, `device-panel-${viewport.width}x${viewport.height}.png`));

    await page.evaluate(async () => {
      const { state } = await import("/js/state.js");
      const { refreshDeviceViews } = await import("/js/device-state.js");
      state.devices = Array.from({ length: 8 }, (_, i) => ({
        id: `motion-${i}`, type: "light", layerId: "lighting", collectionId: "motion-group", name: `Test light ${i + 1}`, room: "Motion",
        x: 2 + (i % 4) * 0.2, z: 1 + Math.floor(i / 4) * 0.2,
        y: 1.2, on: true, brightness: 60, kelvin: 4000,
      }));
      state.deviceCollections = [{ id: "motion-group", layerId: "lighting", name: "Motion", x: 2.3, z: 1.1, y: 1.2 }];
      state.expandedCollectionId = null;
      refreshDeviceViews({ rebuildLabels: true, save: false });
    });
    const cluster = page.locator('.device-label[data-kind="collection"][data-id="motion-group"]');
    const collectionPanel = page.locator('#device-card-dialog[open] #collection-control-panel');
    const activateCluster = async () => {
      // Opening the card moves focus to its close button.
      await cluster.focus();
      await page.keyboard.press("Enter");
    };
    const closeCollectionCard = async () => {
      await collectionPanel.waitFor({ state: "visible", timeout: 5000 });
      assert.equal(await collectionPanel.getAttribute("data-card-id"), "motion-group");
      // Keyboard dismissal doesn't wait for the card's slide-in animation.
      await collectionPanel.locator("#collection-card-close").press("Enter");
      await page.locator("#device-card-dialog[open]").waitFor({ state: "detached" });
      assert.equal(await cluster.getAttribute("aria-expanded"), "true", "dismissing the card keeps the collection expanded");
      // A full-width card hides all labels until the next projection pass.
      if (viewport.width <= 520) await page.waitForFunction(() => [...document.querySelectorAll(".expanded-light")]
        .some(el => getComputedStyle(el).visibility !== "hidden"));
    };
    if (viewport.height < 480) await activateCluster();
    else await cluster.click();
    if (viewport.width <= 520) await closeCollectionCard();
    const captureTransition = async () => page.evaluate(async () => {
      const frames = [];
      for (let i = 0; i < 36; i += 1) {
        frames.push([...document.querySelectorAll('.expanded-light')]
          .filter(el => getComputedStyle(el).visibility !== 'hidden')
          .map(el => {
            const box = el.getBoundingClientRect();
            const wrap = document.getElementById('canvas-wrap').getBoundingClientRect();
            return { id: el.dataset.id, x: box.x + box.width / 2 - wrap.x, y: box.y + box.height / 2 - wrap.y,
              opacity: Number(getComputedStyle(el).opacity), closing: el.dataset.closing === 'true',
              inert: el.disabled && el.tabIndex === -1 && getComputedStyle(el).pointerEvents === 'none' };
          }));
        await new Promise(requestAnimationFrame);
      }
      return frames;
    });
    const opening = await captureTransition();
    assert.ok(opening.some(frame => frame.some(point => point.opacity > 0 && point.opacity < 0.99)),
      'opening members must fade through visible intermediate opacity');
    assert.ok(opening[0].some(point => {
      const end = opening.at(-1).find(item => item.id === point.id);
      return end && Math.hypot(point.x - end.x, point.y - end.y) > 5;
    }), 'opening members must travel outward from the collection anchor');

    await activateCluster();
    const closing = await captureTransition();
    const departing = closing.flat().filter(point => point.closing);
    assert.ok(departing.length > 0, 'closing members remain mounted during their transition');
    assert.ok(departing.every(point => point.inert), 'departing members cannot intercept pointer or keyboard input');
    assert.ok(departing.some(point => point.opacity > 0 && point.opacity < 0.99), 'closing members visibly fade');
    assert.ok(departing.some(point => departing.some(other => other.id === point.id
      && Math.hypot(other.x - point.x, other.y - point.y) > 5)), 'closing members retract through intermediate positions');
    assert.equal(closing.at(-1).length, 0, 'closing removes all members after the transition');
    await activateCluster();
    await page.waitForTimeout(350);
    if (viewport.width <= 520) await closeCollectionCard();
    await activateCluster();
    await page.waitForTimeout(50);
    await activateCluster();
    await page.waitForTimeout(700);
    if (viewport.width <= 520) await closeCollectionCard();
    assert.equal(await cluster.getAttribute('aria-expanded'), 'true', 'rapid reopen wins over an unfinished closing transition');
    assert.equal(await page.locator('.device-label[data-closing="true"]').count(), 0);
    assert.equal(await page.locator('.expanded-light').count(), 8, 'rapid reopen retains exactly one node per member');

    // Step the camera far enough to force avoidance, then inspect every animation frame.
    const frames = await page.evaluate(async () => {
      const THREE = await import("three");
      const { camera, orbit, requestRender } = await import("/js/scene.js");
      const read = () => [...document.querySelectorAll(".expanded-light")].filter((el) => getComputedStyle(el).visibility !== "hidden").map((el) => {
        const leader = document.querySelector(`.device-label-leader[data-id="${el.dataset.id}"]`);
        const box = el.getBoundingClientRect();
        const wrap = document.getElementById('canvas-wrap').getBoundingClientRect();
        return { id: el.dataset.id, x: box.x + box.width / 2 - wrap.x, y: box.y + box.height / 2 - wrap.y,
          leaderX: parseFloat(leader.style.left), leaderY: parseFloat(leader.style.top) };
      });
      const out = [read()];
      const offset = camera.position.clone().sub(orbit.target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.8);
      camera.position.copy(orbit.target).add(offset);
      orbit.update();
      requestRender();
      for (let i = 0; i < 90; i += 1) {
        await new Promise(requestAnimationFrame);
        out.push(read());
      }
      return out;
    });
    let interpolated = 0;
    const first = frames[0];
    const last = frames.at(-1);
    if (first.some((point) => !Number.isFinite(point.x))) {
      console.log(await page.locator("#canvas-wrap, #panel-dock, #view-switcher, #floor-rail button").evaluateAll((els) => els.map((el) => ({ id: el.id, rect: el.getBoundingClientRect().toJSON(), display: getComputedStyle(el).display }))));
    }
    assert.ok(first.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
      `all initial labels need available slots: ${JSON.stringify(first)}`);
    assert.ok(first.length > 0, "an expanded collection must expose visible members");
    for (const point of first) {
      const final = last.find(item => item.id === point.id);
      if (!final) continue;
      const distance = Math.hypot(final.x - point.x, final.y - point.y);
      if (distance > 5) {
        const intermediate = frames.slice(1, -1).map(frame => frame.find(item => item.id === point.id)).filter(item => item
          && Math.hypot(item.x - point.x, item.y - point.y) > 1
          && Math.hypot(item.x - final.x, item.y - final.y) > 1);
        if (intermediate.length >= 4) interpolated += 1;
      }
    }
    // Camera motion now follows immediately. Only a necessary layout change
    // after the camera settles should interpolate; opening/closing is checked above.
    assert.ok(last.length > 0, 'rotation retains accessible expanded members');
    for (const frame of frames) {
      for (const point of frame) {
        assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
        assert.ok(Math.abs(point.x - point.leaderX) < 0.01 && Math.abs(point.y - point.leaderY) < 0.01,
          "leader must track the animated label, not its destination");
      }
    }
    const boxes = await page.locator(".expanded-light").evaluateAll((els) => els.filter(el => getComputedStyle(el).visibility !== "hidden").map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    }));
    const chromeBoxes = await page.locator("#panel-dock, #view-switcher, #floor-rail button").evaluateAll((els) => els
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
      }));
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i];
      assert.ok(a.x >= 0 && a.y >= 0 && a.right <= viewport.width && a.bottom <= viewport.height);
      for (const b of chromeBoxes) {
        assert.equal(a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y, false,
          "settled labels must avoid fixed controls");
      }
      for (const b of boxes.slice(i + 1)) {
        assert.equal(a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y, false, "settled labels must not overlap");
      }
    }
    const screenshotPath = path.join(screenshotDir, `labels-${viewport.width}x${viewport.height}.png`);
    await page.screenshot({ path: screenshotPath });
    console.log(`Label screenshot: ${screenshotPath}`);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reducedFrames = await page.evaluate(async () => {
      const THREE = await import("three");
      const { camera, orbit } = await import("/js/scene.js");
      const { projectLabels } = await import("/js/overlays.js");
      const offset = camera.position.clone().sub(orbit.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      camera.position.copy(orbit.target).add(offset);
      orbit.update();
      camera.updateMatrixWorld();
      projectLabels();
      const read = () => [...document.querySelectorAll(".expanded-light")].map((el) => {
        const box = el.getBoundingClientRect();
        const wrap = document.getElementById('canvas-wrap').getBoundingClientRect();
        return [box.x + box.width / 2 - wrap.x, box.y + box.height / 2 - wrap.y];
      });
      const first = read();
      await new Promise(requestAnimationFrame);
      projectLabels();
      return [first, read()];
    });
    assert.deepEqual(reducedFrames[0], reducedFrames[1], "reduced motion must settle immediately");
    await activateCluster();
    assert.equal(await page.locator(".device-label-leader").count(), 0);
    // The eight motion fixtures all fit on a desktop. Force overflow only
    // after their animation checks so the deck fallback is always exercised.
    const wideDeck = viewport.width >= 1024 && viewport.height >= 620;
    if (wideDeck) {
      await page.evaluate(async () => {
        const { state } = await import("/js/state.js");
        const { refreshDeviceViews } = await import("/js/device-state.js");
        for (let i = state.devices.length; i < 150; i++) {
          state.devices.push({ ...state.devices[0], id: `motion-${i}`, name: `Test light ${i + 1}`, on: false });
        }
        refreshDeviceViews({ rebuildLabels: true, save: false });
      });
      await page.locator('#room-deck .room-tile[data-device="motion-149"]').waitFor();
    }
    await activateCluster();
    // The card replaces the room deck on wide screens and hides labels on narrow ones.
    await closeCollectionCard();
    const hiddenIds = await page.locator(".expanded-light").evaluateAll(els => els
      .filter(el => getComputedStyle(el).visibility === "hidden").map(el => el.dataset.id));
    assert.equal(await page.locator("#device-label-overflow:visible, #device-list-panel:visible").count(), 0,
      "crowded preview labels must not reopen the device list");
    if (wideDeck) {
      assert.ok(hiddenIds.length > 0 && hiddenIds.length < 150, "a dense collection has both visible and hidden labels");
      const listedIds = await page.locator("#room-deck .room-tile").evaluateAll(els => els.map(el => el.dataset.device));
      assert.ok(hiddenIds.every(id => listedIds.includes(id)), "hidden members remain available in the room deck");
      const tile = page.locator(`#room-deck .room-tile[data-device="${hiddenIds[0]}"]`);
      await tile.waitFor({ state: "visible" });
      const power = await tile.getAttribute('aria-pressed');
      await tile.press('Shift+Enter');
      await page.locator("#device-card-dialog").waitFor({ state: "visible" });
      const selected = await page.evaluate(async () => (await import("/js/state.js")).state.selectedDeviceId);
      assert.equal(selected, hiddenIds[0], "room deck details must open the correct device");
      assert.equal(String(await page.isChecked('#toggle-power')), power, "opening a hidden member must not toggle its power");
    }
    assert.deepEqual(errors, []);
    console.log(`Label interactions ${viewport.width}x${viewport.height}: ${editor ? "editor properties and preview" : "preview only"}, ${interpolated} animated labels, leaders, settling, reduced motion passed`);
  } finally {
    await context.close();
  }
}
