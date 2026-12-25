import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { floorPlanPdf } from './ai-fixtures.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const temporary = await mkdtemp(path.join(tmpdir(), '3dhome-ingress-'));
const reserve = createServer();
await new Promise(r => reserve.listen(0, '127.0.0.1', r));
const backendPort = reserve.address().port;
await new Promise(r => reserve.close(r));
const child = spawn(process.execPath, ['server.mjs'], { cwd: root, windowsHide: true,
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(backendPort), DATA_DIR: temporary,
    DB_PATH: path.join(temporary, 'home.sqlite'), APP_PASSWORD: '', APP_FAMILY_PASSWORD: '', FAMILY_HA_TOKEN: '', ADDON_INGRESS: '0' },
  stdio: 'ignore' });
let browser, proxy;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw new Error('Isolated backend exited');
    try { ready = (await fetch(`http://127.0.0.1:${backendPort}/api/health`)).ok; } catch {}
    if (ready) break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(ready, 'isolated server started');
  const prefix = '/api/hassio_ingress/test-session/';
  const observed = [];
  proxy = createServer((req, res) => {
    observed.push(`${req.method} ${req.url}`);
    if (!req.url.startsWith(prefix)) { res.writeHead(404); res.end(); return; }
    const upstream = request({ hostname: '127.0.0.1', port: backendPort,
      path: '/' + req.url.slice(prefix.length), method: req.method, headers: req.headers }, result => {
      res.writeHead(result.statusCode, result.headers); result.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  const preferences = await fetch(origin + prefix + 'api/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guided: true }),
  });
  assert.ok(preferences.ok, 'isolated SQLite onboarding preference saved through Ingress');
  browser = await chromium.launch({ headless: true,
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + prefix);
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  assert.equal(await page.title(), 'DDDHome');
  const result = await page.evaluate(async () => {
    const storage = await import('./js/storage.js');
    const view = await import('./js/scene.js');
    const layout = await (await fetch(storage.SQLITE_API)).json();
    const settings = { haUrl: 'https://ha.example.invalid', token: 'fake-ingress-test', autoConnect: false };
    const saved = await fetch(storage.SETTINGS_API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
    const loaded = await (await fetch(storage.SETTINGS_API)).json();
    view.renderer.render(view.scene, view.camera);
    const gl = view.renderer.getContext();
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return { saved: saved.ok, same: JSON.stringify(settings) === JSON.stringify(loaded),
      version: layout.version, alpha: pixel[3], glError: gl.getError() };
  });
  assert.ok(result.saved && result.same);
  assert.equal(result.version, 5);
  assert.equal(result.glError, 0);
  assert.ok(result.alpha > 0, 'canvas rendered');
  await page.locator('#btn-edit-toggle').click();
  assert.equal(await page.locator('.app-title').textContent(), 'DDDHome');
  await page.locator('#btn-ai-modeling').click();
  await page.locator('#ai-modeling-dialog[open] #ai-settings:not([inert])').waitFor({ state: 'visible' });
  await page.locator('#ai-base-url').fill('http://provider.example.invalid/custom/v1');
  await page.locator('#ai-model').fill('fixture-model');
  await page.locator('#ai-api-key').fill('fixture-key');
  assert.ok(await page.locator('#ai-api-key').evaluate(input => input.value.length > 0));
  await page.locator('#ai-next').click();
  await page.locator('#ai-file').setInputFiles({ name: 'ingress-test.pdf', mimeType: 'application/pdf', buffer: floorPlanPdf() });
  await page.waitForFunction(() => !document.getElementById('ai-generate').disabled);
  assert.match(await page.locator('#ai-image-info').textContent(), /1800 × 1200/);
  const aiSettings = await page.evaluate(async () => (await fetch('./api/ai/settings')).json());
  assert.equal(aiSettings.hasApiKey, true); assert.equal(aiSettings.apiKey, undefined);
  assert.ok(observed.some(x => x === `GET ${prefix}node_modules/three/build/three.module.js`));
  assert.ok(observed.some(x => x === `PUT ${prefix}api/settings`));
  assert.ok(observed.includes(`GET ${prefix}api/preferences`));
  assert.ok(!observed.includes('GET /api/layout') && !observed.includes('GET /api/settings') && !observed.includes('GET /api/preferences'));
  assert.ok(observed.includes(`PUT ${prefix}api/ai/settings`));
  assert.ok(observed.includes(`GET ${prefix}node_modules/pdfjs-dist/build/pdf.worker.mjs`));
  assert.ok(!observed.includes('GET /api/ai/settings'), 'AI and worker requests retain the Ingress prefix');
  assert.deepEqual(errors, []);
  console.log('Ingress prefix: modules, Three.js render, SQLite, masked AI settings and local PDF worker rendering passed; no provider contacted');
} finally {
  await browser?.close();
  if (proxy) await new Promise(r => proxy.close(r));
  child.kill();
  if (child.exitCode === null) await new Promise(r => child.once('exit', r));
  // Only this test's freshly-created directory, never the user's /data.
  await rm(temporary, { recursive: true, force: true });
}
