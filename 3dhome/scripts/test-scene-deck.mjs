import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const floor = (id, name, entityId) => ({
  id, name, floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
  devices: [{ id: 'lamp-' + id, name: '主灯', type: 'light', x: 0, y: 1, z: 0 }],
  sceneTags: [
    { id: 'night-' + id, name: name + '晚安', entityId },
    { id: 'offline-' + id, name: '离线场景', entityId: 'scene.offline' },
    { id: 'empty-' + id, name: '未绑定', entityId: null },
  ],
});
const toggle = '#scene-deck-toggle';
const tile = '#scene-deck [data-tag="night-a"]';
const allReady = () => window.appState.showAllFloors && !window.floors.getPreviewFloorStack();

test('scene deck shares camera motion, isolates per-floor actions and preserves sidebar preference', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1366, height: 820 } });
  seedSQLite(context, { version: 5, activeFloorId: 'a',
    floors: [floor('a', '一楼', 'scene.a'), floor('b', '二楼', 'script.b')] });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });
  await page.locator('#room-deck').waitFor();
  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    window.appState = (await import('/js/state.js')).state;
    window.floors = await import('/js/floors.js');
    window.calls = [];
    ha.ready = true;
    ha._setStatus('connected');
    for (const [entity_id, state] of [['scene.a', 'unknown'], ['script.b', 'off'], ['scene.offline', 'unavailable']]) {
      ha.states.set(entity_id, { entity_id, state, attributes: {} });
    }
    ha.send = async payload => {
      window.calls.push([payload.domain, payload.service, payload.target.entity_id]);
      if (payload.domain === 'scene') await new Promise(resolve => { window.complete = resolve; });
    };
  });

  const openAndTrack = async selector => {
    const frames = await page.evaluate(async selector => {
      const { orbit, camera } = await import('/js/scene.js');
      const drawer = document.getElementById('scene-deck');
      const read = () => ({
        x: (orbit.target.clone().project(camera).x + 1) * innerWidth / 2,
        left: drawer.getBoundingClientRect().left,
        alpha: drawer.hidden ? 0 : Number(getComputedStyle(drawer).opacity),
        inert: drawer.inert,
      });
      const frames = [read()];
      document.querySelector(selector).click();
      for (let i = 0; i < 100; i++) {
        await new Promise(requestAnimationFrame);
        frames.push(read());
        if (!drawer.hidden && !drawer.inert) return frames;
      }
      throw new Error('drawer never settled');
    }, selector);
    const first = frames[0], last = frames.at(-1);
    assert.ok(first.x > last.x + 100, 'camera makes room on the right');
    const middle = frames.filter(f => f.alpha > .1 && f.alpha < .9);
    assert.ok(middle.length >= 2, 'expected intermediate frames: ' + JSON.stringify(frames));
    for (const frame of middle) {
      assert.ok(frame.inert && frame.left > last.left, 'cards enter from the right and cannot run mid-transition');
      assert.ok(Math.abs(frame.x - first.x - (last.x - first.x) * frame.alpha) < 1,
        'camera and drawer follow one animation: ' + JSON.stringify({ first, frame, last }));
    }
    assert.ok(await page.locator('#room-deck').isHidden());
  };
  await openAndTrack(toggle);
  assert.ok(await page.locator('[data-tag="offline-a"]').isDisabled());
  assert.ok(await page.locator('[data-tag="empty-a"]').isDisabled());
  assert.deepEqual(await page.evaluate(() => window.calls), []);
  await page.locator(tile).evaluate(button => button.addEventListener('click', () => {
    const wave = button.querySelector('.scene-ripple');
    const animation = wave.getAnimations()[0];
    animation.pause();
    window.rippleFrames = [.1, .6].map(progress => {
      animation.currentTime = progress * animation.effect.getTiming().duration;
      const box = wave.getBoundingClientRect();
      return { width: box.width, opacity: Number(getComputedStyle(wave).opacity) };
    });
    animation.play();
  }, { once: true }));
  await page.locator(tile).click({ position: { x: 20, y: 25 } });
  await page.locator(tile + '[aria-busy=true]').waitFor();
  const [early, late] = await page.evaluate(() => window.rippleFrames);
  assert.ok(early.width > 0 && late.width > early.width && early.opacity > late.opacity && late.opacity > 0);
  await page.locator(tile + ' .scene-ripple').waitFor({ state: 'detached' });
  assert.ok(await page.locator(tile).evaluate(el => !el.classList.contains('lit')), 'pending is not a power state');
  await page.locator('#ui-stage-eyebrow').click();
  assert.ok(await page.locator('#home-hub').isHidden());
  await page.locator('#ui-device-count').click();
  assert.ok(await page.locator('.hub-scene').first().isDisabled(), 'same pending action in the home hub');
  await page.locator('#home-hub header button').click();
  await page.keyboard.press('Escape');
  await page.locator('#scene-deck').waitFor({ state: 'hidden' });
  await page.locator('#room-deck:not([inert])').waitFor();
  await page.locator('#room-deck-handle').click();
  await page.locator('#room-deck').waitFor({ state: 'hidden' });
  await page.locator('.all-btn').click();
  await page.waitForFunction(allReady);
  // Simulate a same-ID legacy tag only in the transient All preview.
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    state.floorsStore.find(f => f.id === 'b').sceneTags[0].id = 'night-a';
  });
  const callout = id => '.floor-callout[data-floor-id="' + id + '"]';
  await openAndTrack(callout('b'));
  const action = page.locator(tile);
  assert.ok(await action.isEnabled(), 'same tag id on another floor remains independent');
  await action.click();
  await page.waitForFunction(() => document.querySelector('.scene-tile').textContent.includes('已启动脚本'));
  await action.locator('.scene-ripple').waitFor({ state: 'detached' });
  assert.equal(await action.evaluate(el => el.classList.contains('lit')), false, 'script success must not latch the tile');
  await page.evaluate(() => window.complete());
  await page.locator(callout('a')).click();
  await page.waitForFunction(() => document.querySelector('.scene-tile').textContent.includes('已执行'));
  assert.equal(await page.locator('.scene-tile.lit, .scene-ripple').count(), 0, 'a late reply never lights up a reopened scene');
  await page.locator(callout('b')).click();
  await page.waitForFunction(() => document.querySelector('.scene-tile').textContent.includes('已启动脚本'));
  assert.deepEqual(await page.evaluate(() => window.calls), [
    ['scene', 'turn_on', 'scene.a'], ['script', 'turn_on', 'script.b'],
  ]);
  assert.ok(await page.evaluate(allReady));
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    state.floorsStore.find(f => f.id === 'b').sceneTags[0].id = 'night-b';
  });
  await page.locator('#floor-switcher [data-floor-id="a"]').click();
  await page.waitForFunction(() => window.floors.isFloorSceneReady());
  await page.locator('#scene-deck').waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#room-deck').isHidden(), 'manual collapse survives scenes and All');
  assert.deepEqual(errors, []);
});

