/** Real room-deck interactions on synthetic floors; no browser profile or HA. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const output = process.env.UI_REGRESSION_SCREENSHOTS || path.resolve('docs/verification/room-deck-2026-12-18');
const handle = '#room-deck-handle';

async function checkTileActions(page, touch, click, shot) {
  const selector = '.room-tile[data-device="lr-main"]';
  const tile = page.locator(selector);
  const dialog = page.locator('#device-card-dialog');
  const cutCorner = () => tile.evaluate(el => getComputedStyle(el).clipPath);
  const shape = await cutCorner();
  assert.notEqual(shape, 'none', 'original deck tiles retain their corner cut');
  assert.equal(await page.locator('#room-deck .room-details').count(), 0);
  assert.match(await tile.getAttribute('title'), /长按/);
  assert.equal(await tile.getAttribute('aria-keyshortcuts'), 'Shift+Enter');
  await click(selector);
  await page.locator(selector + '[aria-pressed=true]').waitFor();
  const { x, y, width, height } = await tile.boundingBox();
  const point = { x: x + width / 2, y: y + height / 2 };
  const session = await page.context().newCDPSession(page);
  const finger = (type, points = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const pen = type => session.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', pointerType: 'pen', clickCount: 1 });
  const checkCard = async (release, escape = false) => {
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#control-panel').getAttribute('data-card-id'), 'lr-main');
    await release?.();
    assert.ok(await dialog.isVisible(), 'release leaves the card open');
    assert.ok(await page.isChecked('#toggle-power'), 'hold does not switch the light');
    assert.ok(await tile.isHidden(), 'the detail temporarily replaces the deck');
    assert.ok(await page.locator(handle).isHidden(), 'the header is replaced too');
    assert.ok(await dialog.evaluate(el => {
      const surface = el.querySelector('#panel-dock');
      const box = surface.getBoundingClientRect();
      const tabs = document.getElementById('mode-tabs').getBoundingClientRect();
      return !document.querySelector('dialog:modal') && box.left >= 0 && box.left < 40 &&
        box.right <= innerWidth && box.bottom <= tabs.top &&
        [el, surface, el.querySelector('#control-panel')].every(node => {
          const css = getComputedStyle(node);
          return css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none' &&
            css.boxShadow === 'none' && css.clipPath === 'none';
        });
    }), 'transparent left rail, no cut corners, backdrop or overlap with the tabs');
    if (escape) {
      await shot('device-card');
      await page.keyboard.press('Escape');
    } else await click('#panel-close');
    await dialog.waitFor({ state: 'hidden' });
    await tile.waitFor({ state: 'visible' });
    assert.equal(await cutCorner(), shape);
    assert.equal(await tile.getAttribute('aria-pressed'), 'true');
  };
  if (touch) {
    await finger('touchStart', [point]);
    await checkCard(() => finger('touchEnd'));
    await finger('touchStart', [point]);
    await finger('touchCancel');
  } else {
    await pen('mousePressed');
    await checkCard(() => pen('mouseReleased'));
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await checkCard(() => page.mouse.up());
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    // Move beyond tap tolerance without leaving the button: even a real
    // compatibility click on release must not send a power command.
    await page.mouse.move(point.x + 16, point.y);
  }
  await page.waitForTimeout(560);
  if (!touch) await page.mouse.up();
  assert.ok(await dialog.isHidden(), 'canceled press cannot show a card');
  assert.equal(await tile.getAttribute('aria-pressed'), 'true');

  // Force an overflowing list even on a tall desktop. The wheel can scroll
  // beneath a stationary pointer while both press and release hit one tile.
  const deck = page.locator('#room-deck');
  // Keep the lamp inside the clipped deck and verify the gesture moves it farther.
  const beforeScroll = await tile.evaluate(el => {
    const list = el.closest('#room-deck');
    list.style.maxHeight = '200px';
    list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - 18;
    return list.scrollTop;
  });
  const box = await tile.boundingBox();
  point.x = box.x + box.width / 2;
  point.y = box.y + box.height / 2;
  if (touch) {
    await finger('touchStart', [point]);
    for (let dy = 10; dy <= 60; dy += 10) await finger('touchMove', [{ x: point.x, y: point.y - dy }]);
    await finger('touchEnd');
  } else {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.wheel(0, 14);
  }
  await page.waitForFunction(top => document.getElementById('room-deck').scrollTop > top, beforeScroll);
  await page.waitForTimeout(560);
  if (!touch) await page.mouse.up();
  assert.ok(await dialog.isHidden(), 'scroll cancels the hold');
  await deck.evaluate(el => { el.style.maxHeight = ''; el.scrollTop = 0; });
  assert.equal(await tile.getAttribute('aria-pressed'), 'true', 'scroll does not toggle the light');
  await tile.press('Shift+Enter');
  await checkCard(null, true);
  await page.waitForFunction(selector => document.activeElement === document.querySelector(selector), selector);
  await tile.press('Enter');
  await page.locator(selector + '[aria-pressed=false]').waitFor();
  await tile.press('Space');
  await page.locator(selector + '[aria-pressed=true]').waitFor();
  await session.detach();
}

async function checkMotion(page, width) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { open, closing, opening, reversal } = await page.evaluate(async handle => {
    const { camera, orbit, renderer } = await import('/js/scene.js');
    const deck = document.getElementById('room-deck');
    const read = () => ({
      alpha: deck.hidden ? 0 : Number(getComputedStyle(deck).opacity),
      left: deck.getBoundingClientRect().left,
      x: (orbit.target.clone().project(camera).x + 1) * innerWidth / 2,
      scale: camera.projectionMatrix.elements[5],
      draw: renderer.info.render.frame,
    });
    const track = async done => {
      document.querySelector(handle).click();
      const frames = [];
      for (let i = 0; i < 240; i++) {
        await new Promise(requestAnimationFrame);
        const frame = read();
        frames.push(frame);
        if (done(frame)) return frames;
      }
      throw new Error('Room deck transition did not finish');
    };
    const visible = frame => frame.alpha === 1 && !deck.inert;
    const open = read();
    const closing = await track(() => deck.hidden);
    const opening = await track(visible);
    const partial = await track(frame => frame.alpha < .7);
    const reversal = [partial.at(-1), ...await track(visible)];
    return { open, closing, opening, reversal };
  }, handle);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  const closed = closing.at(-1);
  assert.ok(open.x > closed.x + 100, 'model fills the space left by the deck');
  if (width === 1024) assert.ok(closed.scale > open.scale, 'tablet view also zooms in');
  for (const frames of [closing, opening]) {
    const mid = frames.filter(f => f.alpha > .05 && f.alpha < .95);
    assert.ok(new Set(mid.map(f => f.draw)).size >= 2, 'multiple intermediate WebGL frames');
    for (const f of mid) {
      assert.ok(f.left < open.left, 'deck slides left as it fades');
      const progress = (f.x - closed.x) / (open.x - closed.x);
      assert.ok(Math.abs(progress - f.alpha) < .02, 'model and deck move together');
      if (width === 1024) assert.ok(f.scale > open.scale && f.scale < closed.scale, 'intermediate zoom');
    }
  }
  assert.ok(reversal.every(f => f.alpha > 0 && f.x > closed.x), 'reversal never jumps to closed');
  assert.ok(reversal.some(f => f.alpha > reversal[0].alpha && f.alpha < 1), 'reversal eases back to open');
  for (const end of [opening.at(-1), reversal.at(-1)]) {
    assert.ok(Math.abs(end.x - open.x) < .5 && Math.abs(end.scale - open.scale) < .001, 'original framing restored');
    assert.equal(end.left, open.left);
  }
}

// Click the projected model itself, not a label or a direct call to openPanel.
async function checkRenderedModels(page, touch, click) {
  await page.evaluate(async () => {
    const { applyLayout } = await import('/js/floors.js');
    const { fitCameraToLayout } = await import('/js/view.js');
    applyLayout({ version: 5, activeFloorId: 'test', floors: [{
      id: 'test', name: '1F', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      devices: [{ id: 'lamp', type: 'light', modelId: 'ceiling-light', name: '吸顶灯', layerId: 'lighting',
        x: -2, y: 2.4, z: 1, on: false, brightness: 50, kelvin: 4000 }],
      furniture: [
        { id: 'fan', type: 'fan', x: 2, y: 0, z: 2 },
        { id: 'ac', type: 'wallAc', x: 1, y: 0, z: -2 },
        { id: 'curtain', type: 'curtain', x: -2, y: 0, z: -2, openness: 0 },
      ],
    }] });
    fitCameraToLayout();
  });
  await click('#scene-tags-toggle[aria-pressed=true]');
  await page.waitForSelector('.stage.without-markers');
  const tap = (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  for (const id of ['lamp', 'fan', 'ac', 'curtain', 'lamp']) {
    const { x, y, hit } = await page.evaluate(async id => {
      const { Box3, Vector3 } = await import('three');
      const { camera, entities, canvas } = await import('/js/scene.js');
      const model = entities.get(id);
      // The whole fan's box is centered in empty space in front of its stem.
      const rotor = model.getObjectByName('fanBlades');
      const p = rotor ? rotor.getWorldPosition(new Vector3()) : new Box3().setFromObject(model).getCenter(new Vector3());
      p.project(camera);
      const box = canvas.getBoundingClientRect();
      const x = Math.round(box.left + (1 + p.x) * box.width / 2);
      const y = Math.round(box.top + (1 - p.y) * box.height / 2);
      return { x, y, hit: document.elementFromPoint(x, y)?.id };
    }, id);
    assert.equal(hit, 'scene');
    await tap(x, y);
    const panel = id === 'lamp' ? '#control-panel' : '#furniture-control-panel';
    await page.locator(`#device-card-dialog[open] ${panel}[data-card-id="${id}"]`).waitFor();
    if (id === 'lamp') assert.ok(!await page.isChecked('#toggle-power'), 'picking a light never toggles it');
  }
  await tap(2, 2);
  await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
}

async function exercise(t, browser, width, height, touch) {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  store.savePreferences({ guided: true });
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  page.on('response', response => {
    if (response.status() >= 400) console.warn(response.status(), new URL(response.url()).pathname);
  });
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
  const ready = async () => {
    await page.waitForFunction(() => document.getElementById('boot-loader').hidden || !document.getElementById('boot-retry').hidden,
      null, { timeout: 20000 });
    assert.ok(await page.locator('#boot-loader').isHidden(), 'app finished loading');
  };
  const shot = async name => {
    await page.mouse.move(2, 2);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(output, width + '-' + name + '.png') });
  };
  const check = async open => {
    const button = page.locator(handle);
    await button.waitFor({ state: 'visible' });
    await page.locator('#room-deck').waitFor({ state: open ? 'visible' : 'hidden' });
    assert.equal(await button.innerText(), open ? '收起设备栏' : '展开设备栏');
    assert.equal(await button.getAttribute('aria-expanded'), String(open));
    assert.equal(await button.getAttribute('aria-controls'), 'room-deck');
    const rect = await button.boundingBox();
    assert.ok(rect.x + rect.width < width / 2 && rect.height >= 44);
    assert.ok(await button.evaluate(b => {
      const box = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }));
    return rect;
  };
  const pose = () => page.evaluate(async () => {
    const { orbit, camera } = await import('/js/scene.js');
    // Ignore floating-point roundoff when the camera matrices are recomputed.
    return [orbit.panX, orbit.panY, ...orbit.target.toArray(), ...camera.position.toArray()]
      .map(value => Number(value.toFixed(10)));
  });
  try {
    await page.goto(base);
    await ready();
    page.setDefaultTimeout(5000);
    assert.equal(await page.locator('#room-deck-toggle').count(), 0, 'only the left handle controls the deck');
    if (width < 1024) {
      const dialog = page.locator('#room-deck-dialog');
      const deck = page.locator('#room-deck');
      const close = page.locator('#room-deck-close');
      const button = page.locator(handle);
      const closed = page.locator(handle + '[aria-expanded=false]');
      await closed.waitFor();
      assert.ok(await deck.isHidden());
      assert.equal(await button.innerText(), '展开设备栏');
      assert.equal(await button.getAttribute('aria-haspopup'), 'dialog');
      assert.equal(await button.getAttribute('aria-controls'), 'room-deck-dialog');
      await shot('preview');
      const initial = await pose();
      await click(handle);
      await dialog.locator('#room-deck .room-tile').first().waitFor();
      assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width, height });
      assert.ok(await dialog.evaluate(el => el.matches(':modal') && el.contains(document.activeElement)));
      assert.match(await dialog.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter), /blur\(/);
      assert.equal(await button.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await pose(), initial);
      await shot('expanded');
      await checkTileActions(page, touch, click, shot);
      await deck.locator('[data-room] h2').first().tap();
      await page.locator('#room-power[open] footer button').first().waitFor();
      assert.deepEqual(await page.locator('#room-power footer button').allTextContents(), ['全开', '全关']);
      await page.keyboard.press('Escape');
      await page.locator('#room-power').waitFor({ state: 'hidden' });
      assert.ok(await dialog.isVisible(), 'room controls return to the open deck');
      await page.keyboard.press('Escape');
      await closed.waitFor();
      assert.ok(await button.evaluate(el => el === document.activeElement));
      assert.deepEqual(await pose(), initial);

      await page.setViewportSize({ width: height, height: width });
      await button.press('Enter');
      await dialog.locator('#room-deck').waitFor();
      const before = await close.boundingBox();
      const last = deck.locator('.room-tile').last();
      await last.scrollIntoViewIfNeeded();
      assert.ok(await deck.evaluate(el => el.scrollTop > 0));
      assert.deepEqual(await close.boundingBox(), before, 'close stays reachable at the bottom');
      await shot('landscape-scrolled');
      const offset = await deck.evaluate(el => el.scrollTop);
      await last.press('Shift+Enter');
      const card = page.locator('#device-card-dialog');
      await card.waitFor();
      await shot('device-card-landscape');
      const back = card.locator('#panel-close');
      const location = await back.boundingBox();
      assert.ok(await card.locator('#control-panel .panel-body').evaluate(body => {
        body.scrollTop = body.scrollHeight;
        return body.clientHeight > 100 && body.scrollTop > 0 && body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
      }), 'controls remain scrollable on a short screen');
      assert.deepEqual(await back.boundingBox(), location, 'the return button stays visible when scrolling the card');
      await page.keyboard.press('Escape');
      await page.waitForFunction(offset => {
        const list = document.getElementById('room-deck');
        return list.scrollTop === offset && list.contains(document.activeElement);
      }, offset);
      await close.tap();
      await closed.waitFor();
      await page.setViewportSize({ width: 1024, height: 1366 });
      await click(handle);
      await dialog.waitFor();
      await page.setViewportSize({ width: 1366, height: 1024 });
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('.stage > #room-deck').waitFor();
      await click(handle);
      await deck.waitFor({ state: 'hidden' });
      await page.setViewportSize({ width: 1024, height: 1366 });
      await page.locator(handle + '[aria-haspopup=dialog]').tap();
      await dialog.waitFor();
      await page.setViewportSize({ width: 1366, height: 1024 });
      await dialog.waitFor({ state: 'hidden' });
      await closed.waitFor();
      assert.ok(await deck.isHidden(), 'the overlay does not overwrite a collapsed sidebar preference');
      await page.setViewportSize({ width, height });
      await click('#mode-tabs [data-mode="env"]');
      await click('#labels .device-label[data-id="temp-lr"]');
      await page.locator('#device-card-dialog').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.selectedDeviceId), 'temp-lr');
      await click('#panel-close');
      assert.deepEqual(errors, []);
      return;
    }
    const original = await check(true);
    await shot('open');
    const canvas = await page.evaluate(() => {
      for (let y = innerHeight - 140; y > 200; y -= 50) for (let x = innerWidth - 160; x > 440; x -= 60) {
        if (document.elementFromPoint(x, y)?.id === 'scene') return [x, y];
      }
    });
    await page.mouse.move(...canvas);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(canvas[0] + 35, canvas[1] + 12, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    const moved = await pose();
    assert.ok(Math.abs(moved[0]) > .01, 'real pan changes the independent projection offset');
    await checkMotion(page, width);
    assert.deepEqual(await pose(), moved, 'animating the deck preserves the panned view');
    await click(handle);
    assert.deepEqual(await check(false), original, 'left handle keeps its target');
    assert.deepEqual(await pose(), moved);
    await click(handle);
    await check(true);
    assert.deepEqual(await pose(), moved);
    await page.locator(handle).press('Enter');
    await check(false);
    await page.reload();
    await ready();
    await check(false);
    await shot('closed');
    await click(handle);
    await check(true);
    await checkTileActions(page, touch, click, shot);
    await click('#mode-tabs [data-mode="devices"]');
    await page.locator('.room-tile[data-device^="model:"]').first().waitFor();
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { currentDeviceRecords } = await import('/js/device-runtime.js');
      const { x, z } = currentDeviceRecords().find(d => d.kind === 'furniture' && d.type === 'cover');
      state.zones = [{ id: 'bay', name: '飘窗区', points: [
        { x: x - .2, z: z - .2 }, { x: x + .2, z: z - .2 },
        { x: x + .2, z: z + .2 }, { x: x - .2, z: z + .2 },
      ] }];
      document.dispatchEvent(new Event('deviceviewschange'));
    });
    await click('[data-room="飘窗区"] .room-tile[data-device^="model:"]');
    await page.locator('#furniture-control-panel').waitFor({ state: 'visible' });
    await click('#furniture-control-close');
    await click('#mode-tabs [data-mode="lighting"]');
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const rooms = ['客厅', '卧室', '厨房', '书房', '门厅', ''];
      state.devices = rooms.map((room, i) => ({
        id: 'light-' + i, type: 'light', layerId: 'lighting', name: room + '灯', room,
        x: i - 2.5, y: 1, z: 0, brightness: 0, on: false, entityId: null,
      }));
      state.deviceCollections = [];
      state.zones = rooms.slice(0, -1).map((name, i) => ({
        id: 'zone-' + i, name, points: [
          { x: i-3, z: -1 }, { x: i-2, z: -1 }, { x: i-2, z: 1 }, { x: i-3, z: 1 },
        ],
      }));
      (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
    });
    await page.locator('.room-tile[data-device="light-0"]').waitFor();
    const areas = await page.locator('#room-deck h2 span').allTextContents();
    assert.deepEqual(areas.sort(), ['客厅', '卧室', '厨房', '书房', '门厅', '未分区'].sort());
    assert.equal(await page.locator('#room-deck .room-tile').count(), 6);
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      state.devices[5].zoneId = state.zones[2].id;
      state.devices[5].roomAuto = false;
      document.dispatchEvent(new Event('deviceviewschange'));
    });
    await page.locator('#room-deck [data-room="厨房"] [data-device="light-5"].room-tile').waitFor();
    assert.equal(await page.locator('#room-deck section').count(), 5);
    await click('#mode-tabs #btn-edit-toggle');
    await page.locator(handle).waitFor({ state: 'hidden' });
    await click('#editor-bottom-actions #btn-settings');
    await page.locator('#editor-settings-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.isVisible('#room-deck'), false);
    await click('#settings-close');
    await click('#editor-topbar #btn-edit-toggle');
    await check(true);
    await click('#btn-view-plan');
    await page.locator(handle).waitFor({ state: 'hidden' });
    await click('#btn-view-3d');
    await check(true);
    await checkRenderedModels(page, touch, click);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

test('area headings, room deck handle, preferences, camera and device actions', async t => {
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [390, 844, true]]) {
      await exercise(t, browser, width, height, touch);
      console.log(width + 'x' + height, 'passed');
    }
    console.log('Screenshots:', output);
  } finally { await browser.close(); }
});
