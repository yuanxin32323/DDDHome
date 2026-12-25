import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

test('preview morph keeps both camera poses, dock offset and reversible motion', async t => {
  const browser = await chromium.launch({ headless: true, args: ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] });
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
    const { base, store } = await testApplication(t, { dbPath: ':memory:' });
    store.savePreferences({ guided: true });
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1440 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await page.goto(base);
    await page.locator('#boot-loader').waitFor({state: 'hidden'});
    await page.evaluate(async () => {
      const scene = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const { orbit, orthoCamera, perspCamera } = scene;
      const frame = () => new Promise(requestAnimationFrame);
      const footprint = () => {
        const cam = scene.camera;
        cam.updateMatrixWorld();
        return [[-3, -2], [-3, 2], [3, 2], [3, -2], [0, 0]].flatMap(([x, z]) => {
          const p = cam.position.clone().set(x, 0, z).project(cam);
          return [p.x * innerWidth / 2, p.y * innerHeight / 2];
        });
      };
      orbit.panX = .07;
      orbit.panY = -.04;
      orbit.applyFrame();
      perspCamera.position.sub(orbit.target).multiplyScalar(1.1).add(orbit.target);
      orbit.update();
      scene.requestRender();
      await frame();
      await frame();
      window.switchAndRecord = async (mode, reverse) => {
        const samples = [], alphas = [], labels = [], grid = new Set(), switchX = new Set();
        const record = () => {
          samples.push(footprint());
          switchX.add(document.getElementById('btn-view-plan').getBoundingClientRect().left);
          const deck = document.getElementById('room-deck');
          alphas.push(deck.checkVisibility() ? +getComputedStyle(deck).opacity : 0);
          labels.push({
            opacity: +getComputedStyle(document.getElementById('labels')).opacity,
            plan: document.body.classList.contains('view-plan'),
          });
          grid.add(getComputedStyle(scene.wrap, '::before').transform);
        };
        record();
        document.getElementById('btn-view-' + mode).click();
        let reversed = false;
        for (let i = 0; i < 150; i++) {
          await frame();
          record();
          if (!state.viewTweening) break;
          if (reverse && !reversed && +document.body.style.getPropertyValue('--plan-progress') > .4) {
            document.getElementById('btn-view-3d').click();
            reversed = true;
          }
        }
        await frame();
        await frame();
        record();
        const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
        const steps = samples.slice(1).map((v, i) => distance(v, samples[i]));
        return {
          first: samples[0], last: samples.at(-1), steps, alphas, labels, grid: grid.size, reversed, positions: switchX.size,
          ready: !state.viewTweening && orbit.enabled && orbit.object === scene.camera &&
            scene.camera === (state.viewMode === 'plan' ? orthoCamera : perspCamera),
        };
      };
      window.adjustPlan = () => {
        orthoCamera.zoom = 1.25;
        orthoCamera.up.set(.5, 0, -Math.sqrt(.75));
        orbit.target.x += .5;
        orthoCamera.position.x += .5;
        orthoCamera.updateProjectionMatrix();
        orbit.update();
        scene.renderFrame(true);
      };
    });
    const move = async (mode, reverse = false) => {
      const result = await page.evaluate(([mode, reverse]) => window.switchAndRecord(mode, reverse), [mode, reverse]);
      const { steps, alphas, labels, grid } = result;
      const path = steps.reduce((a, b) => a + b, 0);
      console.log(width, mode, reverse ? 'reversed' : '', { frames: steps.length, maxStep: Math.max(...steps) / path });
      assert.ok(result.ready && result.reversed === reverse);
      assert.equal(result.positions, 1, 'view buttons stay put when the tags control disappears');
      assert.ok(grid >= 5 && steps.length > 7, 'grid follows the camera');
      assert.ok(labels.some(s => s.opacity > .1 && s.opacity < .9), 'labels fade with the projection');
      assert.equal(labels.at(-1).opacity, 1);
      assert.equal(labels.at(-1).plan, !reverse && mode === 'plan');
      for (let i = 1; i < labels.length; i++) {
        if (labels[i].plan !== labels[i - 1].plan) {
          assert.ok(Math.max(labels[i].opacity, labels[i - 1].opacity) < .1, 'label style swaps while hidden');
        }
      }
      assert.ok(steps.at(-1) < 1 && Math.max(...steps) / path < .25, 'no handoff snap: ' + JSON.stringify(steps));
      if (width >= 1024) assert.ok(alphas.some(a => a > .1 && a < .9), 'room deck fades with camera');
      return result;
    };
    const close = (a, b) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < .5),
      'restored footprint, delta in px: ' + a.map((v, i) => (v - b[i]).toFixed(2)));
    const plan = await move('plan');
    await page.evaluate(() => window.adjustPlan());
    const perspective = await move('3d');
    close(perspective.last, plan.first);
    const back = await move('plan', true);
    close(back.last, plan.first);
    close((await move('plan')).last, perspective.first);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const instant = await page.evaluate(() => window.switchAndRecord('3d'));
    assert.ok(instant.ready && instant.steps.length === 2);
    close(instant.last, plan.first);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
