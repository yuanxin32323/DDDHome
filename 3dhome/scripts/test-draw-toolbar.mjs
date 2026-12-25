import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const quick = tool => `#plan-quick-tools [data-quick="${tool}"]`;
const action = key => `#drawing-actions [data-draw-action="${key}"]`;

async function checkBar(page, tool, anchor) {
  const primary = page.locator('#plan-quick-tools'), drawing = page.locator('#drawing-actions');
  const bar = tool ? drawing : primary;
  await bar.waitFor();
  assert.ok(await (tool ? primary : drawing).isHidden(), 'only one toolbar should be visible');
  const result = await bar.evaluate(bar => {
    const rect = bar.getBoundingClientRect();
    const problems = [];
    for (const button of bar.querySelectorAll('button')) {
      if (!button.checkVisibility()) continue;
      const { left, top, width, height, right, bottom } = button.getBoundingClientRect();
      const hit = document.elementFromPoint(left + width / 2, top + height / 2);
      if (left < 0 || right > innerWidth || top < 0 || bottom > innerHeight ||
          width < 44 || height < 44 || button.scrollWidth > button.clientWidth + 1 ||
          (!button.disabled && !button.contains(hit))) {
        problems.push({ key: button.dataset.quick || button.dataset.drawAction || button.id,
          left, top, width, height, hit: hit?.id || hit?.className });
      }
    }
    return { center: (rect.left + rect.right) / 2, top: rect.top, problems };
  });
  if (anchor) assert.ok(Math.abs(result.top - anchor.top) <= 2 && Math.abs(result.center - anchor.center) <= 2,
    'the replacement toolbar must stay in place: ' + JSON.stringify({ tool, result, anchor }));
  assert.deepEqual(result.problems, [], 'buttons must fit and be reachable');
  if (!tool) return result;
  assert.ok(await page.locator(action('cancel')).isVisible());
  const chain = ['wall', 'zone'].includes(tool);
  for (const [key, visible] of Object.entries({ snap: true, ortho: false, back: chain, close: chain, finish: tool === 'wall' })) {
    assert.equal(await page.locator(action(key)).isVisible(), visible, tool + ' / ' + key);
  }
}

test('drawing tools replace the main toolbar in place until cancel, finish or return to 3D', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-draw-toolbar-'));
  t.diagnostic('Drawing toolbar screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height] of [[1440,900], [1024,768], [768,1024]]) {
    const touch = width !== 1440;
    const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    const walls = [[-5,-3,5,-3], [5,-3,5,3], [5,3,-5,3], [-5,3,-5,-3], [2,-3,2,.5], [2,.5,5,.5]]
      .map(([x1,z1,x2,z2], i) => ({ id: 'w' + i, x1, z1, x2, z2, height: 2.4, thickness: .12 }));
    seedSQLite(context, { version: 5, activeFloorId: 'plan', floors: [{ id: 'plan', name: '2F', walls }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(7000);
    const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const shot = name => page.screenshot({ path: join(output, width + '-' + name + '.png') });
    const ready = (tool, mode = 'plan') => page.waitForFunction(async ([tool, mode]) => {
      const { state } = await import('/js/state.js');
      const { isFloorSceneReady } = await import('/js/floors.js');
      return state.editMode && state.currentTool === tool && state.viewMode === mode &&
        !state.viewTweening && isFloorSceneReady();
    }, [tool, mode]);
    const choose = async (tool, name = tool) => {
      await click(quick(tool));
      await ready(tool);
      await shot(name);
      await checkBar(page, tool, anchor);
    };
    const noDrawing = async mode => {
      await ready('select', mode);
      await checkBar(page, null, anchor);
    };
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await click('#btn-edit-toggle');
    await ready('select', '3d');
    const anchor = await checkBar(page);
    await shot('main');
    await choose('wall');
    await click(action('3d'));
    await noDrawing('3d');
    await click('#btn-view-plan');
    await ready('select');
    await choose('zone');
    const toggle = page.locator(action('snap'));
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await click(action('snap'));
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    if (touch) await click(action('snap'));
    else await page.keyboard.press('n');
    assert.ok(await page.evaluate(async () => (await import('/js/state.js')).state.snapEnabled));
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    if (touch) await click(action('cancel'));
    else await page.keyboard.press('Escape');
    await noDrawing();
    for (const tool of ['rect', 'window', 'door']) {
      await choose(tool);
      await click(action('cancel'));
      await noDrawing();
    }
    await choose('wall', 'wall-plan');
    const points = await page.evaluate(async () => {
      const { camera, canvas, orbit } = await import('/js/scene.js');
      const r = canvas.getBoundingClientRect();
      return [-1.5, 1.5].map(x => {
        const p = orbit.target.clone().set(x, 0, .5).project(camera);
        const point = [r.left + (p.x + 1) * r.width / 2, r.top + (1 - p.y) * r.height / 2];
        if (document.elementFromPoint(...point) !== canvas) throw new Error('drawing target covered');
        return point;
      });
    });
    for (const point of points) {
      if (touch) await page.touchscreen.tap(...point);
      else await page.mouse.click(...point);
    }
    assert.ok(await page.locator(action('finish')).isEnabled(), 'a wall segment can be finished');
    await checkBar(page, 'wall', anchor);
    await shot('wall-draft');
    await click(action('finish'));
    await noDrawing();
    await shot('finished');
    assert.equal(await page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData().walls.length), walls.length + 1);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
