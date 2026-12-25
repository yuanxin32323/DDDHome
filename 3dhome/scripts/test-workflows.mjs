import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

// Use a fresh, on-disk SQLite project and a clean browser on every run.
test('draw, place, save, reopen and control a light', async t => {
  const app = await testApplication(t);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === app.base ? r.continue() : r.abort());
    const click = selector => page.locator(selector).click({ timeout: 5000 });
    const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden' });
    const saved = async () => (await app.request('/api/layout')).json();
    await page.goto(app.base);
    await ready();
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/preferences') && r.request().method() === 'PUT' && r.ok()),
      click('#guide-skip'),
    ]);
    assert.equal(app.store.loadPreferences().guided, true);
    await click('#btn-edit-toggle');
    await click('#editor-floor-menu summary');
    await click('#btn-new-floor');
    await page.fill('#nf-name', '书房');
    await page.fill('#nf-width', '0');
    assert.ok(await page.isDisabled('#new-floor-create'));
    await page.fill('#nf-width', '8');
    await page.fill('#nf-depth', '6');
    assert.match(await page.innerText('#nf-summary'), /48 m²/);
    await click('#nf-outer-walls + .slider');
    const created = page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok());
    await click('#new-floor-create');
    await created;
    const initial = await saved();
    assert.equal(initial.floors.length, 2);
    assert.equal(initial.floors.find(f => f.name === '书房').walls.length, 0);
    await page.evaluate(async () => {
      const view = await import('/js/view.js');
      const scene = await import('/js/scene.js');
      window.planReady = () => scene.camera.isOrthographicCamera && !view.isViewTweening();
    });
    await page.waitForFunction(() => window.planReady());
    for (const [x, z] of [[-3,-2],[2,-2],[2,2],[-3,2]]) {
      const point = await page.evaluate(async ([x,z]) => {
        const { camera, canvas, orbit } = await import('/js/scene.js');
        const v = orbit.target.clone().set(x, 0, z).project(camera);
        return [(1 + v.x) * canvas.clientWidth / 2, (1 - v.y) * canvas.clientHeight / 2];
      }, [x,z]);
      await page.mouse.click(...point);
    }
    await click('[data-draw-action=close]');
    await click('[data-workspace=furnish]');
    assert.equal(await page.locator('#catalog-panel select').count(), 0);
    const sofas = page.locator('#catalog-panel [data-catalog-group=sofa] .catalog-item:visible');
    assert.equal(await sofas.count(), 5, 'the original sofa and four additional styles');
    await click('#catalog-grid [data-furniture-type=sofaWhite]');
    await click('#selection-action-rotate');
    await click('#btn-undo');
    await click('#btn-redo');
    await click('[data-workspace=lighting]');
    assert.equal(await page.locator('#device-catalog-panel select').count(), 0);
    await click('#device-catalog-panel .catalog-tiles [data-model-id=ceiling-light-white] .device-keyboard-place:visible');
    await page.locator('#device-name').waitFor({ state: 'visible' });
    await click('#editor-more-menu > summary');
    await click('#btn-clear-floor');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'modal-cancel');
    await page.keyboard.press('Escape');
    await page.locator('#modal-overlay').waitFor({ state: 'hidden' });
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      click('#btn-save'),
    ]);
    await page.locator('#autosave-indicator[data-save-state=server]').waitFor({ state: 'attached' });
    const revision = (await saved()).revision;
    await click('#btn-edit-toggle');
    await page.locator('#editor-topbar').waitFor({ state: 'hidden' });
    const layout = await saved();
    assert.equal(layout.revision, revision, 'leaving a saved editor must not create another revision');
    const floor = layout.floors.find(f => f.id === layout.activeFloorId);
    assert.equal(floor.name, '书房');
    assert.equal(floor.walls.length, 4);
    assert.equal(floor.furniture.length, 1);
    assert.equal(floor.furniture[0].type, 'sofaWhite');
    assert.equal(floor.furniture[0].rotY, Math.PI / 2);
    assert.equal(floor.devices.length, 1);
    assert.equal(floor.devices[0].modelId, 'ceiling-light-white');
    assert.deepEqual(layout.floors.find(f => f.name === '1F'), initial.floors.find(f => f.name === '1F'));

    // A reload must restore the SQLite layout without creating a browser copy.
    assert.deepEqual(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]), []);
    await page.reload();
    await ready();
    assert.equal(await page.locator('#guide-overlay').isVisible(), false, 'SQLite remembers onboarding');
    await page.locator('#room-deck .room-tile').first().click({ delay: 620 });
    assert.equal(await page.innerText('#panel-title'), floor.devices[0].name);
    assert.equal(await page.isChecked('#toggle-power'), false, 'details must not power the device');
    await click('[data-level="50"]');
    await click('[data-level="2700"]');
    assert.ok(await page.isChecked('#toggle-power'));
    const result = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { on, brightness, kelvin } = state.devices[0];
      return { on, brightness, kelvin };
    });
    assert.deepEqual(result, { on: true, brightness: 50, kelvin: 2700 });
    await click('#panel-close');
    await click('#floor-switcher .floor-btn:has-text("1F")');
    await click('#mode-tabs [data-mode="env"]');
    const readings = page.locator('#labels .device-label');
    await readings.nth(1).waitFor({ state: 'visible' });
    const a = await readings.nth(0).boundingBox(), b = await readings.nth(1).boundingBox();
    assert.ok(Math.abs(a.x - b.x) >= a.width || Math.abs(a.y - b.y) >= a.height, 'readouts stay separate');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
