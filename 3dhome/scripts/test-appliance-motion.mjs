import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const air = ['wallAc', 'wallAcOak', 'wallAcWhite'];
const fans = ['fan', 'fanWhite'];
const models = [...air, ...fans].map((type, i) => ({
  id: type, type, name: type, x: (i % 3 - 1) * 3, y: 0, z: i < 3 ? -2 : 2, rotY: 0,
  entityId: (i < 3 ? 'climate' : 'fan') + '.test_' + i,
}));
const thermostat = { id: 'heat', type: 'climate', name: '地暖', layerId: 'env',
  entityId: 'climate.floor_heating', x: 2, y: 1, z: 2, room: '卧室' };

test('预览电器：空调气流、风扇转速、地暖启停、离线恢复与减少动态效果', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1366, height: 850 }, reducedMotion: 'no-preference' });
  t.after(() => context.close());
  seedSQLite(context, { version: 5, activeFloorId: 'f', floors: [{
    id: 'f', name: '1F', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
    furniture: models, devices: [thermostat], zones: [{ id: 'bed', name: '卧室',
      points: [{ x: 1, z: 1 }, { x: 4, z: 1 }, { x: 4, z: 3 }, { x: 1, z: 3 }] }],
  }] });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/Shader Error|VALIDATE_STATUS false/.test(message.text())) errors.push(message.text());
  });
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.evaluate(async ({ models, thermostat, fans }) => {
    const { Box3, Raycaster, Vector3 } = await import('three');
    const { home, entities, furnitureGroup } = await import('/js/scene.js');
    const { ha } = await import('/js/devices-panel.js');
    ha.status = 'connected'; ha.ready = true;
    window.commands = [];
    ha.callService = async (...args) => window.commands.push(args);
    window.emit = (mode, action, heat) => {
      for (const { id, entityId } of models) {
        const fan = fans.includes(id);
        const state = fan && !['off', 'unavailable'].includes(mode) ? 'on' : mode;
        const attributes = fan ? { percentage: id === 'fan' ? 20 : 90, supported_features: 1 }
          : { hvac_modes: ['off', 'cool', 'heat', 'fan_only', 'dry'], hvac_action: action, temperature: 23 };
        ha.states.set(entityId, { entity_id: entityId, state, attributes });
      }
      ha.states.set(thermostat.entityId, { entity_id: thermostat.entityId,
        state: ['off', 'unavailable'].includes(mode) ? mode : 'heat',
        attributes: { hvac_modes: ['off', 'heat'], hvac_action: heat, temperature: 22 } });
      for (const fn of ha.listeners) fn(null, null, null, { full: true });
    };
    window.effects = () => {
      const groups = home.getObjectByName('appliance-effects')?.children || [];
      return Object.fromEntries(groups.filter(g => g.visible && g.userData.applianceId)
        .map(g => [g.userData.applianceId, g]));
    };
    window.heating = () => home.getObjectByName('floor-heating');
    window.pickAC = () => {
      const ac = entities.get('wallAc');
      const box = new Box3().setFromObject(ac);
      const ray = new Raycaster(box.getCenter(new Vector3()).add(new Vector3(0, 0, 1)), new Vector3(0, 0, -1));
      const effects = home.getObjectByName('appliance-effects');
      const hit = ray.intersectObjects(effects ? [effects, furnitureGroup] : [furnitureGroup], true)[0];
      return { bounds: [box.min.toArray(), box.max.toArray()], id: hit?.object.userData.entityRoot?.userData.id };
    };
    // Compare rendered components, not just the mode flags or label text.
    window.sample = () => {
      const flow = {};
      for (const [id, group] of Object.entries(window.effects())) {
        const streams = group.getObjectByName('air-streams');
        const { phase, strength, speed, tint } = streams.material.uniforms;
        const lit = group.children.some(node => node.visible && node.material?.isMeshBasicMaterial
          && node.material.opacity > .1 && node.material.color.equals(tint.value));
        flow[id] = { phase: phase.value, strength: strength.value, speed: speed.value,
          lit, visible: streams.visible, warm: tint.value.r > tint.value.b };
      }
      return { flow, blades: fans.map(id => entities.get(id).getObjectByName('fanBlades').rotation.z),
        phase: window.heating()?.material.uniforms.phase.value };
    };
  }, { models, thermostat, fans });

  async function set(mode, action, heat, expected) {
    await page.evaluate(values => window.emit(...values), [mode, action, heat]);
    await page.waitForFunction(({ expected, heat }) => {
      const groups = window.effects();
      return Object.keys(groups).length === Object.keys(expected).length
        && Object.entries(expected).every(([id, mode]) => groups[id]?.userData.mode === mode)
        && !!window.heating() === (heat === 'heating');
    }, { expected, heat });
  }
  const modes = mode => Object.fromEntries([...air.map(id => [id, mode]), ...fans.map(id => [id, 'fan'])]);
  const pair = () => page.evaluate(async () => {
    const first = window.sample();
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    return [first, window.sample()];
  });
  await set('off', 'off', 'off', {});
  const original = await page.evaluate(() => window.pickAC());
  assert.equal(original.id, 'wallAc');
  await set('cool', 'cooling', 'heating', modes('cool'));
  await page.waitForFunction(() => window.heating()?.material.uniforms.strength.value === 1
    && Object.values(window.sample().flow).every(stream => stream.strength > .9));
  assert.deepEqual(await page.evaluate(() => {
    const { min, max } = window.heating().geometry.boundingBox;
    return [min.x, max.x, min.z, max.z];
  }), [1, 4, 1, 3], 'heat stays in its assigned room');
  assert.deepEqual(await page.evaluate(() => window.pickAC()), original, 'effects leave model bounds and picking unchanged');
  const [a, b] = await pair();
  for (const { id } of models) {
    assert.ok(a.flow[id].lit && a.flow[id].visible && !a.flow[id].warm, id + ' lights up and blows cool air');
    assert.notEqual(a.flow[id].phase, b.flow[id].phase, id + ' animates after the fade');
  }
  assert.ok(b.flow.fanWhite.speed > b.flow.fan.speed, 'faster airflow at higher HA speed');
  assert.notEqual(a.phase, b.phase, 'the floor pulses when actively heating');
  const [slow, fast] = b.blades.map((v, i) => Math.abs(v - a.blades[i]));
  assert.ok(slow > 0 && fast > slow, 'faster blades at higher HA speed');

  await set('heat', 'heating', 'idle', modes('heat'));
  await page.waitForFunction(() => window.sample().flow.wallAc.warm);
  await set('heat', 'idle', 'idle', { fan: 'fan', fanWhite: 'fan' });
  await set('dry', 'drying', 'idle', modes('dry'));
  await set('fan_only', 'fan', 'heating', modes('fan_only'));
  await set('unavailable', null, null, {});
  const [lost, waiting] = await pair();
  assert.deepEqual(lost.blades, waiting.blades, 'offline fan stops even when last confirmed on');
  await set('cool', 'cooling', 'heating', modes('cool'));
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => !window.heating() && !Object.keys(window.effects()).length);
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => !!window.heating() && !!window.effects().wallAc);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await set('heat', 'heating', 'heating', modes('heat'));
  const [still, later] = await pair();
  assert.ok(Object.values(still.flow).every(f => f.lit), 'reduced motion retains the running highlights');
  assert.deepEqual(still, later, 'static feedback, no moving air, blades or heat waves');
  await set('off', 'off', 'off', {});
  assert.deepEqual(await page.evaluate(() => window.commands), []);
  assert.deepEqual(errors, []);
});

