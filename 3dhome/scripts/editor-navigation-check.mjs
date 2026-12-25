import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function editorNavigationFlow(browser, baseUrl) {
  const screenshots = path.resolve('docs/verification/editor-navigation-2026-09-06');
  await mkdir(screenshots, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width === 390 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { applyLayout } = await import('/js/floors.js');
        applyLayout({ version: 5, activeFloorId: 'a', floors: ['a', 'b', 'c'].map((id, i) => ({ id, name: `${i + 1}F`,
          walls: [{ id: `wall-${id}`, x1: -3, z1: -3, x2: 3, z2: -3, height: 2.7, thickness: 0.15 }], devices: [], furniture: [], floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 } })) });
      });
      await page.locator('#btn-edit-toggle').click();
      await page.locator('#editor-floor-menu summary').click();
      await page.waitForTimeout(300);
      const rail = await page.locator('#floor-rail').boundingBox();
      const menu = await page.locator('#editor-floor-menu summary').boundingBox();
      assert.ok(rail.y >= menu.y + menu.height && rail.x >= 0 && rail.x + rail.width <= viewport.width, 'floor dropdown is anchored below the header and fits the viewport');
      const buttons = page.locator('#floor-switcher [data-floor-id]');
      const boxes = await buttons.evaluateAll(elements => elements.map(el => el.getBoundingClientRect().toJSON()));
      assert.ok(boxes.every(box => Math.abs(box.x - boxes[0].x) < 1));
      assert.ok(boxes[1].y > boxes[0].y, 'floors are vertical');
      assert.deepEqual(await page.locator('#entity-placement-tools [data-placement]').evaluateAll(elements => elements.map(el => el.textContent.trim())),
        ['全部模型', '窗帘', '空调', '风扇']);
      assert.equal(await page.locator('[data-workspace][aria-pressed="true"]').innerText(), '户型');
      await page.screenshot({ path: path.join(screenshots, `before-${viewport.width}x${viewport.height}.png`) });
      await page.mouse.move(boxes[0].x + 20, boxes[0].y + 20);
      await page.mouse.down();
      await page.mouse.move(boxes[2].x + 20, boxes[2].y + boxes[2].height * 0.65, { steps: 12 });
      await page.mouse.up();
      assert.deepEqual(await buttons.evaluateAll(elements => elements.map(el => el.dataset.floorId)), ['b', 'a', 'c'], JSON.stringify(await page.evaluate(async ({ boxes }) => {
        const { state } = await import('/js/state.js');
        return { boxes, edit: state.editMode, all: state.showAllFloors, tween: state.viewTweening,
          hits: boxes.map(box => document.elementFromPoint(box.x + 20, box.y + box.height * .65)?.outerHTML.slice(0, 250)) };
      }, { boxes })));
      const snapshot = await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { serializeLayout } = await import('/js/floors.js');
        return { active: state.activeFloorId, layout: serializeLayout() };
      });
      assert.equal(snapshot.active, 'a', 'sorting does not select a different floor');
      assert.deepEqual(snapshot.layout.floors.map(f => f.id), ['c', 'a', 'b'], 'physical stack follows navigation from bottom to top');
      assert.deepEqual(snapshot.layout.floors.map(f => f.walls[0].id), ['wall-c', 'wall-a', 'wall-b'], 'floor contents follow their original identities');
      await page.evaluate(async layout => (await import('/js/storage.js')).persistLayout(layout), snapshot.layout);
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      assert.deepEqual(await buttons.evaluateAll(elements => elements.map(el => el.dataset.floorId)), ['b', 'a', 'c'], 'refresh retains display order');
      await page.locator('#btn-edit-toggle').click();
      await page.locator('#editor-floor-menu summary').click();
      if (viewport.width === 390) {
        const touch = await context.newCDPSession(page);
        const handles = page.locator('#floor-switcher .floor-sort-handle');
        const from = await handles.first().boundingBox();
        const to = await handles.nth(1).boundingBox();
        assert.ok(from.width >= 44 && from.height >= 44 && to.width >= 44 && to.height >= 44, 'touch floor sorting uses the dedicated 44px handles');
        const x = from.x + from.width / 2;
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from.y + 20 }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: to.y + to.height * .7 }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.deepEqual(await buttons.evaluateAll(elements => elements.map(el => el.dataset.floorId)), ['a', 'b', 'c'], 'touch handle drag reorders floors');
        await touch.detach();
      }
      await page.screenshot({ path: path.join(screenshots, `editor-${viewport.width}x${viewport.height}.png`) });
      const expectedBottomUp = (await buttons.evaluateAll(elements => elements.map(el => el.dataset.floorId))).reverse();
      await page.locator('#btn-edit-toggle').click();
      await page.locator('.floor-button.all-btn').click();
      await page.evaluate(async () => {
        const { home, orbit } = await import('/js/scene.js');
        const { state } = await import('/js/state.js');
        window.stackSettled = () => state.showAllFloors && orbit.enabled && home.children.filter(child => child.userData?.isStackedFloor).length === 3;
      });
      await page.waitForFunction(() => window.stackSettled());
      const actualStack = await page.evaluate(async () => {
        const { home } = await import('/js/scene.js');
        const { FLOOR_STORY_H } = await import('/js/constants.js');
        return home.children.filter(child => child.userData?.isStackedFloor).sort((a, b) => a.position.y - b.position.y)
          .map(child => ({ id: child.userData.floorId, level: child.position.y / FLOOR_STORY_H }));
      });
      assert.deepEqual(actualStack.map(floor => floor.id), expectedBottomUp, 'rendered floors follow the saved drag order');
      assert.ok(actualStack.every((floor, level) => Math.abs(floor.level - level) < 1e-6), 'rendered floor elevations match their new levels');
      const migrated = await page.evaluate(async saved => {
        const { applyLayout } = await import('/js/floors.js');
        const { state } = await import('/js/state.js');
        applyLayout({ ...saved, floors: ['a', 'b', 'c'].map(id => saved.floors.find(floor => floor.id === id)) });
        return state.floorsStore.map(floor => floor.id);
      }, snapshot.layout);
      assert.deepEqual(migrated, ['c', 'a', 'b'], 'older display-only sorting is applied to physical order on load');
      assert.deepEqual(errors, []);
      console.log(`Editor navigation ${viewport.width}x${viewport.height}: floor dropdown, pointer reorder, physical elevations, reload and workspaces passed`);
    } finally { await context.close(); }
  }
}
