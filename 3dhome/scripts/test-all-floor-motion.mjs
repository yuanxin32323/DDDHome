/** Record projected positions, not just the final All / single camera pose. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

test('All and single floors share one continuous camera, deck and model transition', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
    const { base, store } = await testApplication(t, { dbPath: ':memory:' });
    store.savePreferences({ guided: true });
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await page.goto(base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { fitCameraToLayout } = await import('/js/view.js');
      const { camera, orbit, home, floorsGroup, requestRender, deviceLights } = await import('/js/scene.js');
      const { applyLayout, getPreviewFloorStack, isFloorSceneReady } = await import('/js/floors.js');
      const floor = (id, x, z) => ({ id, name: id, floorHeight: 3.2,
        floorBounds: { minX: x - 4, maxX: x + 4, minZ: z - 3, maxZ: z + 3 },
        devices: [{ id: 'lamp', name: id + ' lamp', layerId: 'lighting', type: 'light',
          x, z, y: 1.4, on: true, brightness: 80, entityId: null }],
      });
      applyLayout({ version: 5, activeFloorId: 'middle',
        floors: [floor('low', -2, 0), floor('middle', 1, 1), floor('high', 0, -1)] });
      fitCameraToLayout();
      const frame = () => new Promise(requestAnimationFrame);
      const deck = document.getElementById('room-deck');
      const names = document.getElementById('floor-callouts');
      const opacity = el => el.hidden ? 0 : Number(getComputedStyle(el).opacity);
      await frame();
      await frame();
      // Nearly reverse the camera: a Cartesian chord would cut through the
      // building. A real pan also must not disappear on the very first frame.
      camera.position.sub(orbit.target).applyAxisAngle(camera.up, Math.PI * .95).add(orbit.target);
      orbit.update();
      orbit._pan(42, -16);
      requestRender();
      await frame();
      const sample = focus => {
        const stack = getPreviewFloorStack();
        const lift = home.children.find(c => c.userData.isStackedFloor && c.userData.floorId === focus);
        const plate = (lift || floorsGroup).children.find(c => c.userData.floorPlate);
        if (!plate.geometry.boundingBox) plate.geometry.computeBoundingBox();
        const center = plate.localToWorld(plate.geometry.boundingBox.getCenter(orbit.target.clone())).project(camera);
        const pivot = orbit.target.clone().project(camera);
        const light = [...deviceLights.values()].find(l => l.userData.floorId === focus);
        return { p: stack?.progress, ms: stack?.duration, time: performance.now(),
          x: (pivot.x + 1) * innerWidth / 2, y: (1 - pivot.y) * innerHeight / 2,
          size: camera.projectionMatrix.elements[5], radius: camera.position.distanceTo(orbit.target),
          plateX: (center.x + 1) * innerWidth / 2, plateY: (1 - center.y) * innerHeight / 2,
          deck: opacity(deck), inert: deck.inert, names: opacity(names), lamp: light?.uuid };
      };
      const choose = id => document.querySelector(id === 'all' ? '.floor-button.all-btn'
        : '#floor-switcher [data-floor-id="' + id + '"]').click();
      window.track = async ({ to, redirect, focus = 'middle', wheel }) => {
        const frames = [sample(focus)];
        choose(to);
        let redirected = false;
        for (let i = 0; i < 200; i++) {
          await frame();
          const f = sample(focus);
          frames.push(f);
          if (wheel && f.p > .4) {
            const before = getPreviewFloorStack();
            document.getElementById('scene').dispatchEvent(new WheelEvent('wheel', { deltaY: 24, cancelable: true }));
            if (!orbit.enabled || before !== getPreviewFloorStack()) throw new Error('Wheel snapped to the destination');
            wheel = false;
          }
          if (redirect && !redirected && f.p > .4) {
            choose(redirect);
            redirected = true;
          }
          const id = redirect || to;
          if (!getPreviewFloorStack() && (id === 'all' ? state.showAllFloors && orbit.enabled :
            state.activeFloorId === id && isFloorSceneReady())) {
            await frame();
            frames.push(sample(focus));
            return frames;
          }
        }
        throw new Error('All transition did not settle');
      };
    });

    const run = async (to, options = {}) => {
      const frames = await page.evaluate(args => window.track(args), { to, ...options });
      const a = frames[0], b = frames.at(-1);
      const all = (options.redirect || to) === 'all';
      assert.equal(b.names, Number(all));
      assert.equal(b.deck, Number(!all && width >= 1024));
      assert.equal(b.inert, false);
      assert.ok(a.lamp && frames.every(f => f.lamp === a.lamp), 'active light survives the model handoff');
      if (options.reduce) {
        assert.ok(frames.every(f => f.p == null), 'reduced motion skips the stack tween');
        return;
      }
      const moving = frames.filter(f => f.p > 0 && f.p < 1);
      assert.ok(moving.length > 5, 'intermediate frames are rendered');
      assert.ok(moving.every((f, i) => f.p - (moving[i - 1]?.p ?? 0) < .08), 'no skipped middle section');
      if (options.redirect && to === 'all') assert.ok(moving.every(f => !f.names), 'reversing early never flashes the guides');
      else assert.ok(moving.some(f => f.names > 0 && f.names < 1), 'names and lines fade during movement');
      if (width >= 1024) assert.ok(moving.some(f => f.deck > 0 && f.deck < 1 && f.inert), 'moving deck is inert');
      const steps = frames.slice(1).map((f, i) => Math.hypot(f.plateX - frames[i].plateX, f.plateY - frames[i].plateY));
      const max = Math.max(...steps);
      console.log(width, to, options, { frames: frames.length, ms: moving[0].ms,
        paintedMs: Math.round(moving.at(-1).time - moving[0].time), maxPlateStep: max });
      assert.ok(max < Math.min(width, height) * .14, 'no plate jump at handoff or reversal');
      if (options.redirect) return;
      for (const f of moving) {
        assert.equal(f.ms, 460, 'expanding and entering a floor use the same duration');
        assert.ok(f.radius >= Math.min(a.radius, b.radius) - .001, 'camera never crosses the model');
        for (const key of ['x', 'y', 'size']) {
          const expected = a[key] + (b[key] - a[key]) * f.p;
          assert.ok(Math.abs(f[key] - expected) < (key === 'size' ? .005 : 1),
            'camera frame and stack diverge: ' + JSON.stringify({ key, expected, f }));
        }
      }
    };
    await run('all');
    await run('middle');
    await run('all', { redirect: 'middle' });
    await run('all');
    await run('middle', { redirect: 'all' });
    await run('high', { focus: 'high' });
    await run('all', { focus: 'high', wheel: true });
    // Ask for plan before the selected floor has taken over the camera.
    // Only the settled pose may be saved as the floor's return view.
    const handoff = await page.evaluate(async () => {
      const scene = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const { getPreviewFloorStack, isFloorSceneReady } = await import('/js/floors.js');
      const frame = () => new Promise(requestAnimationFrame);
      document.querySelector('#floor-switcher [data-floor-id="middle"]').click();
      let captured = null;
      for (let i = 0; i < 160; i++) {
        await frame();
        const stack = getPreviewFloorStack();
        if (stack && stack.progress > .3 && !captured) {
          document.getElementById('btn-view-plan').click();
          captured = scene.perspCamera.position.clone();
        }
        if (stack && state.viewTweening) throw new Error('two active camera transitions');
        if (state.viewMode === 'plan' && !state.viewTweening && isFloorSceneReady()) break;
      }
      const planReady = state.viewMode === 'plan' && scene.camera === scene.orthoCamera;
      const end = scene.perspCamera.position.clone();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3' }));
      for (let i = 0; i < 120 && state.viewTweening; i++) await frame();
      return planReady && scene.camera === scene.perspCamera && captured && end.distanceTo(captured) > .1 &&
        scene.camera.position.distanceTo(end) < .001 && scene.orbit.enabled;
    });
    assert.equal(handoff, true, 'early plan request keeps the settled 3D pose');
    await run('all');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await run('middle', { reduce: true });
    await run('all', { reduce: true });
    assert.deepEqual(errors, []);
    await page.close();
  }
});
