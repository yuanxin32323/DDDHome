// Local, disposable Chromium + SQLite benchmark. Run serially, without other WebGL tests.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

const [label = 'local', repeat = '3'] = process.argv.slice(2);
assert.match(label, /^[a-z0-9_-]+$/i);
assert.match(repeat, /^[1-9]$/);
const dir = 'tmp/frontend-perf/' + label;
const profile = process.argv.includes('--profile');
const sampleMs = Number(process.env.BENCH_SAMPLE_MS || 3000);
assert.ok(Number.isInteger(sampleMs) && sampleMs >= 1000 && sampleMs <= 60000);
const viewport = { width: 1440, height: 900 };
await mkdir(dir, { recursive: true });

async function metrics(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(m => [m.name, m.value]));
}

async function run(browser, index) {
  const ctx = await newSQLiteContext(browser, { guided: false, viewport, reducedMotion: 'no-preference' });
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(25000);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    if (profile) await cdp.send('Profiler.enable');
    await page.addInitScript(() => {
      const raf = window.requestAnimationFrame;
      window.scheduled = 0;
      window.requestAnimationFrame = callback => {
        window.scheduled++;
        return raf.call(window, callback);
      };
      performance.setResourceTimingBufferSize(2000);
    });
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    const boot = await page.evaluate(() => {
      const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
      const bytes = entries.reduce((n, r) => n + r.encodedBodySize, 0);
      return { readyMs: performance.now(), requests: entries.length, bytes };
    });
    await page.click('#guide-start [data-start=demo]');
    await page.locator('#room-deck:not([inert])').waitFor();
    assert.match(await page.innerText('#ui-device-count'), /46/);
    await page.evaluate(async () => {
      window.viewer = await import('/js/scene.js');
      window.app = (await import('/js/state.js')).state;
      const { shadow } = viewer.key;
      const update = shadow.updateMatrices.bind(shadow);
      window.shadowPasses = 0;
      shadow.updateMatrices = (...args) => { window.shadowPasses++; return update(...args); };
    });
    const results = { boot };
    const sample = async (name, moving = false) => {
      await page.waitForFunction(() => !app.viewTweening);
      await page.waitForTimeout(moving ? 300 : 2000);
      await cdp.send('HeapProfiler.collectGarbage');
      if (index === 1 && !moving) await page.screenshot({ path: dir + '/' + name + '.png' });
      if (profile) await cdp.send('Profiler.start');
      const start = await metrics(cdp);
      const counters = await page.evaluate(async ({ moving, sampleMs }) => {
        const { renderer, camera, orbit } = viewer;
        const begin = performance.now(), frame = renderer.info.render.frame, scheduled = window.scheduled;
        const shadows = window.shadowPasses;
        const times = [];
        if (moving) {
          const initial = camera.position.clone().sub(orbit.target);
          const axis = camera.up.clone().normalize();
          // Same trajectory and number of frames even at different refresh rates.
          for (let i = 0; i <= 120; i++) {
            times.push(await new Promise(requestAnimationFrame));
            camera.position.copy(initial).applyAxisAngle(axis, Math.sin(i * Math.PI / 60) * .65).add(orbit.target);
            orbit.update(); // Same change event as a user's orbit; no scene edit.
          }
        } else await new Promise(resolve => setTimeout(resolve, sampleMs));
        const seconds = (performance.now() - begin) / 1000;
        const intervals = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
        const { memory, render } = renderer.info;
        return {
          seconds, drawsPerSec: (render.frame - frame) / seconds,
          shadowPassesPerSec: (window.shadowPasses - shadows) / seconds,
          scheduledPerSec: (window.scheduled - scheduled) / seconds,
          geometries: memory.geometries, textures: memory.textures, calls: render.calls,
          triangles: render.triangles, dom: document.getElementsByTagName('*').length,
          ...(moving && { fps: 120000 / (times.at(-1) - times[0]), p95ms: intervals[Math.floor(intervals.length * .95)] }),
        };
      }, { moving, sampleMs });
      const end = await metrics(cdp);
      if (profile) {
        const result = await cdp.send('Profiler.stop');
        await writeFile(dir + '/' + name + '.cpuprofile', JSON.stringify(result.profile));
      }
      const ms = k => (end[k] - start[k]) * 1000 / (end.Timestamp - start.Timestamp);
      results[name] = {
        ...counters, heapMiB: start.JSHeapUsedSize / 1048576,
        taskMsPerSec: ms('TaskDuration'), scriptMsPerSec: ms('ScriptDuration'),
        layoutMsPerSec: ms('LayoutDuration') + ms('RecalcStyleDuration'),
      };
    };
    await sample('preview');
    await sample('orbit', true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await sample('stillPreview');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.click('#btn-edit-toggle');
    await page.locator('#editor-topbar').waitFor();
    await page.click('#btn-view-3d');
    await page.waitForFunction(() => app.viewMode === '3d');
    await sample('editor');
    await page.click('#btn-view-plan');
    await page.waitForFunction(() => app.viewMode === 'plan' && !app.viewTweening);
    await page.click('#editor-workspaces [data-workspace=furnish]');
    await page.locator('#catalog-grid [data-furniture-type=sofaWhite]').waitFor();
    await sample('catalog');
    await page.click('#catalog-grid [data-furniture-type=sofaWhite]');
    await page.locator('#selection-frame:not([hidden])').waitFor();
    await sample('selected');
    assert.deepEqual(errors, []);
    return results;
  } finally {
    await ctx.close();
  }
}

const args = process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'];
const browser = await chromium.launch({ args });
try {
  const session = await browser.newBrowserCDPSession();
  const { gpu } = await session.send('SystemInfo.getInfo');
  const env = { chromium: browser.version(), renderer: gpu.auxAttributes.glRenderer, args, viewport, profile, sampleMs };
  console.log(env);
  const runs = [];
  for (let i = 1; i <= Number(repeat); i++) {
    const result = await run(browser, i);
    runs.push(result);
    console.log('Run ' + i, JSON.stringify(result, (_, n) => typeof n === 'number' ? +n.toFixed(2) : n));
    await writeFile(dir + '/metrics.json', JSON.stringify({ env, runs }, null, 2));
  }
} finally {
  await browser.close();
}
