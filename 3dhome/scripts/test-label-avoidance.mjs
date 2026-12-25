import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('preview leaders glide around obstacles and keep a single projected pin', async t => {
  const browser = await chromium.launch();
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  t.after(async () => { await context.close(); await browser.close(); });
  const light = { type: 'light', layerId: 'lighting', on: false, brightness: 0 };
  const devices = [
    { ...light, id: 'blocker', name: '灯一', x: -2.5, y: 2, z: 1.8 },
    { ...light, id: 'fixed', name: '灯二', x: 0, y: .5, z: 0 },
  ];
  seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'a', floors: [{ id: 'a', name: '测试',
    floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 }, devices, deviceCollections: [] }] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.click('#label-style-toggle');
  await page.click('[data-label-style="leader"]');
  await page.evaluate(async () => {
    const { Vector3 } = await import('three');
    const { camera, wrap } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const { defaultWallHeight } = await import('/js/floor-height.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    const refresh = () => refreshDeviceViews({ rebuildLabels: true, save: false });
    const frame = () => new Promise(requestAnimationFrame);
    const read = () => {
      if (document.querySelector('#labels .device-label-leader, #labels .label-guide')) throw Error('duplicate leader');
      const box = wrap.getBoundingClientRect();
      for (const el of document.querySelectorAll('#labels .device-label')) {
        const item = [...state.devices, ...state.deviceCollections].find(d => d.id === el.dataset.id);
        // Only the collection itself is a virtual pin. The two bulbs share
        // a ceiling projection during avoidance but have different mounts.
        const y = el.dataset.kind === 'collection' ? defaultWallHeight(state) : item.y;
        const p = new Vector3(item.x, y, item.z).project(camera);
        const face = el.querySelector('.label-face[data-style="leader"][data-pinned]');
        const rect = face.getBoundingClientRect(), pin = getComputedStyle(face, '::after');
        const dx = rect.left + parseFloat(pin.left) - box.left - (1 + p.x) * box.width / 2;
        const dy = rect.top + parseFloat(pin.top) - box.top - (1 - p.y) * box.height / 2;
        if (pin.display === 'none' || !(Math.hypot(dx, dy) < .1)) throw Error('bad pin ' + item.id + ': ' + [dx, dy]);
      }
      const rect = document.querySelector('#labels .device-label[data-id="fixed"]')?.getBoundingClientRect();
      return rect && [rect.x, rect.y];
    };
    window.moveBlocker = async near => {
      const samples = [read()];
      Object.assign(state.devices[0], near ? { x: 0, z: 0 } : { x: -2.5, z: 1.8 });
      refresh();
      samples.push(read());
      const start = performance.now(), instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
      do { await frame(); samples.push(read()); }
      while (instant ? samples.length < 6 : samples.length < 30 || performance.now() - start < 700);
      return samples;
    };
    window.checkGroup = async () => {
      state.deviceCollections = [{ id: 'pair', name: '灯组', layerId: 'lighting', x: -1.25, y: 1.25, z: .9 }];
      for (const device of state.devices) device.collectionId = 'pair';
      refresh();
      const toggle = () => document.querySelector('#labels .cluster').click();
      toggle();
      for (let i = 0; i < 40; i++) { await frame(); read(); }
      const count = selector => document.querySelectorAll('#labels .expanded-light' + selector).length;
      const opened = count('');
      toggle();
      const closing = count('[data-closing]');
      const start = performance.now();
      do { await frame(); read(); } while (performance.now() - start < 400);
      return [opened, closing, count('')];
    };
  });
  const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v);
  const glide = async near => {
    const points = await page.evaluate(near => window.moveBlocker(near), near);
    const total = distance(points[0], points.at(-1));
    const steps = points.slice(1).map((p, i) => distance(points[i], p));
    assert.ok(total > 30 && steps.filter(d => d > .1).length > 4 && Math.max(...steps) < total / 2,
      JSON.stringify({ near, total, steps }));
    assert.ok(steps.slice(-5).every(d => d === 0), 'the label settles');
    return points;
  };
  const outward = await glide(true), home = await glide(false);
  assert.deepEqual(home.at(-1), outward[0]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const instant = await page.evaluate(() => window.moveBlocker(true));
  for (const p of instant.slice(1)) assert.deepEqual(p, outward.at(-1));
  const reset = await page.evaluate(() => window.moveBlocker(false));
  for (const p of reset.slice(1)) assert.deepEqual(p, outward[0]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.deepEqual(await page.evaluate(() => window.checkGroup()), [2, 2, 0]);
  assert.deepEqual(errors, []);
});
