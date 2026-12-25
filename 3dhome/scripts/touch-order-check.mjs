import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { clickEditor } from './editor-ui-helpers.mjs';

const viewports = [
  { width: 1024, height: 768, touch: true },
  { width: 1280, height: 800, touch: true },
  { width: 768, height: 1024, touch: true },
  { width: 1280, height: 800, touch: false },
];

async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'sort control is visible');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function assertTarget(locator) {
  assert.equal(await locator.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.width >= 43.99 && box.height >= 43.99
      && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), true, 'sort and delete controls have an unobstructed 44px touch target');
}

async function touch(session, type, points = []) {
  await session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, index) => ({ ...point, id: index + 1 })) });
}

async function moveTouch(page, session, from, to) {
  for (let step = 1; step <= 5; step++) {
    await touch(session, 'touchMove', [{ x: from.x + (to.x - from.x) * step / 5, y: from.y + (to.y - from.y) * step / 5 }]);
    await page.waitForTimeout(20);
  }
}

async function cancelSort(page, session, source, target, kind) {
  const from = await center(source), to = await center(target);
  await touch(session, 'touchStart', [from]);
  await moveTouch(page, session, from, to);
  if (kind === 'second-finger') {
    const second = await target.evaluate(element => {
      const box = element.closest('.floor-sort-row, .floor-scene-row').getBoundingClientRect();
      return { x: box.x + box.width / 2, y: element.getBoundingClientRect().top + 22 };
    });
    await touch(session, 'touchStart', [to, second]);
    await page.waitForTimeout(30);
    await touch(session, 'touchEnd');
  } else {
    await touch(session, 'touchCancel');
  }
  await page.waitForTimeout(60);
}

async function dragTouch(page, session, source, target, offsetY = 0) {
  const from = await center(source), to = await center(target);
  to.y += offsetY;
  await touch(session, 'touchStart', [from]);
  await moveTouch(page, session, from, to);
  await touch(session, 'touchEnd');
  await page.waitForTimeout(100);
}

