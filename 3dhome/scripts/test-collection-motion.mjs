/** Isolated animation probe. No browser profile, application DB or real HA. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';
import { createDemoHome } from '../js/demo-home.js';

function maxStep(frames, kind) {
  let max = 0, count = 0;
  for (let i = 1; i < frames.length; i++) {
    for (const item of frames[i].filter(item => item.kind === kind)) {
      const old = frames[i - 1].find(label => label.id === item.id);
      if (!old) continue;
      count++;
      max = Math.max(max, Math.hypot(item.x - old.x, item.y - old.y));
    }
  }
  assert.ok(count > 10, 'sampled actual ' + kind + ' movement');
  return Number(max.toFixed(2));
}

async function checkPan(page) {
  await page.mouse.move(800, 220);
  await page.mouse.down({ button: 'right' });
  await page.evaluate(() => {
    const sample = () => ['.cluster.expanded', '.collection-label-controls:not([hidden])', '.expanded-light']
      .map(selector => document.querySelector('#labels ' + selector).getBoundingClientRect().x);
    const start = sample();
    window.motion.pan = new Promise(resolve => {
      let attempts = 0;
      const track = () => {
        const dx = sample().map((x, i) => x - start[i]);
        if (dx[0] > 1 || ++attempts > 60) resolve(dx);
        else requestAnimationFrame(track);
      };
      requestAnimationFrame(track);
    });
  });
  await page.mouse.move(864, 220);
  const [parent, controls, child] = await page.evaluate(() => window.motion.pan);
  assert.ok(Math.abs(parent - 64) < .1 && Math.abs(controls - parent) < .1, 'parent and controls follow the drag immediately');
  assert.ok(child >= 0 && child < parent - 1, 'the expanded child trails the parent');
  await page.mouse.move(800, 220);
  await page.mouse.up({ button: 'right' });
}

test('pinned collections, member inertia, viewport turns, interrupted collapse and idle rendering', async t => {
  const { base, store } = await testApplication(t);
  // Measure idle labels, not the demo's continuously animated heat and airflow.
  // Keep normal motion enabled so orbit, inertia and collapse are still tested.
  const floor = createDemoHome('motion');
  for (const device of floor.devices) {
    if (device.type === 'fan') device.on = false;
    if (device.type === 'climate') { device.on = false; device.hvacMode = 'off'; }
  }
  store.saveLayout({ version: 5, activeFloorId: floor.id, floors: [floor] });
  // The separation checks below use the pill's fixed 108 x 44 member slots.
  store.savePreferences({ guided: true, labelStyle: 'pill' });
  const browser = await chromium.launch({ headless: true,
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
  const output = path.resolve(process.env.UI_REGRESSION_SCREENSHOTS || 'docs/verification/collection-motion-2026-12-18');
  const metrics = [], errors = [];
  try {
    await mkdir(output, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true });
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      const THREE = await import('three');
      const { camera, orbit, renderer, wrap } = await import('/js/scene.js');
      const { projectLabels } = await import('/js/overlays.js');
      const { state } = await import('/js/state.js');
      const { defaultWallHeight } = await import('/js/floor-height.js');
      const axis = new THREE.Vector3(0, 1, 0);
      const read = () => [...document.querySelectorAll('#labels .device-label:not([data-closing])')]
        .filter(el => (el.matches('.cluster, .expanded-light') && el.checkVisibility({ visibilityProperty: true })))
        .map(el => {
          const rect = el.getBoundingClientRect();
          const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2, id = el.dataset.id;
          if (!el.matches('.cluster')) return { id, kind: 'member', x, y };
          const group = state.deviceCollections.find(item => item.id === id);
          const p = new THREE.Vector3(group.x, defaultWallHeight(state), group.z).project(camera);
          const box = wrap.getBoundingClientRect();
          return { id, kind: 'anchor', x, y, width: rect.width, height: rect.height,
            dx: x - box.left - (1 + p.x) * box.width / 2,
            dy: y - box.top - (1 - p.y) * box.height / 2 };
        });
      window.motion = {
        read, frame: () => renderer.info.render.frame,
        snapshot: () => JSON.stringify([state.devices, state.deviceCollections]),
        rotate(offset, angle) {
          camera.position.copy(orbit.target).add(offset.clone().applyAxisAngle(axis, angle));
          orbit.update();
          camera.updateMatrixWorld();
          projectLabels();
        },
        offset: () => camera.position.clone().sub(orbit.target),
      };
    });
    const before = await page.evaluate(() => window.motion.snapshot());
    const group = page.locator('#labels .cluster').first();
    const members = page.locator('#labels .expanded-light');
    const settle = async () => {
      await page.waitForTimeout(950);
      const result = await page.evaluate(async () => {
        const { frame, read } = window.motion;
        const start = frame(), positions = read();
        for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
        return { draws: frame() - start, positions, end: read() };
      });
      assert.equal(result.draws, 0, 'resting labels do not redraw the WebGL scene');
      assert.deepEqual(result.positions, result.end, 'motion settles');
      const anchors = result.end.filter(item => item.kind === 'anchor');
      for (const [i, a] of anchors.entries()) for (const b of anchors.slice(i + 1)) {
        assert.ok(Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2,
          'settled collection buttons do not overlap');
      }
      const children = result.end.filter(item => item.kind === 'member');
      for (const child of children) for (const other of result.end) {
        if (child === other) continue;
        assert.ok(Math.abs(child.x - other.x) >= 108 || Math.abs(child.y - other.y) >= 44, 'settled labels are disjoint');
      }
    };
    for (const mode of ['preview', 'edit']) {
      if (mode === 'edit') await page.locator('#btn-edit-toggle').tap();
      for (const expanded of [false, true]) {
        if (expanded) await group.tap();
        await settle();
        assert.equal(await group.getAttribute('aria-expanded'), String(expanded));
        if (mode === 'preview' && expanded) {
          await checkPan(page);
          await settle();
        }
        const frames = await page.evaluate(async () => {
          const { offset, rotate, read } = window.motion;
          const origin = offset(), frames = [read()];
          for (let i = 1; i <= 120; i++) {
            await new Promise(requestAnimationFrame);
            rotate(origin, Math.PI * i / 60);
            frames.push(read());
          }
          return frames;
        });
        const anchor = maxStep(frames, 'anchor');
        const member = expanded ? maxStep(frames, 'member') : null;
        if (mode === 'preview' && !expanded) {
          assert.ok(frames[0].some(p => p.kind === 'anchor' && Math.hypot(p.dx, p.dy) < .1),
            'at least one unblocked preview light group stays exactly on its ceiling projection');
        }
        // Crowded anchors may start displaced. An isolated preview parent
        // sits on the projection; every offset stays rigid during navigation.
        const drift = Math.max(...frames.flat().filter(p => p.kind === 'anchor').map(p => {
          const base = mode === 'preview' && expanded ? { dx: 0, dy: 0 } : frames[0].find(q => q.id === p.id);
          return Math.hypot(p.dx - base.dx, p.dy - base.dy);
        }));
        assert.ok(drift < .1, `${mode} expanded=${expanded}: parent drift ${drift}px`);
        assert.ok(anchor > 0 && (!expanded || (member > 0 && member < 40)),
          JSON.stringify({ mode, expanded, anchor, member }));
        await settle();
        metrics.push({ mode, expanded, action: 'orbit', anchor, member, drift });
        await page.screenshot({ path: path.join(output, mode + (expanded ? '-open' : '-closed') + '.png') });
      }
      for (const [width, height] of [[768, 1024], [1024, 768]]) {
        await page.evaluate(() => {
          window.turn = [window.motion.read()];
          const track = () => {
            window.turn.push(window.motion.read());
            window.turnFrame = requestAnimationFrame(track);
          };
          track();
        });
        await page.setViewportSize({ width, height });
        await settle();
        const frames = await page.evaluate(() => { cancelAnimationFrame(window.turnFrame); return window.turn; });
        const anchor = maxStep(frames, 'anchor'), member = maxStep(frames, 'member');
        assert.ok(member < 55, JSON.stringify({ mode, width, anchor, member }));
        if (mode === 'preview') for (const p of frames.at(-1).filter(p => p.kind === 'anchor')) {
          assert.ok(Math.hypot(p.dx, p.dy) < .1, 'turning the viewport retains the projected parent');
        }
        metrics.push({ mode, expanded: true, action: 'resize-' + width, anchor, member });
        await page.screenshot({ path: path.join(output, mode + '-turn-' + width + '.png') });
      }
      const reversal = await page.evaluate(async () => {
        const group = document.querySelector('#labels .cluster.expanded');
        const child = document.querySelector('#labels .expanded-light');
        group.click();
        await new Promise(requestAnimationFrame);
        const closing = child.dataset.closing, previous = child.getBoundingClientRect();
        group.click();
        const current = child.getBoundingClientRect();
        return { closing, same: child.isConnected && !child.disabled,
          distance: Math.hypot(current.x - previous.x, current.y - previous.y) };
      });
      assert.ok(reversal.same && reversal.closing === 'true' && reversal.distance < 8, JSON.stringify(reversal));
      await settle();
      await group.tap();
      await members.first().waitFor({ state: 'detached' });
      assert.equal(await page.locator('#labels .device-label-leader').count(), 0);
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await group.tap();
    const instant = await page.evaluate(async () => {
      const { read, offset, rotate } = window.motion;
      rotate(offset(), .6);
      const first = read();
      await new Promise(requestAnimationFrame);
      return [first, read()];
    });
    assert.deepEqual(instant[0], instant[1], 'reduced motion does not interpolate');
    assert.equal(await page.evaluate(() => window.motion.snapshot()), before);
    assert.deepEqual(errors, []);
    console.log(metrics, output);
    await writeFile(path.join(output, 'max-pixels-per-frame.json'), JSON.stringify(metrics, null, 2));
  } finally { await browser.close(); }
});
