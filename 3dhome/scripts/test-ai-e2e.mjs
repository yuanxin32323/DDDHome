/** Real app/backend + fake vision provider. All layouts and images are synthetic. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { chromium } from 'playwright';
import { recognitionFixture, floorPlanPdf } from './ai-fixtures.mjs';
import { clickEditor } from './editor-ui-helpers.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const temp = await mkdtemp(path.join(tmpdir(), '3dhome-ai-e2e-'));
const output = process.argv.includes('--temp-output') ? await mkdtemp(path.join(tmpdir(), '3dhome-ai-artifacts-'))
  : path.join(root, 'docs', 'verification', `ai-modeling-${Date.now()}`);
await mkdir(output, { recursive: true });
const providerRequests = [], rounds = [], errors = [];
let hold = null, areaCase = 'named', releaseProvider = null, browser, app;
const provider = createServer(async (req, res) => {
  providerRequests.push(req.url);
  if (req.method === 'GET' && req.url === '/gateway/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'fixture-vision' }] })); return;
  }
  if (req.url !== '/gateway/v1/chat/completions') { res.writeHead(404).end(); return; }
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(body.model, 'fixture-vision'); assert.equal(body.stream, true);
  assert.equal(req.headers.authorization, 'Bearer fixture-ai-key');
  const content = body.messages[0].content;
  const png = Buffer.from(content[1].image_url.url.split(',')[1], 'base64');
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  let result;
  if (content[0].text.includes('two-color rectangle')) {
    const compressed = []; let offset = 8;
    while (offset < png.length) { const length = png.readUInt32BE(offset); if (png.subarray(offset + 4, offset + 8).toString() === 'IDAT') compressed.push(png.subarray(offset + 8, offset + 8 + length)); offset += length + 12; }
    const raw = inflateSync(Buffer.concat(compressed));
    const names = { '240,20,20': 'red', '20,40,240': 'blue', '20,200,30': 'green', '245,220,20': 'yellow' };
    result = { colors: [names[[...raw.subarray(1, 4)].join(',')], names[[...raw.subarray(97, 100)].join(',')]] };
  } else {
    const round = content[0].text.startsWith('STRUCTURE ONLY') ? 'structure' : 'furniture';
    rounds.push(round);
    const plan = recognitionFixture(width, height);
    if (round === 'structure') {
      result = { ...plan, furniture: [] };
      if (areaCase === 'unnamed') { result.rooms = []; result.dimensions = []; }
      if (areaCase === 'ambiguous') result.rooms.push({ id: 'second-label', name: '餐厅', x: width * .65, y: height * .65 });
      if (areaCase === 'named') result.rooms.push({ id: 'fixture-label', name: '岛台', x: width * .67, y: height * .55 });
      if (areaCase === 'broken') {
        result.walls.pop();
        result.walls.push({ id: 'stub', x1: 100, y1: 180, x2: 104, y2: 180 });
        result.openings.push({ ...result.openings[0], id: 'overlap' });
      }
    } else {
      assert.match(content[0].text, /^FURNITURE ONLY/);
      result = { version: 1, furniture: [...plan.furniture] };
      result.furniture.push({ id: 'cabinet', type: 'wardrobe', name: '测试衣柜',
        x: width * .75, y: height * .825, width: width / 6, depth: height * .075, rotation: 0 });
      for (const [i, name] of ['吧椅', '吧椅', '自砌浴缸'].entries()) {
        result.furniture.push({ id: 'unknown-' + i, type: 'unknown', name, x: width * (.6 + i * .09), y: height * .68,
          width: width * .05, depth: height * .075, rotation: 0 });
      }
    }
    if (hold === round) await new Promise(resolve => { releaseProvider = resolve; });
  }
  if (!res.destroyed) {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const json = JSON.stringify(result);
    for (let i = 0; i < json.length; i += 256) {
      res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: json.slice(i,i+256) } }] }) + '\n\n');
    }
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  }
});
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
const providerUrl = `http://127.0.0.1:${provider.address().port}/gateway/v1`;
const reserve = createServer(); await new Promise(r => reserve.listen(0, '127.0.0.1', r));
const port = reserve.address().port; await new Promise(r => reserve.close(r));
const base = `http://127.0.0.1:${port}/`;
const latestJob = async () => (await (await fetch(base + 'api/ai/jobs/latest')).json()).job;
async function assertNoBrowserData(page) {
  assert.deepEqual(await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]), [],
    'the app must not persist settings, tasks, drafts or layout in browser storage');
}

async function open(page) {
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  if (!await page.locator('body').evaluate(el => el.classList.contains('edit-mode'))) await page.locator('#btn-edit-toggle').click();
  await page.locator('#btn-ai-modeling').click();
  await page.locator('#ai-modeling-dialog').waitFor({ state: 'visible' });
}
async function imageFile(page, { framed = false, dimensioned = true } = {}) {
  const data = await page.evaluate(({ framed, dimensioned }) => {
    const canvas = document.createElement('canvas'); canvas.width = framed ? 1000 : 600; canvas.height = framed ? 720 : 400;
    const c = canvas.getContext('2d'); c.fillStyle = '#f6f7f4'; c.fillRect(0, 0, canvas.width, canvas.height);
    if (framed) {
      c.strokeRect(15, 15, 970, 690); c.fillStyle = '#111'; c.font = '20px sans-serif'; c.fillText('平面布置图', 450, 675);
      c.translate(200, 160);
    }
    c.strokeStyle = '#1d242c'; c.lineWidth = 6; c.strokeRect(50, 50, 500, 300); c.lineWidth = 2; c.strokeRect(130, 225, 100, 50);
    c.fillStyle = '#1d242c'; c.font = '18px sans-serif';
    if (dimensioned) c.fillText('10.00 m', 260, 30);
    c.fillText('Synthetic plan', 225, 200);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { framed, dimensioned });
  return { name: 'synthetic-plan.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

const viewButton = (page, name) => page.locator(`#ai-view-tabs button[data-view="${name}"]`);
async function checkPreview(page, direction) {
  assert.equal(await page.locator('#ai-preview-failure').isVisible(), false, '3D render is not obscured by the fallback');
  const canvas = page.locator('#ai-preview-canvas');
  // Sample the composited canvas (WebGL does not preserve its drawing buffer).
  // A visible panel or a correctly-sized blank canvas alone is not a preview.
  let sample;
  for (let attempt = 0; attempt < 5; attempt++) {
    const data = await canvas.screenshot({ type: 'png' });
    sample = await page.evaluate(async base64 => {
      const image = new Image(); image.src = 'data:image/png;base64,' + base64; await image.decode();
      const sample = document.createElement('canvas'); sample.width = 100; sample.height = 80;
      const ctx = sample.getContext('2d'); ctx.drawImage(image, 0, 0, 100, 80);
      const rgba = ctx.getImageData(0, 0, 100, 80).data;
      let different = 0, clipped = 0, left = 100, right = 0, top = 80, bottom = 0;
      // Ignore possible corner rounding; compare against a point just inside.
      const bg = 4 * (100 * 4 + 4);
      for (let y = 0; y < 80; y++) for (let x = 0; x < 100; x++) {
        const i = 4 * (y * 100 + x);
        if (Math.abs(rgba[i] - rgba[bg]) + Math.abs(rgba[i+1] - rgba[bg+1]) + Math.abs(rgba[i+2] - rgba[bg+2]) < 55) continue;
        different++;
        left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        if (((x === 0 || x === 99) && y > 5 && y < 74) || ((y === 0 || y === 79) && x > 5 && x < 94)) clipped++;
      }
      // The rectangular fixture nearly fills its own bounding box only when viewed from above.
      return { different, clipped, fill: different / ((right - left + 1) * (bottom - top + 1)) };
    }, data.toString('base64'));
    const expected = direction === 'top' ? sample.fill > .9 : direction === 'angled' ? sample.fill < .9 : true;
    if (expected && sample.different > 80 && !sample.clipped) return;
  }
  assert.fail('3D preview is empty, clipped or incorrectly framed: ' + JSON.stringify({ direction, ...sample }));
}

async function checkFurnitureReview(page) {
  const counts = () => page.locator('#ai-counts strong').allTextContents();
  const summary = page.locator('#ai-unmatched summary');
  const actual = () => page.locator('#ai-plan-svg [data-kind="furniture"]').count();
  assert.deepEqual(await counts(), ['4', '1', '1', '2']);
  assert.equal(await actual(), 2, 'unmatched furniture is excluded from the corrected image too');
  assert.equal(await page.locator('#ai-apply').isEnabled(), true);
  assert.match(await summary.textContent(), /3 件/);
  await summary.click();
  assert.equal(await page.locator('#ai-matches .ai-match').count(), 2);
  const group = page.locator('#ai-matches .ai-match').filter({ hasText: '吧椅 × 2' });
  await group.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'batch-match-1440.png'), fullPage: true });
  await group.locator('button').click();
  assert.equal(await page.locator('#ai-inspector h3').textContent(), '家具');
  assert.equal(await page.locator('#ai-plan-svg [data-id="unknown-0"]').count(), 1, 'one skipped item can be located for review');
  const widthField = page.locator('#ai-inspector [data-field="width"]');
  const initialWidth = await widthField.inputValue();
  await widthField.fill(''); await widthField.blur();
  assert.equal(await widthField.inputValue(), initialWidth, 'a blank intermediate value cannot corrupt the skipped item or draft');
  await page.locator('#ai-unselect').click();
  assert.equal(await actual(), 2);
  await group.locator('select').selectOption('officeChair');
  assert.equal(await actual(), 4);
  assert.match(await summary.textContent(), /1 件/);
  assert.deepEqual(await counts(), ['4', '1', '1', '4']);
  await page.locator('#ai-draft-undo').click();
  assert.match(await summary.textContent(), /3 件/);
  assert.equal(await actual(), 2, 'undo restores both unmatched chairs in a single operation');
  await page.locator('#ai-draft-redo').click();
  assert.equal(await actual(), 4);
  await page.locator('#ai-draft-undo').click();
  await page.locator('#ai-include-furniture').uncheck();
  assert.equal(await actual(), 0);
  assert.deepEqual(await counts(), ['4', '1', '1', '0']);
  assert.equal(await page.locator('#ai-apply').isEnabled(), true);
  await page.locator('#ai-include-furniture').check();
  assert.equal(await actual(), 2);
  const label = page.locator('#ai-plan-svg [data-id="fixture-label"]');
  assert.equal(await label.count(), 0, 'island label should not compete with the room');
  await page.locator('#ai-auto-repair').uncheck();
  assert.equal(await label.count(), 1, 'raw label is still available');
  await page.locator('#ai-auto-repair').check();
  assert.equal(await label.count(), 0);
  await page.locator('#ai-original').click();
  assert.equal(await page.locator('#ai-plan-svg [data-kind]').count(), 0);
  await page.locator('#ai-original').click();
  assert.equal(await actual(), 2);

  const cabinet = page.locator('#ai-plan-svg [data-id="cabinet"]');
  const front = () => cabinet.locator('.ai-front-arrow').getAttribute('data-front-angle');
  assert.equal(await front(), '270');
  await page.locator('#ai-auto-orient').uncheck();
  assert.equal(await front(), '0');
  assert.match(await page.locator('#ai-facing-notes').textContent(), /宽深/);
  await page.locator('#ai-auto-orient').check();
  await cabinet.press('Enter');
  assert.match(await page.locator('#ai-facing-state').textContent(), /朝上/);
  const read = key => page.locator('#ai-inspector [data-field="' + key + '"]').inputValue().then(Number);
  assert.ok(await read('depth') > await read('width') * 2, 'model Z is the corrected door width');
  await page.locator('#ai-inspector [data-field="type"]').selectOption('counter');
  assert.equal(await front(), '270', 'changing the model retains the front');
  assert.ok(await read('width') > await read('depth') * 2, 'model X is the new door width');
  await page.locator('#ai-draft-undo').click();
  await cabinet.press('Enter');
  await page.locator('#ai-flip-facing').click();
  assert.equal(await front(), '90');
  assert.match(await page.locator('#ai-selection-warning').textContent(), /正面紧邻/);
  await page.locator('#ai-draft-undo').click();
  assert.equal(await front(), '270');
  await page.locator('#ai-draft-redo').click();
  assert.equal(await front(), '90');
  await page.locator('#ai-facing-notes summary').click();
  await page.locator('#ai-facing-notes button').first().click();
  assert.match(await page.locator('#ai-facing-state').textContent(), /手动固定/);
  await page.screenshot({ path: path.join(output, 'facing-warning-1440.png'), fullPage: true });
  await page.locator('#ai-unselect').click();
  await page.locator('#ai-plan-fit').click();
}

try {
  app = spawn(process.execPath, ['server.mjs'], { cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: temp, DB_PATH: path.join(temp, 'home.sqlite'), APP_PASSWORD: '', APP_FAMILY_PASSWORD: '', FAMILY_HA_TOKEN: '', ADDON_INGRESS: '0' } });
  app.stderr.on('data', data => errors.push(data.toString()));
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (app.exitCode !== null) throw new Error('Isolated app exited');
    try { ready = (await fetch(base + 'api/health')).ok; } catch {}
    if (ready) break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(ready);
  assert.ok((await fetch(base + 'api/preferences', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guided: true })
  })).ok);
  browser = await chromium.launch({ headless: true, args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
  const selected = process.argv.find(v => v.startsWith('--viewport='))?.split('=')[1];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
    if (selected && selected !== String(viewport.width)) continue;
    areaCase = viewport.width === 1440 ? 'named' : viewport.width === 1024 ? 'ambiguous' : 'unnamed';
    const context = await browser.newContext({ viewport, hasTouch: viewport.width !== 1440 });
    const page = await context.newPage(), pageErrors = [], responses = [];
    let expectedNetworkAbort = false;
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    page.on('console', item => { if (item.type() === 'error' && !(expectedNetworkAbort && item.text().includes('ERR_FAILED'))) pageErrors.push(item.text()); });
    page.on('requestfailed', request => { if (request.failure()?.errorText !== 'net::ERR_ABORTED' && !(expectedNetworkAbort && /\/(apply|draft)$/.test(request.url()))) pageErrors.push(`${new URL(request.url()).pathname}: ${request.failure()?.errorText}`); });
    page.on('response', async response => { if (response.url().endsWith('/api/ai/settings')) try { responses.push(await response.text()); } catch {} });
    await page.route('**/*', route => { const url = new URL(route.request().url()); return url.hostname === '127.0.0.1' ? route.continue() : route.abort(); });
    try {
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
      await page.locator('#btn-edit-toggle').click();
      const before = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
      await open(page);
      await page.locator('[data-ai-step="1"]').click();
      const recommendation = page.locator('#ai-model-recommendation');
      assert.ok(await recommendation.isVisible());
      assert.equal(await recommendation.innerText(), '推荐模型：GPT-6.3 > Kimi 3.2 > DeepSeek');
      assert.equal(await page.getByLabel('模型 ID', { exact: true }).getAttribute('aria-describedby'), 'ai-model-recommendation');
      await page.locator('#ai-base-url').fill(providerUrl);
      await page.locator('#ai-api-key').fill('fixture-ai-key');
      await page.locator('#ai-model').fill('fixture-vision');
      await page.locator('#ai-fetch-models').click();
      await page.waitForFunction(() => document.querySelectorAll('#ai-models option').length === 1);
      assert.equal(await page.locator('#ai-model').inputValue(), 'fixture-vision');
      assert.ok(await recommendation.isVisible());
      assert.equal(await page.locator('#ai-api-key').inputValue(), '');
      if (viewport.width === 1440) {
        await page.locator('#ai-test').click();
        await page.waitForFunction(() => document.getElementById('ai-settings-state').textContent.includes('测试通过'));
      }
      await page.locator('#ai-next').click();
      const structureOnly = viewport.width === 768;
      const earlyExit = viewport.width === 1024;
      const pngFile = await imageFile(page, { dimensioned: !structureOnly });
      assert.equal(await page.locator('[name="ai-target"]:checked').inputValue(), 'layered');
      if (structureOnly) await page.locator('.ai-targets label').filter({ hasText: '仅户型结构' }).click();
      if (viewport.width === 1440) {
        await page.locator('#ai-file').setInputFiles(await imageFile(page, { framed: true }));
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        assert.match(await page.locator('#ai-image-info').textContent(), /已自动裁切/);
        await page.screenshot({ path: path.join(output, 'auto-crop-1440.png'), fullPage: true });
        await page.locator('#ai-crop-reset').click();
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        assert.match(await page.locator('#ai-image-info').textContent(), /完整图纸.*1000 × 720/);
      }
      if (viewport.width === 1024) {
        await page.locator('#ai-file').setInputFiles({ name: 'disposable.pdf', mimeType: 'application/pdf', buffer: floorPlanPdf() });
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        assert.equal(await page.locator('#ai-upload-label').textContent(), '替换图纸');
        const chooser = page.waitForEvent('filechooser');
        await page.locator('[data-ai-step="2"]').click();
        await (await chooser).setFiles(pngFile);
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        assert.match(await page.locator('#ai-image-info').textContent(), /600 × 400/, 'replacing a PDF releases its worker without breaking upload');
        await page.locator('#ai-file').setInputFiles({ name: 'synthetic-two-pages.pdf', mimeType: 'application/pdf', buffer: floorPlanPdf() });
        await page.locator('#ai-pdf-page').waitFor({ state: 'visible' });
        await page.locator('#ai-pdf-page').selectOption('2');
        await page.waitForFunction(() => !document.getElementById('ai-pdf-page').disabled);
        await page.locator('#ai-pdf-page').selectOption('1');
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        assert.match(await page.locator('#ai-image-info').textContent(), /1800 × 1200/);
      } else {
        await page.locator('#ai-file').setInputFiles(pngFile);
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        if (viewport.width === 1440) {
          await page.locator('#ai-rotate').click(); assert.match(await page.locator('#ai-image-info').textContent(), /400 × 600/);
          for (let i = 0; i < 3; i++) await page.locator('#ai-rotate').click();
          await page.locator('#ai-crop-select').click();
          assert.equal(await page.locator('#ai-generate').isDisabled(), true);
          await page.locator('#ai-crop-box summary').click();
          await page.locator('#ai-crop-right').fill('95');
          await page.locator('#ai-plan-pan').click();
          assert.equal(await page.locator('#ai-generate').isDisabled(), true, 'pan cannot bypass an unconfirmed crop');
          await page.locator('[data-ai-step="1"]').click();
          assert.equal(await page.locator('#ai-upload-label').textContent(), '返回图纸');
          await page.locator('[data-ai-step="2"]').click();
          assert.equal(await page.locator('#ai-generate').isDisabled(), true, 'opening settings cannot bypass a pending crop');
          await page.locator('#ai-crop-apply').click();
          await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
          assert.match(await page.locator('#ai-image-info').textContent(), /手动裁切.*570 × 400/);
          await page.locator('#ai-crop-reset').click();
          await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
          assert.match(await page.locator('#ai-image-info').textContent(), /完整图纸.*600 × 400/);
          await page.locator('[data-ai-step="1"]').click();
          await page.locator('#ai-model').fill('unsaved-model');
          await page.locator('[data-ai-step="2"]').click();
          assert.ok(await page.locator('#ai-generate').isDisabled());
          await page.locator('[data-ai-step="1"]').click();
          await page.locator('#ai-reload-settings').click();
          await page.locator('[data-ai-step="2"]').click();
          assert.ok(await page.locator('#ai-generate').isEnabled());
        }
      }
      // View changes must not resample the source or alter image coordinates.
      const fullView = await page.locator('#ai-plan-svg').getAttribute('viewBox');
      await page.locator('#ai-plan-zoom-in').click();
      assert.equal(await page.locator('#ai-plan-zoom').textContent(), '125%');
      const zoomed = await page.locator('#ai-plan-svg').getAttribute('viewBox');
      assert.notEqual(zoomed, fullView);
      await page.locator('#ai-plan-pan').click();
      const svgBox = await page.locator('#ai-plan-svg').boundingBox();
      await page.mouse.move(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2);
      await page.mouse.down(); await page.mouse.move(svgBox.x + svgBox.width / 2 + 40, svgBox.y + svgBox.height / 2 + 20); await page.mouse.up();
      assert.notEqual(await page.locator('#ai-plan-svg').getAttribute('viewBox'), zoomed, 'pan moves the view without moving model data');
      await page.locator('#ai-plan-pan').click();
      await page.locator('#ai-plan-fit').click();
      assert.equal(await page.locator('#ai-plan-svg').getAttribute('viewBox'), fullView);
      const firstRound = rounds.length;
      hold = 'structure'; releaseProvider = null;
      await page.locator('#ai-generate').click();
      await page.waitForFunction(() => document.querySelector('#ai-log-lines')?.textContent.includes('发送'));
      for (let attempt = 0; attempt < 100 && !releaseProvider; attempt++) await new Promise(r => setTimeout(r, 50));
      assert.ok(releaseProvider, 'provider is waiting while recognition logs are visible');
      assert.equal(await page.locator('#ai-progress').isVisible(), true);
      assert.equal(await page.locator('#ai-skip').isVisible(), false, 'cannot skip a pending structure');
      await page.screenshot({ path: path.join(output, `recognizing-${viewport.width}.png`), fullPage: true });
      hold = earlyExit ? 'furniture' : null;
      releaseProvider(); releaseProvider = null;
      if (earlyExit) {
        await page.locator('#ai-skip').waitFor({ state: 'visible' });
        const partial = await latestJob();
        assert.equal(partial.status, 'running'); assert.equal(partial.recognition.walls.length, 4);
        assert.equal(await page.locator('#ai-plan-svg [data-kind="walls"]').count(), 4);
        await page.screenshot({ path: path.join(output, 'structure-ready-1024.png'), fullPage: true });
        await page.locator('#ai-skip').click();
        await page.locator('#ai-review').waitFor({ state: 'visible' });
        hold = null; releaseProvider(); releaseProvider = null;
        assert.deepEqual((await latestJob()).recognition, partial.recognition);
      }
      await page.waitForFunction(() => document.getElementById('ai-modeling-dialog').dataset.step === '3', { timeout: 30000 });
      assert.deepEqual(rounds.slice(firstRound), structureOnly ? ['structure'] : ['structure', 'furniture']);
      const readyJob = await latestJob();
      assert.equal(readyJob.mode, structureOnly ? 'structure' : 'layered');
      assert.equal(readyJob.recognition.furniture.length, structureOnly || earlyExit ? 0 : 5);
      assert.equal(await page.locator('#ai-log-panel').evaluate(el => el.open), false);
      assert.match(await page.locator('#ai-log-lines').textContent(), /完成|就绪/);
      assert.ok(!/fixture-ai-key|data:image|127\.0\.0\.1/.test(await page.locator('#ai-log-lines').textContent()), 'logs contain no credential, image or service URL');
      assert.equal(await page.locator('#ai-apply').isDisabled(), true, 'uncalibrated result cannot be applied');
      const draftOnly = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
      assert.deepEqual(draftOnly, before, 'AI preview does not touch the real layout');
      await page.screenshot({ path: path.join(output, `scale-${viewport.width}.png`), fullPage: true });
      if (viewport.width === 1440) {
        const plan = page.locator('#ai-plan-svg');
        const marks = plan.locator('path.ai-cal-mark');
        assert.equal(await marks.count(), 2);
        assert.equal(await plan.locator('circle').count(), 0);
        assert.ok(await page.locator('#ai-cal-snap').isChecked());
        // Measure the path itself, not Playwright's clickable box (includes stroke).
        const measure = () => marks.first().evaluate(el => el.getBBox().width * el.getScreenCTM().a);
        const size = await measure();
        assert.ok(Math.abs(size - 16) < .1, `cross spans ${size}px`);
        await page.locator('#ai-plan-zoom-in').click();
        assert.ok(Math.abs(await measure() - size) < .1, 'zoom must not enlarge the cross');
        await page.locator('#ai-plan-fit').click();
        await page.locator('#ai-pick-calibration').click();
        const targets = await plan.evaluate(svg => [50, 550].map(x => {
          const p = new DOMPoint(x, 50).matrixTransform(svg.getScreenCTM());
          return { x: p.x + 4, y: p.y + 3 };
        }));
        await page.mouse.move(targets[0].x, targets[0].y);
        assert.equal(await plan.locator('.ai-cal-guide').getAttribute('visibility'), 'visible');
        for (const { x, y } of targets) await page.mouse.click(x, y);
        assert.equal(await page.locator('#ai-cal-ax').inputValue(), '8.33');
        assert.equal(await page.locator('#ai-cal-bx').inputValue(), '91.67');
        assert.equal(await page.locator('#ai-cal-by').inputValue(), '12.50');
      }
      if (viewport.width !== 1440) {
        const plan = page.locator('#ai-plan-svg');
        await plan.scrollIntoViewIfNeeded();
        const box = await plan.boundingBox(), cdp = await context.newCDPSession(page);
        const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 35, y: cy, id: 1 }, { x: cx + 35, y: cy, id: 2 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 55, y: cy + 8, id: 1 }, { x: cx + 55, y: cy + 8, id: 2 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        assert.notEqual(await page.locator('#ai-plan-zoom').textContent(), '100%', 'tablet two-finger gesture zooms drawing');
        await page.locator('#ai-plan-fit').click();
        await page.locator('#ai-plan-zoom-in').click();
        await page.locator('#ai-pick-calibration').click();
        await plan.scrollIntoViewIfNeeded();
        const points = await plan.evaluate(svg => {
          const image = svg.querySelector('image');
          return [.25, .75].map(fraction => {
            const point = svg.createSVGPoint(); point.x = Number(image.getAttribute('width')) * fraction; point.y = Number(image.getAttribute('height')) / 2;
            const screen = point.matrixTransform(svg.getScreenCTM()); return { x: screen.x, y: screen.y };
          });
        });
        for (const point of points) await page.mouse.click(point.x, point.y);
        assert.ok(Math.abs(Number(await page.locator('#ai-cal-ax').inputValue()) - 25) < .5);
        assert.ok(Math.abs(Number(await page.locator('#ai-cal-bx').inputValue()) - 75) < .5, 'calibration uses original image coordinates after zoom');
        await page.locator('#ai-plan-fit').click();
      }
      if (structureOnly) {
        assert.equal(await page.locator('#ai-dimension-row').isVisible(), false);
        await page.locator('#ai-cal-length').fill('6');
        await page.locator('#ai-confirm-calibration').click();
      } else {
        await page.locator('#ai-dimension').selectOption('0');
        await page.locator('#ai-use-dimension').click();
      }
      await page.waitForFunction(() => !document.getElementById('ai-apply').disabled);
      assert.equal(await page.locator('#ai-stage').getAttribute('data-view'), 'model');
      await checkPreview(page);
      if (structureOnly || earlyExit) assert.equal(await page.locator('#ai-furniture-row').isVisible(), false);
      if (viewport.width === 1440) {
        await viewButton(page, 'plan').click();
        const plan = page.locator('#ai-plan-svg');
        assert.equal(await page.locator('#ai-plan-pan').getAttribute('aria-pressed'), 'true');
        const startView = await plan.getAttribute('viewBox');
        const room = await plan.locator('[data-kind="rooms"]').first().boundingBox();
        await page.mouse.move(room.x + room.width / 2, room.y + room.height / 2);
        await page.mouse.down(); await page.mouse.move(room.x + 60, room.y + 45); await page.mouse.up();
        assert.notEqual(await plan.getAttribute('viewBox'), startView);
        assert.equal(await page.locator('#ai-inspector').isVisible(), false, 'dragging a label pans instead of selecting it');
        await page.locator('#ai-plan-fit').click();
        await plan.hover(); await page.mouse.wheel(0, -300);
        await page.waitForFunction(() => document.getElementById('ai-plan-zoom').textContent !== '100%');
        const zoomView = await plan.getAttribute('viewBox');
        await page.locator('#ai-floor-name').fill('缩放保留检查');
        assert.equal(await plan.getAttribute('viewBox'), zoomView, 'inspector redraw preserves drawing zoom');
        await page.locator('#ai-plan-fit').click();
        await page.locator('#ai-recalibrate').click();
        assert.equal(await page.locator('#ai-confirm-calibration').isDisabled(), true);
        await page.locator('#ai-draft-undo').click();
        assert.ok(await page.locator('#ai-apply').isEnabled());
        await page.locator('#ai-plan-svg [data-kind="rooms"]').first().click();
        assert.ok(await page.locator('#ai-inspector').isVisible(), 'undoing calibration restores object selection');
        await page.locator('#ai-unselect').click();
        await page.locator('#ai-recalibrate').click();
        await page.locator('#ai-dimension').selectOption('0');
        await page.locator('#ai-cal-length').fill('11');
        assert.equal(await page.locator('#ai-apply').isDisabled(), true, 'changed calibration must be reconfirmed');
        await page.locator('#ai-cal-length').fill('10'); await page.locator('#ai-confirm-calibration').click();
        await viewButton(page, 'plan').click();
        await checkFurnitureReview(page);
      }
      await page.locator('#ai-floor-name').fill(`AI 验收 ${viewport.width}`);
      const taskId = (await latestJob()).id;
      if (viewport.width === 1440) {
        await page.locator('#ai-plan-svg [data-kind="rooms"]').press('Enter');
        assert.equal(await page.locator('#ai-inspector h3').textContent(), '区域');
        await page.waitForFunction(() => document.getElementById('ai-draft-save').textContent === '草稿已保存到本地项目');
        const saved = await latestJob();
        expectedNetworkAbort = true;
        await page.route(`**/api/ai/jobs/${taskId}/draft`, route => route.abort('failed'), { times: 1 });
        await page.locator('#ai-inspector [data-field="name"]').fill('已校正的区域');
        await page.locator('#ai-draft-retry').waitFor({ state: 'visible' });
        assert.match(await page.locator('#ai-draft-save').textContent(), /仅在当前页面/);
        assert.equal((await latestJob()).draftRevision, saved.draftRevision);
        await assertNoBrowserData(page);
        expectedNetworkAbort = false;
        await page.locator('#ai-draft-retry').click();
        await page.waitForFunction(() => document.getElementById('ai-draft-save').textContent === '草稿已保存到本地项目');
        const corrected = await latestJob();
        assert.equal(corrected.draft.recognition.rooms[0].name, '已校正的区域');
        assert.equal(corrected.draft.autoRepair, true);
        assert.equal(corrected.draft.autoOrient, true);
        assert.equal(corrected.draft.recognition.furniture.find(f => f.id === 'cabinet').facingLocked, true);
        assert.equal(corrected.draft.includeFurniture, true);
        assert.equal(corrected.draft.recognition.furniture.filter(v => v.type === 'unknown').length, 3);
        await page.locator('#ai-unselect').click();
        await assertNoBrowserData(page);
        await page.reload({ waitUntil: 'domcontentloaded' }); await open(page);
        await page.waitForFunction(() => document.getElementById('ai-modeling-dialog').dataset.step === '3');
        assert.equal(await page.locator('#ai-floor-name').inputValue(), 'AI 验收 1440');
        assert.deepEqual(await latestJob(), corrected, 'restoring from SQLite does not write the draft again');
        await viewButton(page, 'plan').click();
        assert.ok((await page.locator('#ai-plan-svg').textContent()).includes('已校正的区域'));
        const cabinet = page.locator('#ai-plan-svg [data-id="cabinet"]');
        await cabinet.press('Enter');
        assert.equal(await cabinet.locator('.ai-front-arrow').getAttribute('data-front-angle'), '90');
        await page.locator('#ai-reset-facing').click();
        assert.equal(await cabinet.locator('.ai-front-arrow').getAttribute('data-front-angle'), '270');
        assert.ok(await page.locator('#ai-reset-facing').isDisabled());
        await page.locator('#ai-unselect').click();
      }
      await viewButton(page, 'compare').click();
      assert.equal(await page.locator('#ai-plan-panel').isVisible(), true);
      assert.equal(await page.locator('#ai-preview-panel').isVisible(), true);
      await checkPreview(page);
      await page.screenshot({ path: path.join(output, `compare-${viewport.width}.png`), fullPage: true });
      await page.locator('#ai-top-view').click();
      await checkPreview(page, 'top');
      await page.screenshot({ path: path.join(output, `top-${viewport.width}.png`), fullPage: true });
      await page.locator('#ai-reset-preview').click();
      await checkPreview(page, 'angled');
      await viewButton(page, 'model').click();
      await page.locator('#ai-preview-canvas').scrollIntoViewIfNeeded();
      await checkPreview(page);
      await page.screenshot({ path: path.join(output, `review-${viewport.width}.png`), fullPage: true });
      const bounds = await page.locator('#ai-modeling-dialog').boundingBox();
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1);
      const action = await page.locator('#ai-apply').boundingBox();
      assert.ok(action.y >= 0 && action.y + action.height <= viewport.height);
      const beforeApply = await page.evaluate(async () => JSON.parse(JSON.stringify((await import('./js/floors.js')).serializeLayout())));
      const applyWrites = [];
      page.on('request', request => { if (request.method() === 'PUT' && request.url().endsWith('/api/layout')) applyWrites.push(request.url()); });
      if (viewport.width === 1440) {
        let legacyApplyCalls = 0;
        const countLegacyApply = request => { if (request.url().endsWith(`/jobs/${taskId}/apply`)) legacyApplyCalls++; };
        page.on('request', countLegacyApply);
        await page.route(`**/api/ai/jobs/${taskId}`, async route => {
          const response = await route.fetch(), body = await response.json(); delete body.supportsCurrentLayout;
          await route.fulfill({ response, json: body });
        }, { times: 1 });
        await page.locator('#ai-apply').click();
        await page.waitForFunction(() => document.getElementById('ai-status').textContent.includes('旧版本'));
        assert.equal(legacyApplyCalls, 0, 'new client does not silently drop unsaved edits through an old backend');
        assert.equal(await page.evaluate(async () => (await import('./js/storage.js')).hasPendingAiAppend()), false);
        page.off('request', countLegacyApply);
        expectedNetworkAbort = true;
        await page.route('**/api/ai/jobs/*/apply', async route => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
        await page.locator('#ai-apply').click();
        await page.waitForFunction(() => document.getElementById('ai-apply').textContent === '确认新建结果' && !document.getElementById('ai-apply').disabled);
        assert.equal(await page.evaluate(async () => (await import('./js/storage.js')).hasPendingAiAppend()), true);
        await page.evaluate(async () => (await import('./js/floors.js')).silentSave());
        const committed = await fetch(base + 'api/layout').then(r => r.json());
        assert.equal(committed.floors.length, beforeApply.floors.length + 1, 'lost response cannot let autosave erase the committed floor');
        await page.locator('#ai-close').click();
        assert.equal(await page.locator('#ai-modeling-dialog').isVisible(), true, 'uncertain commit remains recoverable');
        expectedNetworkAbort = false;
      }
      await page.locator('#ai-apply').click();
      await page.locator('#ai-modeling-dialog').waitFor({ state: 'hidden', timeout: 30000 });
      assert.equal(await latestJob(), null, 'applied tasks must not return as pending drafts');
      await assertNoBrowserData(page);
      assert.equal(applyWrites.length, 0, 'append saves the page and new floor in one transaction without a separate layout PUT');
      const after = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
      assert.equal(after.floors.length, before.floors.length + 1);
      assert.deepEqual(JSON.parse(JSON.stringify(after.floors.filter(f => beforeApply.floors.some(old => old.id === f.id)))), beforeApply.floors, 'AI append preserves the current persisted fields of every existing floor');
      const created = after.floors.find(f => f.id === after.activeFloorId);
      assert.equal(created.name, `AI 验收 ${viewport.width}`);
      assert.equal(created.furniture.length, structureOnly || earlyExit ? 0 : 2, 'only matched models reach the real floor');
      assert.equal(created.walls.length, 4);
      assert.equal(created.windows.length, 1);
      assert.ok(!Object.hasOwn(created, 'rooms'));
      const names = { named: ['已校正的区域'], ambiguous: ['测试客厅', '餐厅'], unnamed: ['区域 1'] };
      assert.deepEqual(created.zones.map(zone => zone.name), names[areaCase]);
      for (const zone of created.zones) {
        assert.equal(zone.points.length, areaCase === 'ambiguous' ? 0 : 4);
        assert.match(zone.id, /^zone-\d+$/);
        assert.ok(!Object.hasOwn(zone, 'fromWalls'));
      }
      const duplicate = await fetch(base + `api/ai/jobs/${taskId}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.json());
      assert.equal(duplicate.alreadyApplied, true);
      assert.equal(duplicate.layout.floors.length, after.floors.length);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#boot-loader').waitFor({ state: 'hidden' });
      const reloaded = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
      assert.equal(reloaded.floors.length, after.floors.length);
      assert.equal(reloaded.floors.find(f => f.id === after.activeFloorId).doors.length, 1);
      assert.deepEqual(reloaded.floors.find(f => f.id === after.activeFloorId).zones, created.zones);
      if (viewport.width === 1440) {
        const cupboard = reloaded.floors.find(f => f.id === after.activeFloorId).furniture.find(f => f.type === 'wardrobe');
        assert.ok(Math.abs(Math.sin(cupboard.rotY) - 1) < .0001, 'the restored cabinet still faces up after applying and reloading');
        await page.locator('#btn-edit-toggle').click();
        await page.evaluate(async id => {
          const { entities } = await import('./js/scene.js');
          (await import('./js/editor.js')).selectEntity(entities.get(id));
        }, cupboard.id);
        const orientation = () => page.locator('#ep-facing').textContent();
        assert.match(await orientation(), /柜门朝上/);
        await page.locator('#ep-flip-facing').click();
        assert.match(await orientation(), /柜门朝下/);
        await page.locator('#ep-auto-facing').click();
        assert.match(await orientation(), /柜门朝上/);
        await page.locator('#btn-undo').click();
        assert.match(await orientation(), /柜门朝下/);
        await page.locator('#btn-redo').click();
        assert.match(await orientation(), /柜门朝上/);
        const openingId = reloaded.floors.find(f => f.id === after.activeFloorId).doors[0].id;
        await page.evaluate(async id => {
          const { entities } = await import('./js/scene.js');
          (await import('./js/editor.js')).selectEntity(entities.get(id));
        }, openingId);
        const originalWidth = await page.locator('#ep-door-w').inputValue();
        await page.locator('#ep-door-w').fill('1.4'); await page.locator('#ep-door-w').press('Tab');
        await page.locator('#btn-undo').click();
        assert.equal(await page.locator('#ep-door-w').inputValue(), originalWidth, 'generated openings participate in ordinary undo');
        await page.locator('#btn-redo').click();
        assert.equal(Number(await page.locator('#ep-door-w').inputValue()), 1.4);
        const pendingDownload = page.waitForEvent('download');
        await clickEditor(page, '#btn-layout-export');
        const download = await pendingDownload, stream = await download.createReadStream(), chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const exported = Buffer.concat(chunks), data = JSON.parse(exported.toString('utf8'));
        assert.equal(data.version, 5);
        assert.equal(data.floors.find(f => f.id === after.activeFloorId).doors[0].width, 1.4);
        assert.deepEqual(data.floors.find(f => f.id === after.activeFloorId).zones, created.zones);
        assert.ok(!exported.includes('fixture-ai-key') && !exported.includes('data:image/'), 'layout export contains neither credentials nor uploaded image');
        await page.locator('#layout-file').setInputFiles({ name: 'ai-roundtrip.json', mimeType: 'application/json', buffer: exported });
        await page.locator('#modal-confirm').click();
        await page.waitForFunction(() => !document.getElementById('btn-layout-import').disabled);
        const imported = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
        assert.deepEqual(JSON.parse(JSON.stringify(imported.floors)), data.floors, 'generated layout survives actual JSON download and upload');
        await page.locator('#btn-save').click();
        await page.waitForFunction(() => document.getElementById('autosave-indicator').dataset.saveState === 'server');
      }
      await assertNoBrowserData(page);
      assert.ok(responses.every(text => !text.includes('fixture-ai-key')));
      assert.deepEqual(pageErrors, [], 'no browser exceptions');
      await page.screenshot({ path: path.join(output, `applied-${viewport.width}.png`), fullPage: true });
      if (viewport.width === 1440) {
        await open(page);
        await page.locator('#ai-file').setInputFiles(pngFile);
        await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
        hold = 'structure'; await page.locator('#ai-generate').click();
        await page.locator('#ai-cancel-job').waitFor({ state: 'visible' });
        await page.locator('#ai-cancel-job').click();
        await page.waitForFunction(() => document.getElementById('ai-status').textContent.includes('已取消'));
        assert.match(await page.locator('#ai-log-lines').textContent(), /取消/);
        releaseProvider?.(); releaseProvider = null; hold = null;
        assert.equal((await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout())).floors.length, after.floors.length);
        assert.deepEqual(pageErrors, [], 'cancellation has no browser exceptions');
        areaCase = 'broken';
        await page.locator('#ai-retry').click();
        await page.locator('#ai-use-dimension').click();
        assert.ok(await page.locator('#ai-apply').isEnabled());
        const replacement = page.waitForEvent('filechooser');
        await page.locator('[data-ai-step="2"]').click();
        await (await replacement).setFiles([]);
        assert.equal(await page.locator('#ai-stage').getAttribute('data-view'), 'model', 'cancelling replacement preserves preview');
        assert.ok(await page.locator('#ai-apply').isEnabled());
        const sameName = page.waitForEvent('filechooser');
        await page.locator('[data-ai-step="2"]').click();
        await (await sameName).setFiles(pngFile);
        await page.locator('#ai-generate').click();
        await page.locator('#ai-use-dimension').waitFor({ state: 'visible' });
        assert.ok(await page.locator('#ai-apply').isDisabled(), 'replacement discards the previous calibration');
        await page.locator('#ai-use-dimension').click();
        assert.match(await page.locator('#ai-blockers').textContent(), /未闭合/);
        assert.match(await page.locator('#ai-blockers').textContent(), /重叠/);
        assert.match(await page.locator('#ai-blockers').textContent(), /0.080/);
        assert.ok(await page.locator('#ai-apply').isEnabled());
        await checkPreview(page);
        await page.screenshot({ path: path.join(output, 'editable-errors-1440.png'), fullPage: true });
        await page.locator('#ai-apply').click();
        await page.locator('#ai-modeling-dialog').waitFor({ state: 'hidden' });
        await page.reload({ waitUntil: 'domcontentloaded' }); await page.locator('#boot-loader').waitFor({ state: 'hidden' });
        const edited = await page.evaluate(async () => (await import('./js/floors.js')).serializeLayout());
        assert.equal(edited.floors.length, after.floors.length + 1);
        const incomplete = edited.floors.find(f => f.id === edited.activeFloorId);
        assert.equal(incomplete.doors.length, 2);
        assert.equal(incomplete.walls.length, 4);
        assert.ok(incomplete.walls.some(w => Math.abs(Math.hypot(w.x2 - w.x1, w.z2 - w.z1) - .08) < 1e-6));
        assert.deepEqual(pageErrors, [], 'editable geometry survives apply and reload');
      }
      console.log(`AI browser ${viewport.width}x${viewport.height}: settings, image/PDF, calibration, isolated preview, append, idempotence and reload passed${viewport.width === 1440 ? '; editor undo/redo and JSON round-trip passed' : ''}`);
    } catch (error) {
      await page.screenshot({ path: path.join(output, `failure-${viewport.width}.png`), fullPage: true }).catch(() => {});
      console.error('AI screenshots:', output);
      console.error('Browser errors:', pageErrors);
      console.error('Wizard status:', await page.locator('#ai-status').textContent({ timeout: 1000 }).catch(() => 'unavailable'));
      throw error;
    } finally { await context.close(); }
  }
  assert.ok(providerRequests.some(url => url === '/gateway/v1/chat/completions'));
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ status: 'passed', provider: 'mock only', screenshots: output, realAI: 'not tested', realHA: 'not contacted' }, null, 2));
  console.log(`AI screenshots: ${output}`);
} finally {
  releaseProvider?.();
  await browser?.close();
  if (app) { app.kill(); if (app.exitCode === null) await new Promise(r => app.once('exit', r)); }
  await new Promise(r => provider.close(r));
  await rm(temp, { recursive: true, force: true });
}
