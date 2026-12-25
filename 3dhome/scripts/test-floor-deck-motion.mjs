/** Single-floor preview only. Synthetic, local lights; no HA or persisted layout. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

test('floor slides stay on the right while the room deck fades between floors', async t => {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  store.savePreferences({ guided: true });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'no-preference' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.goto(base);
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const { applyLayout, isFloorSceneReady } = await import('/js/floors.js');
    const { fitCameraToLayout } = await import('/js/view.js');
    const { state } = await import('/js/state.js');
    const { camera, orbit, home, floorsGroup, deviceLights } = await import('/js/scene.js');
    const floor = (id, name, x, z) => ({ id, name, floorBounds: { minX: x - 4, maxX: x + 4, minZ: z - 3, maxZ: z + 3 },
      furniture: id === 'empty' ? [] : [{ id: 'curtain', name: name + '窗帘', type: 'curtain', x, z, openness: .5 }],
      devices: id === 'empty' ? [] : [{ id: id + '-lamp', name: name + '灯', type: 'light', layerId: 'lighting',
        x: x + 1, y: 1.5, z: z - 1, on: id === 'low', brightness: id === 'low' ? 75 : 0, entityId: null }],
    });
    applyLayout({ version: 5, activeFloorId: 'low', floors: [
      floor('low', '一楼', -5, 2), floor('high', '二楼', 6, -4), floor('empty', '三楼', 1, 8),
    ] });
    fitCameraToLayout();
    const lamp = deviceLights.get('low-lamp');
    for (let i = 0; i < 120 && (!lamp.visible || lamp.intensity < lamp.userData.targetIntensity); i++) {
      await new Promise(requestAnimationFrame);
    }
    const origin = lamp.position.clone(), intensity = lamp.intensity;
    if (!intensity) throw new Error('Fixture lamp never lit');
    const projectPlate = group => {
      const mesh = group.children.find(c => c.isMesh);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      return mesh.localToWorld(mesh.geometry.boundingBox.getCenter(orbit.target.clone())).project(camera);
    };
    const deck = document.getElementById('room-deck');
    const select = id => document.querySelector('#floor-switcher [data-floor-id="' + id + '"]').click();
    window.recordSwap = async (to, redirect, closed) => {
      const from = state.activeFloorId, target = redirect || to, baseY = projectPlate(floorsGroup).y;
      const frames = [];
      let redirected = false, stable = 0, dimmed = false;
      select(to);
      for (let n = 0; n < 240; n++) {
        await new Promise(requestAnimationFrame);
        const card = deck.querySelector('.room-tile');
        const alpha = deck.hidden ? 0 : Number(getComputedStyle(deck).opacity);
        const heading = document.getElementById('ui-stage-title');
        if (!closed && (heading.textContent !== state.floorsStore.find(f => f.id === deck.dataset.floor)?.name ||
          Math.abs(Number(getComputedStyle(heading).opacity) - alpha) > .01)) {
          throw new Error('Floor heading and cards are out of sync');
        }
        const ready = isFloorSceneReady();
        const lifts = home.children.filter(c => c.visible && c.userData.isStackedFloor);
        const x = (1 + orbit.target.clone().project(camera).x) * innerWidth / 2;
        const y = {};
        for (const lift of lifts) {
          const id = lift.userData.floorId, center = projectPlate(lift);
          if (Math.abs((1 + center.x) * innerWidth / 2 - x) > 1) throw new Error('Floor drifted horizontally: ' + id);
          y[id] = (baseY - center.y) * innerHeight / 2;
          if (id === 'low') {
            const light = [...deviceLights.values()].find(l => l.userData.floorId === id);
            const expected = lift.localToWorld(origin.clone());
            if (!light?.visible || light.position.distanceTo(expected) > .001) throw new Error('Missing or detached lamp: ' + id);
            if (!dimmed && from === id && light.intensity < intensity - .01) dimmed = { from, to, n, intensity, actual: light.intensity };
          }
        }
        const offsets = Object.values(y);
        if (offsets.length > 2 || (offsets.length === 2 && Math.abs(offsets[0] - offsets[1]) < innerHeight * .7)) {
          throw new Error('Overlapping floors: ' + JSON.stringify(y));
        }
        if (closed && !deck.hidden) throw new Error('Collapsed deck reopened');
        frames.push({ x, y, alpha, device: card?.dataset.device });
        // Even a late click from the previous floor must never reach the new one.
        if (card && alpha > .01 && alpha < .99) {
          card.click();
          if (state.devices.some(d => d.on !== (d.id === 'low-lamp'))) throw new Error('Fading card triggered a device command');
        }
        if (redirect && !redirected && alpha < .35) { select(redirect); redirected = true; }
        const content = target === 'empty' ? !card && deck.querySelector('.room-deck-empty') : card?.dataset.device === target + '-lamp';
        const done = ready && !deck.inert && (closed || alpha === 1 && content) && state.activeFloorId === target && !lifts.length;
        stable = done ? stable + 1 : 0;
        if (stable === 3) return { from, target, frames, redirected, dimmed };
      }
      throw new Error('Wrong or unfinished floor: ' + JSON.stringify(frames.at(-1)));
    };
  });

  await page.locator('.room-tile[data-device="low-lamp"]').waitFor();
  const swap = async (to, redirect = null, closed = false) => {
    const result = await page.evaluate(args => window.recordSwap(...args), [to, redirect, closed]);
    const { target, frames, dimmed } = result;
    if (dimmed) errors.push('Departing lamp dimmed: ' + JSON.stringify(dimmed));
    const right = frames.at(-1).x;
    const drift = Math.max(...frames.map(f => Math.abs(f.x - right)));
    assert.ok((closed ? Math.abs(right - 640) < 1 : right > 740) && drift < 1, 'projection drift: ' + drift);
    assert.equal(result.redirected, !!redirect);
    if (!closed && target !== 'empty') {
      assert.equal(await page.locator('#room-deck .room-tile').getAttribute('aria-pressed'), String(target === 'low'));
      assert.equal(await page.locator('#room-deck .room-tile > span').innerText(), target === 'low' ? '一楼灯' : '二楼灯');
    }
    console.log(result.from, '→', to, { target, frames: frames.length, drift });
    return result;
  };
  for (const to of ['high', 'low']) {
    const { from, frames } = await swap(to);
    const sign = to === 'high' ? 1 : -1;
    assert.ok(frames.some(f => sign * f.y[from] > 12), 'outgoing floor slides away');
    assert.ok(frames.some(f => sign * f.y[to] < -12), 'incoming floor slides from the opposite side');
    const fades = id => frames.some(f => f.device === id + '-lamp' && f.alpha > .01 && f.alpha < .99);
    assert.ok(fades(from) && fades(to), 'both outgoing and incoming cards fade');
  }
  await swap('high', 'low');
  await swap('empty', 'high');
  await swap('empty');
  await page.locator('.room-deck-empty').waitFor();
  await page.locator('#room-deck-handle').click();
  await page.locator('#room-deck').waitFor({ state: 'hidden' });
  await swap('low', null, true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#room-deck-handle').click();
  await page.locator('.room-tile[data-device="low-lamp"]').waitFor();
  const { frames } = await swap('high');
  assert.ok(frames.every(f => !Object.keys(f.y).length && (f.alpha === 0 || f.alpha === 1)), 'reduced motion skips sliding and fading');
  await page.locator('.room-tile[data-device="high-lamp"]').click();
  await page.locator('.room-tile[data-device="high-lamp"][aria-pressed=true]').waitFor();
  // A smart model can have the same saved ID on both floors. Temporary
  // lift IDs must never reach the card or the live controls.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#mode-tabs [data-mode="devices"]').click();
  const curtain = page.locator('.room-tile[data-device="model:curtain"]');
  await curtain.filter({ hasText: '二楼窗帘' }).waitFor();
  // A floor change while the pointer is down must cancel the hold, even
  // when the new floor has another card with the same saved device ID.
  await curtain.hover();
  await page.mouse.down();
  await page.locator('#floor-switcher [data-floor-id="low"]').evaluate(button => button.click());
  await page.waitForFunction(() => {
    const deck = document.getElementById('room-deck');
    return deck.dataset.floor === 'low' && !deck.inert;
  }, null, { timeout: 5000 });
  await page.mouse.up();
  assert.ok(await page.locator('#device-card-dialog').isHidden(), 'no stale curtain hold after changing floors');
  assert.equal(await curtain.locator('span').innerText(), '一楼窗帘');
  await curtain.click();
  await page.locator('#furniture-control-panel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#furniture-control-title').innerText(), '一楼窗帘');
  assert.deepEqual(errors, []);
});
