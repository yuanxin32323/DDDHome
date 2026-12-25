import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const lamp = (id, name, x, z, collectionId, extra) => ({
  id, name, x, y: 1.2, z, type: 'light', layerId: 'lighting', collectionId,
  roomAuto: true, on: false, brightness: 0, ...extra,
});
const zone = (id, name, left, right) => ({ id, name, points: [
  { x: left, z: -3 }, { x: right, z: -3 }, { x: right, z: 3 }, { x: left, z: 3 },
] });
const floor = {
  id: 'floor', name: '一层', floorBounds: { minX: -5, maxX: 5, minZ: -3, maxZ: 3 },
  zones: [zone('living', '客厅', -5, 0), zone('study', '书房', 0, 5)],
  devices: [
    lamp('a', '沙发灯', -3, -1, 'pair'),
    lamp('b', '电视灯带', -1, -1, 'pair', { label: { visible: false } }),
    lamp('c', '主吊灯', -2, 1, null),
    lamp('d', '阅读灯', 1, 1, 'desk'),
    lamp('e', '书柜灯', 3, 1, 'desk'),
  ],
  deviceCollections: [
    { id: 'pair', name: '客厅照明', layerId: 'lighting', x: -3, y: 1.8, z: 0, useAnchorHeight: true },
    { id: 'desk', name: '书桌照明', layerId: 'lighting', x: 2, y: 1, z: 1 },
  ],
};

function organization({ devices, deviceCollections }) {
  return {
    memberships: devices.map(d => [d.id, d.collectionId ?? null]),
    locations: devices.map(d => [d.x, d.y, d.z]),
    hidden: devices.filter(d => d.label?.visible === false).map(d => d.id),
    groups: deviceCollections,
  };
}

test('从单台加入已有合集、Shift 多选新建、筛选全选与切层取消', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const devices = [...floor.devices, lamp('f', '落地灯', 1, -1, null)];
  seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [{ ...floor, devices },
    { id: 'upper', name: '二层', devices: [], deviceCollections: [] }] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  const read = () => page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return { devices: state.devices, groups: state.deviceCollections, selected: state.selectedDeviceId };
  });
  const editor = page.locator('#collection-member-editor');
  const member = id => editor.locator('[data-id="' + id + '"] input');
  const bulb = id => page.locator('#labels .device-label.light-handle[data-id="' + id + '"] .editor-label-face svg');
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.click('#btn-edit-toggle');
  await bulb('c').click();
  await page.click('#selection-action-more');
  await page.click('#selection-action-collection');
  assert.equal(await page.locator('#btn-edit-toggle').isVisible(), false, 'global Done must not mask member confirmation');
  assert.ok(await member('c').isChecked());
  await page.fill('#collection-member-name', '临时名称');
  await member('f').check();
  await page.selectOption('#collection-target', 'pair');
  assert.ok(await member('a').isChecked() && await member('b').isChecked() && await member('c').isChecked());
  await page.selectOption('#collection-target', '');
  assert.equal(await page.inputValue('#collection-member-name'), '临时名称');
  assert.ok(await member('f').isChecked(), 'changing the destination must not erase a previous selection');
  await page.click('#editor-layers-toggle');
  await page.click('#editor-layer-menu [data-layer=labels][data-setting=visible]');
  await page.keyboard.press('Escape');
  assert.ok(await editor.isVisible() && await member('f').isChecked(), 'hiding labels and closing a menu preserve the draft');
  await page.click('#editor-layers-toggle');
  await page.click('#editor-layer-menu [data-layer=labels][data-setting=visible]');
  await page.keyboard.press('Escape');
  await page.click('#collection-member-cancel');
  assert.equal((await read()).selected, 'c');
  await page.click('#selection-action-more');
  await page.click('#selection-action-collection');
  await page.selectOption('#collection-target', 'pair');
  await page.click('#collection-member-apply');
  assert.equal((await read()).devices.find(d => d.id === 'c').collectionId, 'pair');
  await page.click('#btn-undo');
  await bulb('c').click();
  await bulb('f').click({ modifiers: ['Shift'] });
  assert.ok(await member('c').isChecked() && await member('f').isChecked());
  await page.fill('#collection-member-name', '阅读角');
  await page.click('#collection-member-apply');
  const current = await read();
  const groupId = current.groups.find(g => g.name === '阅读角').id;
  assert.deepEqual(current.devices.filter(d => d.collectionId === groupId).map(d => d.id), ['c', 'f']);
  await page.click('#collection-add');
  await page.click('#collection-clear');
  await page.selectOption('#collection-member-room', '客厅');
  await page.click('#collection-select-all');
  assert.equal(await editor.locator('input:checked').count(), 3);
  await page.click('#collection-only-selected');
  assert.equal(await editor.locator('label.device-label-setting:visible').count(), 3);
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const floors = await import('/js/floors.js');
    window.floorReady = id => state.activeFloorId === id && floors.isFloorSceneReady();
    floors.switchToFloor('upper');
  });
  await editor.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#collection-canvas, #collection-pick-bar, body.collection-picking').count(), 0);
  await page.waitForFunction(() => window.floorReady('upper'));
  await page.evaluate(async () => (await import('/js/floors.js')).switchToFloor('floor'));
  await page.waitForFunction(() => window.floorReady('floor'));
  assert.deepEqual((await read()).devices.map(d => d.collectionId), current.devices.map(d => d.collectionId));
  assert.deepEqual(errors, []);
});

