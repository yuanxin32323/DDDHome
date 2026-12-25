import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createPlan4F } from '../js/plan-4f.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('editor navigation, object shortcuts and persistent floor rename', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-navigation-'));
  console.log('Navigation screenshots:', output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height] of [[1440,900], [1024,768], [768,1024]]) {
    const touch = width !== 1440;
    const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch });
    const floor = createPlan4F('home'), other = createPlan4F('loft');
    floor.name = '一层';
    other.name = '二层';
    floor.devices.push(
      { id: 'main-light', name: '客厅主灯', room: '客厅', type: 'light', x: 0, y: 2, z: 1 },
      { id: 'room-temp', name: '温湿度传感器', room: '卧室', type: 'sensor', x: 2, y: 1, z: 2 },
      { id: 'evening', name: '晚安', room: '卧室', type: 'scene', x: 1, y: 1, z: 1 },
    );
    const names = { sofa: '客厅沙发', bed: '主卧双人床', diningSet: '餐桌椅', coffeeTable: '客厅茶几' };
    for (const item of floor.furniture) item.name = names[item.type] || item.name;
    seedSQLite(context, { version: 5, revision: 1, activeFloorId: floor.id, floors: [floor, other] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(6000);
    const click = sel => touch ? page.locator(sel).tap() : page.locator(sel).click();
    const shot = name => page.screenshot({ path: join(output, width + '-' + name + '.png') });
    const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const rename = async () => {
      await click('#editor-floor-menu summary');
      await click('#btn-rename-floor');
      await page.locator('#floor-rename-dialog').waitFor();
    };
    const name = () => page.locator('#editor-floor-name').textContent();
    await page.goto('/');
    await ready();
    await click('#btn-edit-toggle');
    await page.locator('#editor-center-actions #editor-layers-toggle').waitFor();
    if (!touch) await page.locator('#editor-favorites button').first().waitFor();
    await shot('editor');
    const badButtons = (selector = '#editor-topbar :is(summary,button), #edit-toolbar button') => page.evaluate(selector => {
      return [...document.querySelectorAll(selector)]
        .filter(el => el.checkVisibility()).filter(el => {
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).clipPath !== 'none' || r.height < 44 || r.width < 44 ||
            r.x < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight ||
            !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ||
            el.scrollWidth > el.clientWidth + 1;
        }).map(el => {
          const { x, y, width, height } = el.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          return { action: el.id || el.textContent.trim(), x, y, width, height, hit: hit?.id || hit?.className };
        });
    }, selector);
    assert.deepEqual(await badButtons(), [], 'bar controls must be reachable, legible and rounded');
    assert.equal(await page.locator('#editor-transfer-menu').isVisible(), false);
    assert.equal(await page.getAttribute('#editor-more-menu > summary', 'aria-label'), '更多');
    await click('#editor-more-menu summary');
    await page.locator('#editor-transfer-items #btn-layout-export').waitFor();
    const items = page.locator('#editor-transfer-items button');
    assert.deepEqual(await items.allInnerTexts(), ['导入布局', '导出布局', '恢复导入前备份', '版本历史']);
    assert.equal(await items.locator('svg[aria-hidden="true"]:visible').count(), 4);
    assert.deepEqual(await badButtons('#editor-transfer-items button'), [], 'layout actions must fit with their icons');
    await shot('transfer');
    await page.keyboard.press('Escape');
    for (const workspace of ['layout', 'collections']) {
      await click(`#editor-workspaces [data-workspace="${workspace}"]`);
      const panel = '#editor-library > .panel:not(.hidden)';
      await page.locator(panel).waitFor();
      await shot(workspace);
      assert.deepEqual(await badButtons(panel + ' button'), [], workspace + ' actions must be reachable');
      if (workspace === 'layout') {
        assert.ok(await page.locator('#btn-floor-height').isHidden(), 'floor height belongs to the inspector');
      }
      if (workspace === 'collections') {
        await page.locator('#device-list-empty').waitFor();
        assert.equal(await page.innerText('#device-list-title'), '设备合集');
        assert.ok(await page.locator('#device-list-new-collection').isVisible());
        assert.equal(await page.innerText('#device-list-scope-all'), '查找设备');
        await click('#device-list-scope-all');
        await page.locator('.existing-device-row[data-id="main-light"]').waitFor();
        assert.equal(await page.innerText('#device-list-title'), '查找设备');
        assert.ok(await page.locator('#device-list-scopes').isHidden());
        assert.equal(await page.getAttribute('#device-list-scope-collections', 'aria-label'), '返回设备合集');
        assert.deepEqual(await badButtons(panel + ' .panel-header button'), [], 'device lookup header actions must be reachable');
        await shot('find-device');
        await click('#device-list-scope-collections');
        await page.locator('#device-list-panel[data-list-scope="collections"] #device-list-empty').waitFor();
      }
      await click(panel + ' .panel-header .icon-btn:visible');
      await page.locator('#editor-library').waitFor({ state: 'hidden' });
    }
    assert.equal(await page.locator('#editor-workspaces [data-workspace="scenes"]').count(), 0);
    if (await page.locator('#editor-inspector-toggle[aria-expanded=false]').isVisible()) await click('#editor-inspector-toggle');
    assert.deepEqual(await badButtons('#editor-inspector-header button'), [], 'all right-hand tabs fit the inspector');
    assert.equal(await page.innerText('#editor-inspector-header #btn-floor-scenes'), '本层场景');
    await click('#btn-floor-scenes');
    await page.locator('#panel-dock > #floor-scene-manager').waitFor();
    assert.ok(await page.locator('#editor-floor-properties').isHidden());
    await shot('scenes');
    await click('#floor-scene-control-points');
    await page.locator('#device-list-panel[data-list-scope="scenes"]').waitFor();
    assert.ok(await page.locator('#device-list-scopes').isHidden());
    assert.ok(await page.locator('#device-list-scope-collections').isHidden());
    await shot('scene-devices');
    await click('#device-list-close');
    await click('#editor-properties-toggle');
    assert.ok(await page.locator('#floor-scene-manager').isHidden());
    if (!touch) {
      const bed = floor.furniture.find(f => f.type === 'bed');
      await click('#editor-favorites [data-object-id="' + bed.id + '"]');
      await page.locator('#edit-panel').waitFor();
      assert.equal(await page.inputValue('#ep-name'), bed.name);
      await page.keyboard.press('Escape');
    }
    await click('#editor-more-menu summary');
    await shot('more');
    await page.keyboard.press('Escape');
    if (await page.locator('#editor-inspector-toggle[aria-expanded=false]').isVisible()) await click('#editor-inspector-toggle');
    const inlineName = page.locator('#editor-floor-name-input');
    await inlineName.waitFor();
    assert.equal(await inlineName.inputValue(), floor.name);
    await inlineName.fill('    ');
    await click('#editor-floor-name-apply');
    assert.match(await page.innerText('#editor-floor-name-input-error'), /不能为空/);
    assert.equal(await name(), floor.name);
    await inlineName.fill('  一层  ');
    await inlineName.press('Enter');
    assert.equal(await inlineName.inputValue(), floor.name);
    assert.ok(await page.isDisabled('#btn-undo'), 'a trimmed, unchanged name adds no history');
    await inlineName.fill('另一份草稿');
    await rename();
    const field = page.locator('#floor-rename-name');
    assert.equal(await field.inputValue(), floor.name);
    await field.fill('未提交');
    await page.keyboard.press('Escape');
    assert.equal(await name(), floor.name);
    await rename();
    await field.press('Enter');
    assert.ok(await page.isDisabled('#btn-undo'), 'unchanged name must not add history');
    await rename();
    await field.fill('  ');
    await click('#floor-rename-dialog button[type=submit]');
    assert.match(await page.innerText('#floor-rename-error'), /不能为空/);
    await field.fill('  客厅与书房  ');
    assert.equal(await page.innerText('#floor-rename-error'), '');
    await shot('rename');
    await field.press('Enter');
    assert.equal(await name(), '客厅与书房');
    await page.waitForFunction(() => document.querySelector('#editor-floor-name-input').value === '客厅与书房');
    await click('#btn-undo');
    assert.equal(await name(), floor.name);
    assert.equal(await inlineName.inputValue(), floor.name);
    await click('#btn-redo');
    assert.equal(await name(), '客厅与书房');
    assert.equal(await inlineName.inputValue(), '客厅与书房', 'redo and the inspector update together');
    await inlineName.fill('  书房与露台  ');
    if (touch) await click('#editor-floor-name-apply');
    else await inlineName.press('Enter');
    assert.equal(await inlineName.inputValue(), '书房与露台');
    assert.equal(await name(), '书房与露台');
    await click('#btn-undo');
    await page.waitForFunction(() => document.querySelector('#editor-floor-name-input').value === '客厅与书房');
    await click('#btn-redo');
    await page.waitForFunction(() => document.querySelector('#editor-floor-caption').textContent === '书房与露台');
    assert.equal(await inlineName.inputValue(), '书房与露台');
    assert.deepEqual(await badButtons('#editor-floor-properties .editor-floor-row > button'), []);
    await shot('floor-properties');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok(), { timeout: 12000 });
    if (touch) await click('#btn-save');
    await saved;
    await page.locator('#autosave-indicator[data-save-state=server]').waitFor({ state: 'attached' });
    assert.deepEqual(await badButtons(), [], 'save feedback must not push controls outside the viewport');
    await shot('after-save');
    await page.reload();
    await ready();
    await click('#btn-edit-toggle');
    assert.equal(await name(), '书房与露台', 'SQLite reload');
    if (!touch) await inlineName.fill('未应用的草稿');
    await click('#editor-floor-menu summary');
    assert.equal(await page.innerText('#floor-switcher [aria-current=true]'), '书房与露台');
    assert.equal(await page.innerText('#floor-switcher [data-floor-id="' + other.id + '"]'), other.name);
    assert.deepEqual(await badButtons('#floor-switcher .floor-delete'), [], 'each floor has a reachable delete button');
    assert.equal(await page.locator('#floor-switcher .floor-delete:visible').count(), 2);
    await shot('saved');
    if (!touch) {
      await click('#floor-switcher [data-floor-id="' + other.id + '"]');
      await page.locator('#editor-favorites button').first().waitFor();
      await page.waitForFunction(id => document.querySelector('#editor-floor-name').textContent === id, other.name);
      await page.waitForFunction(id => document.querySelector('#editor-floor-name-input').value === id, other.name);
      const objects = await page.locator('#editor-favorites button').evaluateAll(nodes => nodes.map(node => node.dataset.objectId));
      assert.ok(objects.length && objects.every(id => other.furniture.some(item => item.id === id)), 'only current floor shortcuts');
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
});

