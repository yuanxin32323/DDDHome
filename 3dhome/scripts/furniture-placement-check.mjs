import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function furniturePlacementFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const info = () => page.evaluate(async () => {
    const { scene, entities, camera, canvas } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const ghost = scene.getObjectByName('furniture-placement-preview');
    const point = state.selected?.position.clone().project(camera);
    const rect = canvas.getBoundingClientRect();
    return { count: [...entities.values()].filter(o => o.userData.kind === 'furniture').length,
      visible: !!ghost?.visible, tool: state.currentTool,
      selected: state.selected ? { x: state.selected.position.x, z: state.selected.position.z } : null,
      screen: point ? { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 } : null };
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.evaluate(async () => { window.placementScene = await import('/js/scene.js'); });
    await page.locator('#btn-edit-toggle').click();
    for (const mode of ['plan', '3d']) {
      await page.evaluate(async mode => {
        (await import('/js/editor.js')).setTool('furniture');
        (await import('/js/view.js')).setViewMode(mode, { instant: true, fit: true, silent: true });
      }, mode);
      const before = await info();
      await page.locator('.catalog-item').filter({ hasText: /^餐边柜$/ }).click();
      await page.waitForFunction(count => [...window.placementScene.entities.values()]
        .filter(o => o.userData.kind === 'furniture').length === count, before.count + 1);
      const placed = await info();
      assert.equal(placed.tool, 'select');
      assert.ok(placed.selected && Number.isFinite(placed.selected.x));
      assert.equal(placed.visible, false, 'no continuous-placement ghost after adding');
      assert.equal(await page.locator('#catalog-panel').evaluate(el => el.classList.contains('hidden')), true);
      assert.equal(await page.locator('#edit-panel').evaluate(el => el.classList.contains('hidden')), true);
      assert.equal(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, placed.screen), 'CANVAS', 'new furniture is in visible canvas');
      await page.mouse.move(560, 520);
      await page.mouse.click(560, 520);
      assert.equal((await info()).count, placed.count, 'later canvas click never adds another furniture');
      await mkdir('tmp/furniture-placement', { recursive: true });
      await page.screenshot({ path: `tmp/furniture-placement/${mode}.png` });

      await page.evaluate(async () => (await import('/js/editor.js')).setTool('furniture'));
      const item = page.locator('.catalog-item').filter({ hasText: /^餐边柜$/ });
      const box = await item.boundingBox();
      const drop = { x: 540, y: 550 };
      const target = await page.evaluate(async p => (await import('/js/placement-space.js')).pointPlacement(p.x, p.y, { height: 0 }), drop);
      assert.ok(target);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(drop.x, drop.y, { steps: 12 });
      await page.mouse.up();
      const dragged = await info();
      assert.equal(dragged.count, placed.count + 1, 'catalog drag and its synthetic click add exactly one');
      assert.deepEqual(dragged.selected, { x: target.x, z: target.z });
      assert.equal(dragged.tool, 'select');
    }
    assert.deepEqual(errors, []);
    console.log('Furniture placement: plan/3D click-center, visible lightweight selection, no continuous add, mouse catalog drag and duplicate-click suppression passed');
  } finally { await context.close(); }
}
