import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function zoneSelectionFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  const output = await mkdtemp(join(tmpdir(), '3dhome-zone-selection-'));
  const context = await browser.newContext({ viewport });
  seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'zones', idSeq: 20,
    floors: [{ id: 'zones', name: 'Zones', walls: [{ id: 'zone-wall', x1: -2, z1: -1, x2: 2, z2: -1, height: 2.7, thickness: 0.15 },
      { id: 'zone-boundary', x1: -2, z1: 2, x2: 2, z2: 2, height: 2.7, thickness: 0.15 }],
      doors: [], windows: [], devices: [], deviceCollections: [],
      furniture: [{ id: 'zone-box', type: 'box', x: -1, z: 1, rotY: 0 }],
      zones: [{ id: 'zone-area', name: 'Security fixture', points: [{ x: -2.5, z: -2 }, { x: 2.5, z: -2 }, { x: 2.5, z: 2 }, { x: -2.5, z: 2 }] }],
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const point = coords => page.evaluate(async ({ x, y = 0, z }) => {
    const THREE = await import('three');
    const { camera, canvas } = await import('/js/scene.js');
    const v = new THREE.Vector3(x, y, z).project(camera);
    const rect = canvas.getBoundingClientRect();
    return { x: rect.x + (v.x + 1) * rect.width / 2, y: rect.y + (1 - v.y) * rect.height / 2 };
  }, coords);
  const click = async (coords, double = false) => {
    const p = await point(coords);
    assert.equal(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.id, p), 'scene', 'selection uses an unobstructed canvas point');
    if (double) await page.mouse.dblclick(p.x, p.y);
    else await page.mouse.click(p.x, p.y);
  };
  const selection = () => page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return { id: state.selected?.userData.id, zone: state.selectedZoneId };
  });
  const layer = value => page.evaluate(async value => {
    const editor = await import('/js/editor.js');
    editor.setEditorLayer(value); editor.setTool('select'); editor.deselect();
    // Opening properties may pan an occluded selection. Frame the fixture again
    // before testing the next object's independent picking priority.
    (await import('/js/view.js')).fitCameraToLayout();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, value);
  const emitSwitch = state => page.evaluate(async state => {
    const { ha } = await import('/js/devices-panel.js');
    const previous = ha.states.get('switch.security_fixture');
    const next = { ...previous, state };
    ha.states.set(next.entity_id, next);
    for (const fn of ha.listeners) fn(next.entity_id, next, previous);
  }, state);
  const hot = () => page.evaluate(async () => {
    const { zonesGroup } = await import('/js/scene.js');
    return zonesGroup.children.find(child => child.userData.kind === 'zone-edge' && child.userData.zoneId === 'zone-area')?.userData.occupied;
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha.status = 'connected'; ha.ready = true;
      ha.states.set('switch.security_fixture', { entity_id: 'switch.security_fixture', state: 'off', attributes: { friendly_name: 'Security switch' } });
      for (const fn of ha.listeners) fn(null, null, null, { full: true });
    });
    await page.locator('#btn-edit-toggle').click();
    await page.evaluate(async () => (await import('/js/view.js')).setViewMode('plan', { instant: true, silent: true }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const mode of ['layout', 'security']) {
      await layer(mode);
      await click({ x: -1, z: 1 });
      assert.equal((await selection()).id, 'zone-box', `zone fill does not steal furniture clicks in ${mode}`);
      await layer(mode);
      await click({ x: 0, z: -1, y: 2.7 });
      assert.equal((await selection()).id, mode === 'layout' ? 'zone-wall' : undefined, 'walls are selectable only in layout');
      await layer(mode);
      await click({ x: 0.5, z: 0.6 });
      assert.equal((await selection()).zone, 'zone-area', 'a completed single click selects the zone');
      assert.equal(await page.locator('#zone-panel').isVisible(), false, 'single click inside the zone does not steal selection');
      await click({ x: 0.5, z: 0.6 }, true);
      await page.locator('#zone-panel').waitFor({ state: 'visible' });
      assert.equal((await selection()).zone, 'zone-area', `double-click in the polygon opens zone properties in ${mode}`);
      await page.locator('#zone-panel-close').click();
    }
    await page.evaluate(async () => (await import('/js/view.js')).setViewMode('3d', { instant: true, silent: true }));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await click({ x: 0.5, z: 0.6 }, true);
    await page.locator('#zone-panel').waitFor({ state: 'visible' });
    assert.equal((await selection()).zone, 'zone-area', '3D security view also supports zone selection');
    await page.locator('#zone-entity-picker-button').click();
    await page.locator('.entity-picker-search').fill('Security switch');
    await page.locator('.entity-picker-option[data-entity-id="switch.security_fixture"]').click();
    await page.locator('.entity-picker-dialog [data-action="confirm"]').click();
    assert.equal(await page.locator('#zone-entity').inputValue(), 'switch.security_fixture');
    assert.equal(await hot(), false);
    await emitSwitch('on');
    assert.equal(await hot(), true, 'a switch HA event activates the area without a separately placed device');
    await emitSwitch('off');
    assert.equal(await hot(), false, 'a switch HA event clears the area');
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.length), 0, 'zone binding never creates a device');
    await page.screenshot({ path: join(output, 'zone-switch-binding.png') });
    await page.locator('#zone-panel-close').click();
    await page.locator('#btn-undo').click();
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.zones[0].entityId || ''), '');
    await page.locator('#btn-redo').click();
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.zones[0].entityId), 'switch.security_fixture');
    await page.locator('#btn-save').click();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.zones[0].entityId), 'switch.security_fixture', 'switch binding survives reload');
    assert.deepEqual(errors, []);
    console.log(`Zone selection ${viewport.width}x${viewport.height}: plan/3D polygon double-click, furniture/wall priority, switch state without devices, history/reload passed; screenshots: ${output}`);
  } finally { await context.close(); }
  }
}
