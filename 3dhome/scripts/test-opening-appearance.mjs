import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

function floor(id, name) {
  const walls = [
    [-5, -3, 5, -3, .24], [5, -3, 5, 3, .32], [-5, 3, 5, 3, .24], [-5, -3, -5, 3, .24],
    [-1, -3, -1, 3, .1], [-1, 0, 5, 0, .12],
  ].map(([x1, z1, x2, z2, thickness], i) => ({ id: id + 'w' + i, x1, z1, x2, z2, thickness, height: 2.6 }));
  function opening(index, label, x, z, width, height) {
    const w = walls[index];
    return { id: id + label, wallId: w.id, x, z, width, height, rotY: Math.atan2(w.z1 - w.z2, w.x2 - w.x1) };
  }
  const doors = [opening(2, 'entrance', -2.5, 3, 1, 2.15), opening(4, 'passage', -1, 1.4, .85, 2.05),
    opening(5, 'inside', 1, 0, .9, 2.6)];
  const windows = [opening(2, 'front', 2.4, 3, 1.9, 1.3), opening(1, 'side', 5, -1.5, 1.3, 1.15),
    opening(0, 'back', -3, -3, 1.5, 1.2)].map(w => ({ ...w, sillHeight: .85 }));
  return { id, name, floorHeight: 2.6, walls, windows, doors };
}

// Compare the projected opening to a strip of solid wall nearby. Avoid
// freezing the exact colour, stroke width or wall material into the test.
async function planContrast(layout) {
  const { camera, canvas, orbit, renderFrame } = await import('/js/scene.js');
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  renderFrame(true);
  ctx.drawImage(canvas, 0, 0);
  const pixels = ctx.getImageData(0, 0, copy.width, copy.height).data;
  return [...layout.doors, ...layout.windows].map(opening => {
    const wall = layout.walls.find(w => w.id === opening.wallId);
    const cos = Math.cos(opening.rotY), sin = Math.sin(opening.rotY);
    function pixel(along, across) {
      const p = orbit.target.clone().set(opening.x + along*cos + across*sin, wall.height,
        opening.z - along*sin + across*cos).project(camera);
      const x = Math.floor((1 + p.x) * copy.width / 2), y = Math.floor((1 - p.y) * copy.height / 2);
      return 4 * (y * copy.width + x);
    }
    let difference = 0;
    for (const f of [-.35, -.2, 0, .2, .35]) {
      const across = wall.thickness * f;
      const ref = pixel(opening.width / 2 + .25, across);
      for (let i = 0; i < 40; i++) {
        const sample = pixel(((i + .5) / 40 - .5) * opening.width, across);
        for (let c = 0; c < 3; c++) difference += Math.abs(pixels[sample + c] - pixels[ref + c]);
      }
    }
    return [opening.id, Math.round(difference / (5 * 40 * 3))];
  });
}

async function verifyOpenings(t, viewport, hasTouch) {
  const output = await mkdtemp(join(tmpdir(), '3dhome-openings-'));
  t.diagnostic('Opening screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport, hasTouch, reducedMotion: 'reduce' });
  const main = floor('main', '1F');
  seedSQLite(context, { version: 5, activeFloorId: main.id, floors: [main, floor('upper', '2F')] });
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const contrast = [];
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  async function shot(stage, edit, plan, all = false) {
    await page.waitForFunction(async ({ edit, plan, all }) => {
      const { state } = await import('/js/state.js');
      const { camera } = await import('/js/scene.js');
      const { getPreviewFloorStack, isFloorSceneReady } = await import('/js/floors.js');
      return state.editMode === edit && !state.viewTweening && !getPreviewFloorStack() &&
        (plan ? camera.isOrthographicCamera : camera.isPerspectiveCamera) &&
        (all ? state.showAllFloors : isFloorSceneReady() && state.activeFloorId === 'main');
    }, { edit, plan, all });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: join(output, stage + '.png') });
    if (plan) {
      const scores = await page.evaluate(planContrast, main);
      t.diagnostic(stage + ': ' + JSON.stringify(scores));
      contrast.push(...scores);
    }
  }
  async function pick(opening) {
    const point = await page.evaluate(async o => {
      const { camera, canvas, orbit } = await import('/js/scene.js');
      const p = orbit.target.clone().set(o.x, (o.sillHeight || 0) + o.height / 2, o.z).project(camera);
      const r = canvas.getBoundingClientRect();
      return [r.left + (1 + p.x) * r.width / 2, r.top + (1 - p.y) * r.height / 2];
    }, opening);
    if (hasTouch) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    await page.waitForFunction(async id => (await import('/js/state.js')).state.selected?.userData.id === id, opening.id);
    await page.keyboard.press('Escape');
  }
  await page.click('#btn-edit-toggle');
  await page.click('#btn-view-plan');
  await shot('01-plan', true, true);
  await pick(main.doors[1]);
  await pick(main.windows[0]);
  await page.click('#btn-view-3d');
  await shot('02-3d', true, false);
  await pick(main.doors[0]);
  await pick(main.windows[0]);
  await page.click('#btn-edit-toggle');
  await shot('03-preview', false, false);
  await page.click('#btn-view-plan');
  await shot('04-preview-plan', false, true);
  const captured = await page.evaluate(async () => {
    const { doors, windows } = (await import('/js/floors.js')).captureCurrentFloorData();
    return [...doors, ...windows];
  });
  for (const opening of [...main.doors, ...main.windows]) {
    const restored = captured.find(o => o.id === opening.id);
    for (const key of Object.keys(opening)) assert.equal(restored[key], opening[key], opening.id + ' / ' + key);
  }
  await page.click('#btn-view-3d');
  await page.click('#floor-switcher .all-btn');
  await shot('05-all', false, false, true);
  assert.deepEqual(errors, []);
  for (const [id, score] of contrast) assert.ok(score >= 6, id + ' blends into the host wall in plan view');
  await context.close();
}

test('desktop opening details across edit, preview, plan, 3D and stacked floors',
  t => verifyOpenings(t, { width: 1440, height: 900 }, false));
test('portrait tablet opening details and touch picking',
  t => verifyOpenings(t, { width: 768, height: 1024 }, true));
