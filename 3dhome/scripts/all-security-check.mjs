import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function allSecurityFlow(browser, baseUrl) {
  const output = process.env.UI_REGRESSION_SCREENSHOTS || join(process.cwd(), 'tmp', 'all-security');
  await mkdir(output, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const floors = await import('/js/floors.js');
        const scene = await import('/js/scene.js');
        const { ha } = await import('/js/devices-panel.js');
        const points = [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }];
        const fixture = (id, height) => ({ id, name: id.toUpperCase(), floorHeight: height,
          walls: [{ id: `${id}-wall`, x1: -3, z1: -3, x2: 8, z2: -3, height },
            { id: `${id}-side`, x1: -3, z1: -3, x2: -3, z2: 3, height },
            { id: `${id}-front`, x1: -3, z1: 3, x2: 8, z2: 3, height: .2 }],
          furniture: [], doors: [], windows: [], deviceCollections: [],
          zones: [{ id: 'shared-area', name: 'Occupancy', points, environment: { temperature: `sensor.${id}_temperature` } },
            { id: 'shared-switch', name: 'Switch area', entityId: `switch.${id}_security`,
              points: points.map(p => ({ x: p.x + 5, z: p.z })) }],
          devices: [{ id: 'shared-sensor', type: 'binary_sensor', deviceClass: 'occupancy',
            name: 'Occupancy', entityId: `binary_sensor.${id}_occupancy`, x: 0, y: 1, z: 0,
            layerId: 'security', on: id === 'f3' }],
          floorBounds: { minX: -4, maxX: 8, minZ: -4, maxZ: 4 } });
        floors.applyLayout({ version: 5, revision: 9999, activeFloorId: 'f3',
          floors: [fixture('f1', 2.8), fixture('f2', 3.8), fixture('f3', 3.2)] });
        ha.status = 'connected'; ha.ready = true;
        for (const floor of state.floorsStore) {
          const temperature = `sensor.${floor.id}_temperature`;
          ha.states.set(temperature, { entity_id: temperature, state: '22',
            attributes: { device_class: 'temperature', unit_of_measurement: '°C' } });
          for (const [domain, suffix, on] of [['binary_sensor', 'occupancy', floor.id === 'f3'], ['switch', 'security', floor.id === 'f1']]) {
            const entity_id = `${domain}.${floor.id}_${suffix}`;
            ha.states.set(entity_id, { entity_id, state: on ? 'on' : 'off', attributes: {} });
          }
        }
        for (const fn of ha.listeners) fn(null, null, null, { full: true });
        window.allSecurityTest = { state, floors, scene, ha };
      });
      await clickEditor(page, '#mode-tabs [data-mode="security"]');
      const snapshot = () => page.evaluate(() => {
        const { scene } = window.allSecurityTest;
        scene.zonesGroup.updateMatrixWorld(true);
        return scene.zonesGroup.children.map(child => {
          const v = child.geometry.attributes.position;
          const local = scene.camera.position.clone().set(v.getX(0), v.getY(0), v.getZ(0));
          local.applyMatrix4(child.matrixWorld);
          return { kind: child.userData.kind, floor: child.userData.floorId,
            zone: child.userData.zoneId, hot: child.userData.occupied,
            y: local.y, visible: child.visible };
        });
      });
      assert.equal((await snapshot()).length, 4, 'single floor shows only its two areas');
      await clickEditor(page, '.floor-button.all-btn');
      await page.waitForTimeout(1250);
      const all = await snapshot();
      assert.equal(all.length, 12, 'All shows a fill and edge for every area on all three floors');
      for (const [floor, y] of [['f1', 0], ['f2', 5.2], ['f3', 11.4]]) {
        const rows = all.filter(row => row.floor === floor);
        assert.equal(rows.length, 4, `${floor}: repeated local IDs remain distinct between floors`);
        for (const row of rows) {
          assert.ok(Math.abs(row.y - y - (row.kind === 'zone' ? .025 : .03)) < .001,
            `${floor}: ${row.kind} follows cumulative floor height, actual ${row.y}`);
          assert.ok(row.visible, 'security mode shows areas');
        }
        const edges = rows.filter(row => row.kind === 'zone-edge');
        assert.equal(edges.find(row => row.zone === 'shared-area').hot, floor === 'f3', 'occupancy stays on its own floor');
        assert.equal(edges.find(row => row.zone === 'shared-switch').hot, floor === 'f1', 'switch binding stays on its own floor');
      }
      await page.screenshot({ path: join(output, `all-security-${viewport.width}x${viewport.height}.png`) });
      for (const mode of ['env', 'lighting', 'security']) {
        await clickEditor(page, `#mode-tabs [data-mode="${mode}"]`);
        assert.ok((await snapshot()).every(row => row.visible === (mode === 'security')), 'mode switch hides/reveals every stacked area');
        assert.equal(await page.locator('.device-label').count(), 0, 'All continues to hide device labels');
      }
      await page.evaluate(() => {
        const { ha } = window.allSecurityTest;
        for (const entity_id of ['binary_sensor.f2_occupancy', 'switch.f3_security']) {
          const previous = ha.states.get(entity_id);
          const next = { ...previous, state: 'on' };
          ha.states.set(entity_id, next);
          for (const fn of ha.listeners) fn(entity_id, next, previous);
        }
      });
      const updated = (await snapshot()).filter(row => row.kind === 'zone-edge');
      assert.deepEqual(updated.filter(row => row.zone === 'shared-area').map(row => row.hot), [false, true, true], 'HA occupancy update affects only the matching floor');
      assert.deepEqual(updated.filter(row => row.zone === 'shared-switch').map(row => row.hot), [true, false, true], 'HA switch update affects only the matching floor');
      const animation = await page.evaluate(async () => {
        const { floors, scene } = window.allSecurityTest;
        const samples = [];
        floors.switchToFloor('f2');
        const start = performance.now();
        await new Promise(resolve => {
          const sample = () => {
            scene.zonesGroup.updateMatrixWorld(true);
            for (const child of scene.zonesGroup.children) {
              const lift = scene.home.children.find(item => item.userData.isStackedFloor && item.userData.floorId === child.userData.floorId);
              const attr = child.geometry.attributes.position;
              const local = scene.camera.position.clone().set(attr.getX(0), attr.getY(0), attr.getZ(0)).applyMatrix4(child.matrixWorld);
              samples.push({ error: Math.abs(local.y - (lift?.position.y || 0) - (child.userData.kind === 'zone' ? .025 : .03)), stacked: !!lift });
            }
            if (performance.now() - start > 1250) resolve(); else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
        return samples;
      });
      assert.ok(animation.some(sample => sample.stacked), 'test observes moving stacked floors during transition');
      assert.ok(animation.every(sample => sample.error < .001), 'area fill and edge track their floor throughout animation');
      const single = await snapshot();
      assert.equal(single.length, 4, 'leaving All discards other floors areas');
      assert.ok(single.every(row => Math.abs(row.y - (row.kind === 'zone' ? .025 : .03)) < .001), 'single floor areas return to ground level');
      assert.equal(await page.evaluate(() => window.allSecurityTest.state.activeFloorId), 'f2');
      assert.deepEqual(errors, []);
      console.log(`All security ${viewport.width}x${viewport.height}: floor elevations, HA isolation, transitions, modes and label suppression passed; ${output}`);
    } finally { await context.close(); }
  }
}