test('two-column scene controls fit the demo in 3D, plan and All', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const output = await mkdtemp(join(tmpdir(), '3dhome-scenes-'));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { ha } = await import('/js/devices-panel.js');
    ha.ready = true;
    ha._setStatus('connected');
    state.sceneTags = ['清晨唤醒', '温馨回家', '客厅观影', '阅读时光', '晚安', '全屋离家'].map((name, i) => {
      const entityId = 'scene.demo_' + i;
      ha.states.set(entityId, { entity_id: entityId, state: 'unknown', attributes: {} });
      return { id: 'demo-tag-' + i, name, entityId };
    });
    window.startFloor = state.activeFloorId;
    window.cameraX = async () => {
      const { camera, orbit } = await import('/js/scene.js');
      return orbit.target.clone().project(camera).x;
    };
  });
  const shot = async name => {
    await page.locator('#scene-deck:not([inert]) .scene-tile').first().waitFor();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.screenshot({ path: join(output, name + '.png') });
    const count = await page.locator('.scene-tile:enabled').count();
    assert.equal(count, 6);
  };
  await page.locator(toggle).click();
  await shot('single');
  await page.locator('#btn-view-plan').click();
  await shot('plan');
  assert.ok(await page.evaluate(() => window.cameraX()) < -.1);
  await page.locator('#mode-tabs [data-mode="devices"]').click();
  await page.locator('#scene-deck').waitFor({ state: 'hidden' });
  assert.ok(Math.abs(await page.evaluate(() => window.cameraX())) < .01);
  await page.locator('#btn-view-3d').click();
  await page.locator('.all-btn').click();
  const id = await page.evaluate(() => window.startFloor);
  await page.locator('.floor-callout[data-floor-id="' + id + '"]').click();
  await shot('all');
  await page.locator('#floor-switcher [data-floor-id="' + id + '"]').click();
  await page.locator('#scene-deck').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#room-deck-handle[aria-haspopup]').waitFor();
  await page.locator(toggle).click();
  await shot('portrait');
  await page.locator('#room-deck-handle').click();
  const compactTile = page.locator('#room-deck-dialog .room-tile').first();
  await compactTile.waitFor();
  assert.ok(await compactTile.evaluate(el => el.checkVisibility({ opacityProperty: true }) && !el.closest('[inert]')));
  await page.locator('#scene-deck').waitFor({ state: 'hidden' });
  assert.ok(await compactTile.isVisible());
  console.log('Scene screenshots:', output);
});