test('合集右栏：替换、筛选、取消、转移解散、单步撤销与 SQLite 重载', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const output = await mkdtemp(join(tmpdir(), '3dhome-collection-members-'));
  t.diagnostic('Collection member screenshots: ' + output);
  for (const [width, height, hasTouch] of [[1440, 900, false], [1024, 768, true], [768, 1024, true]]) {
    await t.test(`${width}x${height} ${hasTouch ? 'touch' : 'mouse'}`, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
      const page = await context.newPage(), errors = [];
      let writes = 0;
      page.setDefaultTimeout(8000);
      page.on('pageerror', error => errors.push(error.message));
      const isWrite = request => request.method() === 'PUT' && request.url().endsWith('/api/layout');
      page.on('request', request => { if (isWrite(request)) writes++; });
      const press = selector => hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
      const shot = name => page.screenshot({ path: join(output, `${width}-${name}.png`) });
      const row = id => `#collection-members .collection-member[data-id="${id}"]`;
      const editor = page.locator('#collection-member-editor');
      const choice = id => `#collection-member-editor .device-label-setting[data-id="${id}"]`;
      const checked = id => page.isChecked(choice(id) + ' input[type=checkbox]');
      const apply = '#collection-member-apply';
      const history = () => page.evaluate(async () => (await import('/js/undo.js')).historyState());
      const read = async () => organization(await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        return { devices: state.devices, deviceCollections: state.deviceCollections };
      }));
      const saved = async () => organization((await (await context.request.get('/api/layout')).json()).floors[0]);
      const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const open = async () => {
        await press('#btn-edit-toggle');
        await press('#editor-workspaces [data-workspace="collections"]');
        await page.locator('#device-list-panel[data-list-scope="collections"]').waitFor();
        await press('#device-list-items [data-id="pair"]');
        await page.locator(row('b')).waitFor();
        assert.match(await page.locator(row('b')).innerText(), /电视灯带/, 'members with hidden labels remain accessible');
      };
      const remove = async id => {
        await press(row(id) + ' [data-remove]');
        await editor.waitFor();
        assert.ok(!await checked(id));
        assert.ok(await checked('b'));
        assert.ok(await page.isDisabled(apply), 'a one-device draft cannot be committed');
      };
      const commit = async () => {
        await press(apply);
        await editor.waitFor({ state: 'hidden' });
      };
      const saveAndReload = async expected => {
        await Promise.all([
          page.waitForResponse(response => isWrite(response.request()) && response.ok()),
          press('#btn-save'),
        ]);
        assert.deepEqual(await saved(), expected);
        await page.reload();
        await ready();
        assert.deepEqual(await read(), expected);
      };
      try {
        await page.goto('/');
        await ready();
        await open();
        const before = organization(floor), initial = await history();
        assert.deepEqual(await read(), before);
        await shot('members');
        await remove('a');
        await press(choice('c'));
        await press('#collection-member-cancel');
        await editor.waitFor({ state: 'hidden' });
        assert.deepEqual(await read(), before);
        assert.deepEqual(await history(), initial);

        await remove('a');
        await page.selectOption('#collection-member-room', '客厅');
        await page.locator(choice('d')).waitFor({ state: 'hidden' });
        await page.fill('#collection-member-search', '吊灯');
        await page.locator(choice('a')).waitFor({ state: 'hidden' });
        await press(choice('c'));
        await page.fill('#collection-member-search', '');
        assert.ok(await checked('b') && await checked('c'));
        await shot('replace');
        assert.deepEqual(await read(), before);
        assert.deepEqual(await saved(), before);
        assert.deepEqual(await history(), initial);
        assert.equal(writes, 0, 'drafts and cancellation do not persist the layout');
        await commit();
        const changed = { ...before, memberships: [['a', null], ['b', 'pair'], ['c', 'pair'], ['d', 'desk'], ['e', 'desk']] };
        assert.deepEqual(await read(), changed);
        assert.deepEqual(await history(), { undo: initial.undo + 1, redo: 0 });
        await press('#btn-undo');
        assert.deepEqual(await read(), before);
        await press('#btn-redo');
        assert.deepEqual(await read(), changed);
        await saveAndReload(changed);

        await open();
        const beforeTransfer = await history(), savedWrites = writes;
        await remove('c');
        assert.match(await page.locator(choice('d')).innerText(), /书桌照明/);
        await press(choice('d'));
        await press(apply);
        await page.locator('#modal-confirm').waitFor();
        const warning = await page.locator('#modal-message').innerText();
        assert.match(warning, /书桌照明/);
        assert.match(warning, /解散/);
        await shot('transfer');
        await press('#modal-cancel');
        await editor.waitFor();
        assert.ok(await checked('d'), 'declining a transfer keeps the draft open for revision');
        assert.deepEqual(await read(), changed);
        assert.deepEqual(await history(), beforeTransfer);
        assert.equal(writes, savedWrites);
        await press(apply);
        await press('#modal-confirm');
        await editor.waitFor({ state: 'hidden' });
        const moved = { ...before, groups: [floor.deviceCollections[0]],
          memberships: [['a', null], ['b', 'pair'], ['c', null], ['d', 'pair'], ['e', null]] };
        assert.deepEqual(await read(), moved, 'dissolution keeps the remaining light and releases it');
        assert.deepEqual(await history(), { undo: beforeTransfer.undo + 1, redo: 0 });
        await press('#btn-undo');
        assert.deepEqual(await read(), changed, 'one undo restores both groups');
        await press('#btn-redo');
        assert.deepEqual(await read(), moved);
        await saveAndReload(moved);
        assert.deepEqual(errors, []);
      } catch (error) {
        await shot('failed');
        throw error;
      }
    });
  }
});