export async function touchOrderFlow(browser, baseUrl, options = {}) {
  const directory = options.screenshotDir || await mkdtemp(path.join(os.tmpdir(), '3dhome-touch-order-'));
  await mkdir(directory, { recursive: true });
  for (const { width, height, touch: touchInput } of viewports) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touchInput });
    seedSQLite(context, {
      version: 5, revision: 9999, activeFloorId: 'sort-floor-0', idSeq: 1000,
      floors: Array.from({ length: 14 }, (_, index) => ({
        id: `sort-floor-${index}`, name: `${index + 1}层 · 带有较长名称的客厅与卧室`,
        walls: [], furniture: [{ id: `sort-box-${index}`, type: 'box', x: 0, z: 0 }],
        doors: [], windows: [], devices: [], zones: [],
        floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 },
        sceneTags: index === 0 ? Array.from({ length: 10 }, (_, tag) => ({
          id: `sort-scene-${tag}`, name: `场景 ${tag + 1} · 横屏触控排序`, nameCustomized: true, entityId: null,
        })) : [],
      })),
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        window.touchOrderViewReady = () => !state.viewTweening;
      });
      await page.locator('#btn-edit-toggle').click();
      await page.waitForFunction(() => window.touchOrderViewReady());
      await page.locator('#editor-floor-menu > summary').click();
      const floorOrder = () => page.locator('#floor-switcher [data-floor-id]').evaluateAll(items => items.map(item => item.dataset.floorId));
      const floorRoot = page.locator('#floor-switcher');
      const beforeFloors = await floorOrder();
      assert.equal(beforeFloors.length, 14);
      await assertTarget(page.locator('.floor-sort-handle').first());
      assert.equal(await page.locator('#floor-switcher [data-floor-id]').first().evaluate(element => getComputedStyle(element).touchAction), 'pan-y');
      const session = touchInput ? await context.newCDPSession(page) : null;
      if (touchInput) {
        const box = await floorRoot.boundingBox();
        const from = { x: box.x + box.width * .35, y: box.y + box.height * .72 };
        const to = { x: from.x, y: box.y + box.height * .25 };
        await touch(session, 'touchStart', [from]); await moveTouch(page, session, from, to); await touch(session, 'touchEnd');
        await page.waitForTimeout(160);
        assert.ok(await floorRoot.evaluate(element => element.scrollTop) > 40, 'swiping a floor name scrolls a long list');
        assert.deepEqual(await floorOrder(), beforeFloors, 'floor scrolling never changes display order');
        await floorRoot.evaluate(element => { element.scrollTop = 0; });
        for (const kind of ['pointercancel', 'second-finger']) {
          await cancelSort(page, session, page.locator('.floor-sort-handle').nth(0), page.locator('.floor-sort-handle').nth(1), kind);
          assert.deepEqual(await floorOrder(), beforeFloors, `${kind} cancels the pending floor reorder`);
        }
        await dragTouch(page, session, page.locator('.floor-sort-handle').nth(0), page.locator('.floor-sort-handle').nth(1), 10);
      } else {
        const from = await center(page.locator('#floor-switcher [data-floor-id]').nth(0));
        const to = await center(page.locator('#floor-switcher [data-floor-id]').nth(1));
        await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y + 10, { steps: 6 }); await page.mouse.up();
      }
      assert.deepEqual((await floorOrder()).slice(0, 2), [beforeFloors[1], beforeFloors[0]], 'a fresh single-pointer drag changes floor order exactly once');
      assert.equal(await page.locator('#editor-floor-menu').evaluate(element => element.open), true, 'sorting keeps the floor menu open');
      await page.screenshot({ path: path.join(directory, `${width}x${height}-${touchInput ? 'touch' : 'mouse'}-floors.png`) });
      await page.locator('#editor-floor-menu > summary').click();

      if (await page.locator('#editor-inspector-toggle[aria-expanded=false]').isVisible()) await clickEditor(page, '#editor-inspector-toggle');
      await clickEditor(page, '#btn-floor-scenes');
      const sceneOrder = () => page.evaluate(async () => (await import('/js/state.js')).state.sceneTags.map(tag => tag.id));
      const beforeScenes = await sceneOrder();
      assert.equal(beforeScenes.length, 10);
      await assertTarget(page.locator('.floor-scene-drag').first());
      await page.locator('.floor-scene-tile').first().click();
      await assertTarget(page.locator('.floor-scene-delete'));
      await page.locator('.floor-scene-done').click();
      if (touchInput) {
        for (const kind of ['pointercancel', 'second-finger']) {
          await cancelSort(page, session, page.locator('.floor-scene-drag').nth(0), page.locator('.floor-scene-drag').nth(1), kind);
          assert.deepEqual(await sceneOrder(), beforeScenes, `${kind} cancels the pending scene reorder`);
        }
        // Dropping on the right half of the adjacent card inserts after it.
        await dragTouch(page, session, page.locator('.floor-scene-drag').nth(0), page.locator('.floor-scene-drag').nth(1));
      } else {
        const target = page.locator('.floor-scene-row').nth(1);
        const { width, height } = await target.boundingBox();
        await page.locator('.floor-scene-drag').first().dragTo(target, { targetPosition: { x: width * .75, y: height * .75 } });
      }
      assert.deepEqual((await sceneOrder()).slice(0, 2), [beforeScenes[1], beforeScenes[0]], 'a fresh scene drag reorders once after canceled gestures');
      await page.locator('.floor-scene-drag').first().focus(); await page.keyboard.press('ArrowDown');
      assert.deepEqual(await sceneOrder(), beforeScenes, 'keyboard scene sorting remains available');
      await page.screenshot({ path: path.join(directory, `${width}x${height}-${touchInput ? 'touch' : 'mouse'}-scenes.png`) });
      await page.locator('#floor-scene-add').scrollIntoViewIfNeeded(); await assertTarget(page.locator('#floor-scene-add'));
      assert.deepEqual(errors, []);
      console.log(`Touch sorting ${width}x${height} ${touchInput ? 'touch' : 'mouse'}: floor scrolling/handles, canceled and fresh drags, scene targets/order/keyboard passed`);
    } finally { await context.close(); }
  }
  console.log(`Touch sorting screenshots: ${directory}`);
  return directory;
}