test('净化器从顶盖向上送风，排气扇从下方吸风；风量、停机、离线和视图隔离', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  t.after(() => context.close());
  const floorBounds = { minX: -3, maxX: 3, minZ: -2, maxZ: 2 };
  seedSQLite(context, { version: 5, activeFloorId: 'main', floors: [
    { id: 'main', name: '一层', floorBounds, devices: [
      { id: 'air', name: '净化器', type: 'fan', modelId: 'air-purifier-white', x: -1.15, y: 0, z: 0,
        rotY: .45, scale: { x: 1.2, y: 1.2, z: 1.2 }, on: false, brightness: 35 },
      { id: 'vent', name: '排气扇', type: 'fan', modelId: 'exhaust-fan', x: 1.15, y: 2.35, z: 0,
        entityId: 'fan.vent', on: true, brightness: 90 },
      { id: 'no-model', name: '无模型', type: 'fan', x: 0, z: 0, on: true, brightness: 80 },
    ] },
    { id: 'other', name: '二层', floorBounds },
  ] });
  const page = await context.newPage(), errors = [];
  const output = await mkdtemp(join(tmpdir(), '3dhome-airflow-'));
  t.diagnostic('Airflow screenshots: ' + output);
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (/Shader Error|VALIDATE_STATUS false/.test(msg.text())) errors.push(msg.text()); });
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.evaluate(async () => {
    const { home, entities, orbit, camera } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const { ha, toggleDevicePower, controlDevice } = await import('/js/devices-panel.js');
    const { Raycaster, Vector3 } = await import('three');
    window.commands = [];
    ha.callService = async (...args) => window.commands.push(args);
    window.emitVent = (status, percentage) => {
      ha.ready = true;
      ha.status = 'connected';
      const entity_id = 'fan.vent', previous = ha.getState(entity_id);
      const next = { entity_id, state: status, attributes: { percentage } };
      ha.states.set(entity_id, next);
      for (const fn of ha.listeners) fn(entity_id, next, previous);
    };
    const effects = () => home.getObjectByName('appliance-effects');
    const streams = id => effects()?.children.find(g => g.userData.applianceId === id)?.getObjectByName('air-streams');
    window.wind = id => streams(id)?.material.uniforms;
    window.checkWind = id => {
      const stream = streams(id), model = entities.get(id);
      const ray = new Raycaster(model.position.clone().add(new Vector3(0, 3, 0)), new Vector3(0, -1, 0));
      return [stream.position.y, stream.visible, stream.parent.matrixWorld.equals(model.matrixWorld),
        ray.intersectObject(model).length > 0, ray.intersectObject(effects()).length];
    };
    window.qa = { state, ha, toggleDevicePower, controlDevice, effects, streams };
    orbit.target.set(0, 1.2, 0);
    camera.position.set(0, 3.8, 4.4);
    orbit.update();
  });
  assert.equal(await page.evaluate(() => qa.effects().children.length), 0, 'no unbound ghost or stale HA effect');
  await page.evaluate(() => { qa.toggleDevicePower('air'); emitVent('on', 90); });
  await page.waitForFunction(() => wind('air')?.strength.value > 0 && wind('air').strength.value < 1);
  await page.waitForFunction(() => wind('air')?.strength.value === 1 && wind('vent')?.strength.value === 1);
  for (const [id, y] of [['air', .64], ['vent', -.07]]) {
    assert.deepEqual(await page.evaluate(id => checkWind(id), id), [y, true, true, true, 0], id + ': aligned, unpickable streams');
  }
  await page.waitForFunction(() => wind('air').phase.value > 0 && wind('vent').phase.value < 0);
  const [air, vent] = await page.evaluate(() => ['air', 'vent'].map(id => wind(id).vertical.value));
  assert.ok(air > 0 && vent < 0, 'both flows stay on the room side of their vents');
  await page.screenshot({ path: join(output, 'running.png') });
  await page.evaluate(() => { qa.controlDevice('air', { brightness: 100 }); emitVent('on', 25); });
  await page.waitForFunction(() => wind('air').speed.value > .98 && wind('vent').speed.value < .27);
  assert.ok(await page.evaluate(([air, vent]) => wind('air').vertical.value > air &&
    wind('vent').vertical.value > vent && wind('vent').vertical.value < 0, [air, vent]));
  await page.evaluate(() => {
    window.resources = new Set();
    for (const mesh of qa.streams('air').parent.children) {
      for (const resource of [mesh.material, mesh.geometry]) {
        resources.add(resource);
        resource.addEventListener('dispose', () => resources.delete(resource));
      }
    }
    qa.toggleDevicePower('air');
    qa.ha.status = 'disconnected';
  });
  await page.waitForFunction(() => wind('air')?.strength.value < 1 && wind('air').strength.value > 0);
  await page.waitForFunction(() => !wind('air') && !wind('vent'));
  assert.equal(await page.evaluate(() => resources.size), 0, 'stopped devices release their geometries and materials');
  await page.screenshot({ path: join(output, 'off.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { qa.toggleDevicePower('air'); emitVent('on'); });
  await page.waitForFunction(() => wind('air')?.strength.value === 1 && wind('vent')?.speed.value === .6);
  assert.equal(await page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise(requestAnimationFrame);
      if (wind('air').phase.value || wind('vent').phase.value) return false;
    }
    return true;
  }), true, 'an on/off-only fan still shows static feedback under reduced motion');
  for (const [status, percentage] of [['on', 0], ['off', 80], ['unavailable', 70]]) {
    await page.evaluate(values => emitVent(...values), [status, percentage]);
    await page.waitForFunction(() => !wind('vent') && !!wind('air'));
    await page.evaluate(() => emitVent('on', 70));
    await page.waitForFunction(() => !!wind('vent'));
  }
  for (const [selector, active] of [['#btn-view-plan', false], ['#btn-view-3d', true],
    ['#btn-edit-toggle', false], ['#btn-edit-toggle', true], ['#floor-switcher .all-btn', false]]) {
    await page.click(selector);
    await page.waitForFunction(active => !qa.state.viewTweening && (active ? !!wind('air') && !!wind('vent') : !qa.effects()), active);
  }
  assert.deepEqual(await page.evaluate(() => commands), []);
  assert.deepEqual(errors, []);
});
