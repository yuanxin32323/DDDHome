import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

test('active effects, shadow reuse, sleeping HUD and wake-up share the same scene', async t => {
  const browser = await chromium.launch({
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'],
  });
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, {
    viewport: { width: 1280, height: 720 }, reducedMotion: 'no-preference',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });
  assert.match(await page.innerText('#ui-device-count'), /46/);
  await page.evaluate(async () => {
    window.scene = await import('/js/scene.js');
    const shadow = scene.key.shadow;
    const update = shadow.updateMatrices.bind(shadow);
    window.passes = 0;
    shadow.updateMatrices = (...args) => { passes++; return update(...args); };
    const raf = window.requestAnimationFrame.bind(window);
    window.scheduled = 0;
    window.requestAnimationFrame = cb => { scheduled++; return raf(cb); };
    window.sample = async () => {
      const frame = () => scene.renderer.info.render.frame;
      const a = frame(), b = passes, c = scheduled;
      for (let i = 0; i < 8; i++) await new Promise(raf);
      return { draws: frame() - a, shadows: passes - b, callbacks: scheduled - c };
    };
  });
  await page.waitForTimeout(1300);
  const active = await page.evaluate(() => sample());
  assert.ok(active.draws >= 7, 'heat and airflow keep animating');
  assert.equal(active.shadows, 0, 'heat and airflow do not cast shadows');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(600);
  const idle = { draws: 0, shadows: 0, callbacks: 0 };
  assert.deepEqual(await page.evaluate(() => sample()), idle);
  const checks = await page.evaluate(async () => {
    const { renderer, camera, orbit, requestRender, renderFrame, drawScene } = scene;
    const { applyDaylight } = await import('/js/daylight.js');
    const gl = renderer.getContext();
    const read = () => {
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      const rgba = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return rgba;
    };
    const sameAsFull = () => {
      const cached = read();
      renderFrame(true);
      const full = read();
      // MSAA edge samples vary even across two forced draws on D3D11.
      // Bound both mean error (8-bit levels) and visibly different samples.
      let error = 0, outliers = 0;
      for (let i = 0; i < full.length; i++) {
        const delta = Math.abs(full[i] - cached[i]);
        error += delta;
        if (delta > 8) outliers++;
      }
      return full.some(v => v !== 0) && error / full.length < .003 && outliers / full.length < .0001;
    };
    const before = passes;
    camera.position.sub(orbit.target).applyAxisAngle(camera.up, .35).add(orbit.target);
    orbit.update();
    const orbitDraw = drawScene({});
    const reused = passes === before;
    const same = sameAsFull();
    const postOrbit = passes;
    applyDaylight(12);
    const daytime = drawScene({});
    const refreshed = passes === postOrbit + 1;
    const sameDay = sameAsFull();
    requestRender();
    requestRender();
    return { orbitDraw, reused, same, daytime, refreshed, sameDay, next: await sample() };
  });
  assert.deepEqual(checks, {
    orbitDraw: 'camera', reused: true, same: true, daytime: 'scene', refreshed: true, sameDay: true,
    next: { draws: 1, shadows: 1, callbacks: 1 },
  });
  await page.click('#btn-edit-toggle');
  await page.locator('#editor-topbar').waitFor();
  await page.waitForTimeout(800);
  assert.deepEqual(await page.evaluate(() => sample()), idle);
  await page.click('#btn-view-plan');
  await page.waitForFunction(async () => {
    const { state } = await import('/js/state.js');
    return state.viewMode === 'plan' && !state.viewTweening;
  });
  await page.click('#editor-workspaces [data-workspace=furnish]');
  await page.click('#catalog-grid [data-furniture-type=sofaWhite]');
  await page.locator('#selection-frame:not([hidden])').waitFor();
  await page.waitForTimeout(900);
  assert.deepEqual(await page.evaluate(() => sample()), idle);
  await page.click('#selection-action-rotate');
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => sample()), idle);
  assert.deepEqual(errors, []);
});
