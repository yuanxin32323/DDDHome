/** Disposable desktop/tablet editors, generated local drawing, no HA or user layout. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const output = process.env.UI_REGRESSION_SCREENSHOTS || await mkdtemp(path.join(tmpdir(), '3dhome-plan-underlay-'));
const toggle = '#plan-underlay-toggle';
async function exercise(t, browser, width, height, touch) {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  // Exercise the second renderer too: the reference must stay on the main plan.
  store.savePreferences({ guided: true, editorPreviewExpanded: true });
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  t.after(() => page.close());
  const errors = [], uploads = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route('**/*', route => {
    const req = route.request();
    if (new URL(req.url()).origin !== base) return route.abort();
    if (req.method() !== 'GET' && (/underlay|data:image|test-plan/.test(req.postData() || '') || req.url().includes('/api/ai/'))) {
      uploads.push(req.method());
    }
    return route.continue();
  });
  const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
  const shot = name => page.screenshot({ path: path.join(output, 'underlay-' + width + '-' + name + '.png'), animations: 'disabled' });
  const underlay = show => page.waitForFunction(show => !!window.qa.layer() === show, show, { timeout: 5000 });
  await page.goto(base);
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  page.setDefaultTimeout(6000);
  const type = !touch ? 'png' : width === 768 ? 'webp' : 'jpeg';
  const data = await page.evaluate(async type => {
    const scene = await import('/js/scene.js'), floors = await import('/js/floors.js');
    const { state } = await import('/js/state.js');
    const floor = id => ({ id, name: id, floorBounds: { minX: -6, maxX: 6, minZ: -4, maxZ: 4 },
      walls: [], furniture: [], devices: [], doors: [], windows: [], zones: [] });
    floors.applyLayout({ version: 5, activeFloorId: '1F', floors: [floor('1F'), floor('2F')] });
    window.qa = { scene, floors, state, layer: () => scene.scene.getObjectByName('plan-underlay') };
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 600, 400);
    ctx.strokeStyle = '#162535'; ctx.lineWidth = 8;
    ctx.strokeRect(50, 50, 500, 300);
    ctx.beginPath(); ctx.moveTo(350, 50); ctx.lineTo(350, 200); ctx.lineTo(550, 200); ctx.stroke();
    ctx.font = '18px sans-serif'; ctx.fillStyle = '#1a4767';
    ctx.fillText('6.00 m', 170, 35);
    return canvas.toDataURL('image/' + type).split(',')[1];
  }, type);
  await click('#btn-edit-toggle');
  await page.locator(toggle).waitFor();
  const snapshot = () => page.evaluate(() => JSON.stringify(window.qa.floors.serializeLayout()));
  const before = await snapshot();
  await click(toggle);
  await click('#underlay-cancel');
  assert.equal(await page.evaluate(() => window.qa.state.viewMode), '3d', 'cancel preserves the current view');
  await click(toggle);
  const file = page.locator('#underlay-file');
  const rejectInvalidImage = async () => {
    await file.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('not a file') });
    await page.waitForFunction(() => document.querySelector('#underlay-status').textContent.includes('文件内容'));
  };
  await rejectInvalidImage();
  assert.ok(await page.isDisabled('#underlay-apply'));
  await file.setInputFiles({ name: 'test-plan.' + type, mimeType: 'image/' + type, buffer: Buffer.from(data, 'base64') });
  await page.locator('#underlay-canvas image').waitFor();
  assert.ok(await page.locator('#plan-underlay').evaluate(el =>
    el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), 'dialog fits the viewport');
  const pick = async (x, y) => {
    const point = await page.locator('#underlay-canvas').evaluate((svg, [x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
      return [p.x, p.y];
    }, [x, y]);
    if (touch) await page.touchscreen.tap(...point); else await page.mouse.click(...point);
  };
  await pick(50, 50);
  await pick(51, 50);
  await page.fill('#underlay-length', '6');
  const marks = await page.locator('#underlay-canvas circle').evaluateAll(nodes =>
    nodes.map(el => [el.cx.baseVal.value, el.cy.baseVal.value]));
  assert.ok(marks.length === 2 && await page.isDisabled('#underlay-apply'),
    'near-coincident marks are rejected: ' + JSON.stringify(marks));
  await click('#underlay-reset');
  await pick(50, 50);
  await pick(350, 50);
  await page.fill('#underlay-length', '0');
  assert.ok(await page.isDisabled('#underlay-apply'), 'zero-length calibration is rejected');
  await page.fill('#underlay-length', '6');
  await page.locator('#underlay-transparency').fill('40');
  await shot('calibration');
  await click('#underlay-apply');
  await underlay(true);
  if (width === 768) await click('#editor-inspector-toggle[aria-expanded="false"]');
  await page.locator('#editor-preview-canvas').waitFor({ state: 'visible' });
  assert.equal(await snapshot(), before, 'diagram and calibration never enter serialized layout');
  const details = await page.evaluate(async () => {
    const { scene, state, layer } = window.qa, mesh = layer();
    const { Raycaster } = await import('three');
    const picker = new Raycaster();
    picker.layers.enableAll();
    picker.setFromCamera({ x: 0, y: 0 }, scene.camera);
    const draws = [];
    mesh.onBeforeRender = (renderer, _, camera) => draws.push(renderer === scene.renderer && camera === scene.orthoCamera);
    scene.renderFrame(true);
    const { tickEditorPreview } = await import('/js/editor-preview.js');
    tickEditorPreview(performance.now() + 100, true);
    const preview = document.querySelector('#editor-preview-canvas');
    if (!preview.checkVisibility() || !document.querySelector('#editor-preview-error').hidden) {
      throw new Error('The plan underlay check requires a visible 3D preview');
    }
    return { view: state.viewMode, ...mesh.geometry.parameters, opacity: mesh.material.opacity, draws,
      hit: picker.intersectObject(mesh).length, perspective: mesh.layers.test(scene.perspCamera.layers) };
  });
  assert.equal(details.view, 'plan');
  assert.equal(details.opacity, .6);
  assert.ok(Math.abs(details.width - 12) < .1 && Math.abs(details.height - 8) < .1, JSON.stringify(details));
  assert.deepEqual(details.draws, [true], 'only the main plan renderer draws the reference');
  assert.equal(details.perspective, false);
  assert.equal(details.hit, 0);
  await shot('plan');

  // Trace the calibrated edge, projecting its two image coordinates through
  // the real mesh and camera. The editor must produce one 6 m wall.
  if (!touch) {
    const box = await page.locator('#scene').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => window.qa.scene.camera.zoom > 1);
  }
  await click('[data-quick="wall"]');
  for (const x of [50, 350]) {
    const target = await page.evaluate(async x => {
      const { scene, layer } = window.qa, mesh = layer();
      const { width, height } = mesh.geometry.parameters;
      const { Vector3 } = await import('three');
      const point = mesh.localToWorld(new Vector3((x / 600 - .5) * width, (.5 - 50 / 400) * height, 0)).project(scene.camera);
      const rect = scene.canvas.getBoundingClientRect();
      return [rect.x + (1 + point.x) * rect.width / 2, rect.y + (1 - point.y) * rect.height / 2];
    }, x);
    if (touch) await page.touchscreen.tap(...target); else await page.mouse.click(...target);
  }
  await click('[data-draw-action="finish"]');
  const walls = await page.evaluate(() => window.qa.floors.captureCurrentFloorData().walls);
  assert.equal(walls.length, 1);
  assert.ok(Math.abs(Math.hypot(walls[0].x2 - walls[0].x1, walls[0].z2 - walls[0].z1) - 6) < .1);
  await underlay(true);
  await shot('traced');
  await click(toggle);
  await click('#underlay-content summary');
  await page.selectOption('#underlay-wall', '1');
  await click('#underlay-align');
  assert.match(await page.textContent('#underlay-status'), /长度偏差/);
  const mark = await page.locator('#underlay-canvas circle').first().evaluate(el => [el.cx.baseVal.value, el.cy.baseVal.value]);
  await click('#underlay-apply');
  const anchored = await page.evaluate(async ([x, y]) => {
    const mesh = window.qa.layer(), { width, height } = mesh.geometry.parameters;
    const { Vector3 } = await import('three');
    const p = mesh.localToWorld(new Vector3((x / 600 - .5) * width, (.5 - y / 400) * height, 0));
    return [p.x, p.z];
  }, mark);
  assert.ok(Math.hypot(anchored[0] - walls[0].x2, anchored[1] - walls[0].z2) < .001, 'reverse anchor lands at the second wall endpoint');
  await click(toggle);
  await page.fill('#underlay-x', '1.25');
  await page.fill('#underlay-z', '-0.42');
  await page.fill('#underlay-angle', '37.5');
  await click('#underlay-apply');
  const pose = await page.evaluate(() => {
    const mesh = window.qa.layer();
    return [mesh.position.x, mesh.position.z, Math.round(-mesh.rotation.z * 1800 / Math.PI)];
  });
  assert.deepEqual(pose, [1.25, -.42, 375]);
  await click('#btn-undo');
  await click(toggle);
  await file.evaluate(input => input.addEventListener('change', () => {
    window.qa.blocked = document.querySelector('#underlay-apply').disabled && document.querySelector('#underlay-content').inert;
  }, { once: true }));
  await rejectInvalidImage();
  assert.ok(await page.evaluate(() => window.qa.blocked), 'cannot apply the stale drawing during replacement');
  assert.ok(await page.isEnabled('#underlay-apply'), 'failed replacement preserves existing calibration');
  await click('#underlay-rotate');
  await click('#underlay-visible');
  await click('#underlay-apply');
  await underlay(false);
  await click(toggle);
  await click('#underlay-visible');
  await click('#underlay-apply');
  await underlay(true);
  assert.equal(await page.evaluate(() => window.qa.layer().geometry.parameters.width), details.height);
  await click('#btn-view-3d');
  await underlay(false);
  await click('#btn-view-plan');
  await page.waitForFunction(() => !window.qa.state.viewTweening && window.qa.state.viewMode === 'plan');
  await underlay(true);
  await click('#btn-edit-toggle');
  await underlay(false);
  await click('#btn-edit-toggle');
  await underlay(true);
  for (const id of ['2F', '1F']) {
    await page.evaluate(id => window.qa.floors.switchToFloor(id), id);
    await page.waitForFunction(() => window.qa.floors.isFloorSceneReady());
    await underlay(id === '1F');
  }
  if (touch) {
    await page.evaluate(() => window.qa.floors.applyLayout(window.qa.floors.serializeLayout()));
  } else {
    await click(toggle);
    await click('#underlay-remove');
  }
  await underlay(false);
  assert.deepEqual(uploads, []);
  assert.deepEqual(errors, []);
}

test('local plan underlay: calibration, visibility, picking, floor and layout isolation', async t => {
  await mkdir(output, { recursive: true });
  console.log('Plan underlay screenshots:', output);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const filter = process.argv.find(arg => arg.startsWith('--viewport='))?.split('=')[1];
  if (filter) assert.ok([1440, 768, 1024].includes(Number(filter)), 'expected --viewport=1440, --viewport=768 or --viewport=1024');
  for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [1024, 768, true]]) {
    if (filter && Number(filter) !== width) continue;
    await t.test(width + 'x' + height, child => exercise(child, browser, width, height, touch));
  }
});
