import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

// The rooms have no area tags: real wall geometry must decide what blocks light.
function layout(divided) {
  const walls = [[-3,-2,3,-2], [3,-2,3,2], [3,2,-3,2], [-3,2,-3,-2]];
  if (divided) walls.push([0,-2,0,2]);
  return { version: 5, activeFloorId: 'floor', floors: [{
    id: 'floor', name: '隔墙照明', floorBounds: { minX: -3, maxX: 3, minZ: -2, maxZ: 2 },
    walls: walls.map(([x1,z1,x2,z2], i) => ({ id: 'wall-' + i, x1,z1,x2,z2, height: 2.6, thickness: .12 })),
    devices: [{ id: 'lamp', type: 'light', name: '左侧灯', layerId: 'lighting', x: -.65, y: 1.75, z: 0,
      on: false, brightness: 100, kelvin: 2700 }],
  }] };
}

async function measure(browser, output, divided) {
  const context = await newSQLiteContext(browser, { viewport: { width: 960, height: 720 }, reducedMotion: 'reduce' });
  try {
    seedSQLite(context, layout(divided));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error' && /shader|WebGL|GL_INVALID/i.test(m.text())) errors.push(m.text());
    });
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.locator('#scene-tags-toggle').click();
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const scene = await import('/js/scene.js');
      const { Vector3 } = await import('three');
      (await import('/js/view.js')).setViewMode('plan', { silent: true });
      (await import('/js/daylight.js')).applyDaylight(22);
      window.ready = ({ on, plan }) => {
        const lamp = scene.deviceLights.get('lamp');
        return !state.viewTweening && scene.camera === (plan ? scene.orthoCamera : scene.perspCamera) && lamp?.visible === on &&
          lamp.intensity === lamp.userData.targetIntensity;
      };
      window.readFloor = () => {
        scene.renderFrame(true);
        const gl = scene.renderer.getContext();
        // Measure two clear floor patches at fixed world coordinates on opposite
        // sides of the divider. The WebGL framebuffer excludes floating labels.
        const sample = x => {
          const p = new Vector3(x, 0, 0).project(scene.camera);
          const pixels = new Uint8Array(32 * 32 * 4);
          gl.readPixels((p.x + 1) * gl.drawingBufferWidth / 2 - 16, (p.y + 1) * gl.drawingBufferHeight / 2 - 16,
            32, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          let luminance = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            luminance += .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
          }
          return luminance / (pixels.length / 4);
        };
        return { left: sample(-1), right: sample(1), png: scene.canvas.toDataURL() };
      };
    });
    const capture = async (on, name = (divided ? 'wall-' : 'open-') + (on ? 'on' : 'off')) => {
      await page.waitForFunction(windowState => window.ready(windowState), { on, plan: true });
      const { left, right, png } = await page.evaluate(() => window.readFloor());
      await writeFile(join(output, name + '.png'), Buffer.from(png.split(',')[1], 'base64'));
      return { left, right };
    };
    const off = await capture(false);
    await page.evaluate(async () => {
      (await import('/js/device-state.js')).updateDevice('lamp', { on: true, brightness: 100 }, { save: false });
    });
    const on = await capture(true);
    await page.evaluate(async () => (await import('/js/view.js')).setViewMode('3d', { silent: true }));
    await page.waitForFunction(() => window.ready({ on: true, plan: false }));
    await page.locator('.stage.without-markers #labels').waitFor({ state: 'attached' });
    await page.screenshot({ path: join(output, divided ? 'wall-3d.png' : 'open-3d.png') });
    if (divided) {
      await page.evaluate(async () => (await import('/js/view.js')).setViewMode('plan', { silent: true }));
      const move = x => page.evaluate(async x => {
        (await import('/js/device-state.js')).updateDevice('lamp', { x }, { save: false });
      }, x);
      await move(.65);
      const moved = await capture(true, 'moved');
      assert.ok(moved.right - off.right > 10 && moved.left - off.left < 2, 'moving the lamp reverses the shadow');
      await move(-.65);
      await page.evaluate(async () => {
        const { createDoor, rebuildOpeningsFor } = await import('/js/entities.js');
        rebuildOpeningsFor(createDoor(0, 0, -Math.PI / 2, { wallId: 'wall-4', width: 1, height: 2 }));
      });
      const doorway = await capture(true, 'doorway');
      assert.ok(doorway.right - off.right > 3, 'cutting an opening restores light through it');
    }
    assert.deepEqual(errors, []);
    return { left: on.left - off.left, right: on.right - off.right };
  } finally { await context.close(); }
}

test('a partition attenuates a lamp across the wall, not in its own room', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const output = await mkdtemp(join(tmpdir(), '3dhome-light-occlusion-'));
  console.log('Lighting captures:', output);
  const open = await measure(browser, output, false);
  const wall = await measure(browser, output, true);
  console.log('Lamp-induced luminance gain:', { open, wall });
  assert.ok(open.left > 4 && open.right > 3, 'both samples visibly respond without the partition');
  assert.ok(wall.left >= open.left * .8, 'same-room illumination is preserved');
  assert.ok(wall.right < open.right * .45, 'the neighbouring room receives substantially less light');
});