test('floor list deletion protects frozen and last floors, preserves the active scene, and persists', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, hasTouch] of [[1440, 900, false], [768, 1024, true]]) {
    const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch });
    seedSQLite(context, {
      version: 5, activeFloorId: 'c', floors: ['a','b','c'].map(id => ({
        id, name: id.toUpperCase(), floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
        devices: [{ id: 'light-' + id, name: '主灯', type: 'light', x: 1, y: 2, z: 1 }],
      })),
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(7000);
    const press = selector => hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
    const menu = '#editor-floor-menu summary';
    const remove = id => '#floor-switcher .floor-delete[data-delete-floor-id=' + id + ']';
    const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const snapshot = () => page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { orbit } = await import('/js/scene.js');
      const { historyState } = await import('/js/undo.js');
      return { active: state.activeFloorId, floors: state.floorsStore.map(f => f.id),
        devices: state.devices.map(d => d.id), pan: [orbit.panX, orbit.panY], history: historyState() };
    });
    const confirm = async () => {
      const saved = page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok());
      await press('#modal-confirm');
      await saved;
    };
    await page.goto('/');
    await ready();
    assert.equal(await page.locator('#floor-switcher .floor-delete:visible').count(), 0, 'preview has no delete buttons');
    await press('#btn-edit-toggle');
    await page.evaluate(async () => (await import('/js/canvas-layers.js')).setKindFrozen('wall', true));
    await press(menu);
    await press('#floor-switcher [data-floor-id=a]');
    await page.locator('#btn-rename-floor:enabled').waitFor({ state: 'attached' });
    assert.equal(await page.evaluate(async () => {
      (await import('/js/scene.js')).orbit.shiftProjection(70, 40);
      return (await import('/js/floors.js')).renameCurrentFloor('新一层');
    }), '');
    const before = await snapshot();
    assert.equal(before.active, 'a');
    assert.equal(before.history.undo, 1);
    assert.notDeepEqual(before.pan, [0, 0]);
    await press(menu);
    assert.ok(await page.isDisabled(remove('c')), 'inactive frozen floor stays protected');
    assert.ok(await page.isEnabled(remove('a')));
    assert.equal(await page.getAttribute(remove('b'), 'aria-label'), '删除楼层「B」');
    await press(remove('b'));
    assert.match(await page.innerText('#modal-message'), /「B」.*无法撤销/);
    await press('#modal-cancel');
    assert.deepEqual(await snapshot(), before, 'cancel does not switch or delete');
    await press(menu);
    await press(remove('b'));
    await confirm();
    assert.deepEqual(await snapshot(), { ...before, floors: ['a', 'c'] });
    await press(menu);
    await press(remove('a'));
    assert.match(await page.innerText('#modal-message'), /「新一层」/);
    await confirm();
    assert.deepEqual((await snapshot()).devices, ['light-c'], 'deleting the active floor loads the neighbor');
    await page.evaluate(async () => (await import('/js/canvas-layers.js')).setKindFrozen('wall', false));
    await press(menu);
    assert.ok(await page.isDisabled(remove('c')), 'the last floor cannot be removed');
    assert.ok(await page.isDisabled('#btn-delete-floor'));
    await page.reload();
    await ready();
    const saved = await snapshot();
    assert.equal(saved.active, 'c');
    assert.deepEqual(saved.floors, ['c']);
    assert.deepEqual(saved.devices, ['light-c']);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
