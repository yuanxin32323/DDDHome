/** Isolated, disposable layout. No real HA requests or browser state. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';
import { areaAt, areaCenter, areaFillOverrides, areaNameBox, assignDeviceArea, containsPoint, validAreaBoundary } from '../js/areas.js';
import { layoutContentCount } from '../js/storage.js';

const rect = (x1, z1, x2, z2) => [{x:x1,z:z1},{x:x2,z:z1},{x:x2,z:z2},{x:x1,z:z2}];

test('area fill accepts hex and whole transparency percentages; defaults stay implicit', () => {
  assert.deepEqual(areaFillOverrides({}), {});
  assert.deepEqual(areaFillOverrides({fillColor:'#3a4a5c',fillTransparency:84}), {});
  assert.deepEqual(areaFillOverrides({fillColor:'#7f9bad',fillTransparency:0}), {fillColor:'#7F9BAD',fillTransparency:0});
  assert.deepEqual(areaFillOverrides({fillColor:'red',fillTransparency:100}), {fillTransparency:100});
  for (const fillTransparency of [-1, 101, .5, '20', null]) {
    assert.deepEqual(areaFillOverrides({fillColor:'#123',fillTransparency}), {});
  }
});

async function fills(page, floor = 'studio') {
  return page.evaluate(async floor => {
    const { zonesGroup } = await import('/js/scene.js');
    return zonesGroup.children.filter(item => item.userData.kind === 'zone' && item.userData.floorId === floor).map(item => [
      item.material.color.getHexString(), item.material.opacity,
    ]);
  }, floor);
}

// Sample unobstructed floor on both sides, away from names, furniture and grid lines.
async function areaHighlights(page) {
  return page.evaluate(() => {
    const { renderer, renderFrame, camera, orbit } = window.areasTest.scene;
    renderFrame(true);
    const gl = renderer.getContext();
    return [-2.5, 2.5].map(x => {
      const p = orbit.target.clone().set(x, .025, -1.5).project(camera);
      const rgba = new Uint8Array(4);
      gl.readPixels((1 + p.x) * gl.drawingBufferWidth / 2, (1 + p.y) * gl.drawingBufferHeight / 2,
        1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return rgba[1] - rgba[0];
    });
  });
}

async function alarm(page, state) {
  await page.evaluate(async state => {
    const { ha } = await import('/js/devices-panel.js');
    ha.ready = true;
    ha.status = 'connected';
    const entity_id = 'binary_sensor.mock_door';
    const previous = ha.getState(entity_id);
    const next = {entity_id, state, attributes:{}};
    ha.states.set(entity_id, next);
    for (const listener of ha.listeners) listener(entity_id, next, previous);
  }, state);
}

const original = ['3a4a5c', .16], custom = ['30bca5', .63];

async function exerciseAreaFill(page) {
  await page.locator('[data-workspace=layout]').click();
  await page.locator('#floor-area-list [data-area-id=living]').click();
  const color = page.locator('#zone-fill-color'), slider = page.locator('#zone-fill-transparency');
  const reset = page.locator('#zone-fill-reset');
  assert.equal(await color.inputValue(), '#3a4a5c');
  assert.equal(await slider.inputValue(), '84');
  assert.ok(await reset.isDisabled());
  assert.deepEqual(await fills(page), [original, original]);
  await color.fill('#30bca5');
  await slider.evaluate(input => {
    for (const value of [73, 59, 37]) {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles:true }));
    }
    input.dispatchEvent(new Event('change', { bubbles:true }));
  });
  assert.equal(await page.textContent('#zone-fill-value'), '37%');
  assert.deepEqual(await fills(page), [custom, original], 'the neighbouring area keeps its own material');
  await page.locator('#btn-undo').click();
  assert.equal(await color.inputValue(), '#30bca5');
  assert.equal(await slider.inputValue(), '84', 'one undo reverses the full slider movement');
  await page.locator('#btn-redo').click();
  assert.deepEqual(await fills(page), [custom, original]);
  await reset.click();
  assert.deepEqual(await fills(page), [original, original]);
  await page.locator('#btn-undo').click();
  await alarm(page, 'on');
  assert.deepEqual(await fills(page), [['ff3344', .09], original], 'security wins over the idle fill');
  await alarm(page, 'off');
  assert.deepEqual(await fills(page), [custom, original], 'clearing the alarm restores the custom fill');
}

test('ownership uses true polygon, including boundaries, subareas and manual overrides', () => {
  const area = { name:'L', points: [{x:0,z:0},{x:5,z:0},{x:5,z:1},{x:1,z:1},{x:1,z:6},{x:0,z:6}] };
  const nook = { name:'小区', points: rect(.1,2,.9,3) };
  assert.equal(validAreaBoundary(area.points), true);
  assert.equal(validAreaBoundary([{x:0,z:0},{x:4,z:4},{x:0,z:5},{x:2,z:0}]), false);
  assert.ok(containsPoint(area.points, areaCenter(area.points)));
  assert.equal(areaAt([area], {x:3,z:3}), null);
  assert.equal(areaAt([area], {x:5,z:1}), area);
  assert.equal(areaAt([nook,area], {x:.5,z:2.6}), nook);
  const light = {x:.5,y:2.4,z:2.5,room:''};
  assignDeviceArea(light, [area,nook]);
  assert.equal(light.room, nook.name);
  light.x = 10;
  assignDeviceArea(light, [area,nook]);
  assert.equal(light.room, '');
  const manual = {x:.5,z:2.5,room:'缓存名称',zoneId:'main'};
  assignDeviceArea(manual, [{...area,id:'main'},nook]);
  assert.equal(manual.room, area.name);
  assert.ok(layoutContentCount({ version: 5, floors: [{ id: 'ground', zones: [area] }] }) > 0);
});

test('floor lettering stays inside long, narrow and concave boundaries', () => {
  const concave = [{x:0,z:0},{x:5,z:0},{x:5,z:1},{x:1,z:1},{x:1,z:6},{x:0,z:6}];
  for (const points of [concave, rect(1,1,1.4,5), rect(-12,1,-1,1.5)]) {
    for (const aspect of [.7, 1.8, 10]) {
      const { x, z, width, height } = areaNameBox(points, aspect, .45);
      assert.deepEqual({ x, z }, areaCenter(points));
      assert.ok(height > 0 && height <= .45);
      for (const corner of rect(x-width/2,z-height/2,x+width/2,z+height/2)) assert.ok(containsPoint(points, corner));
    }
  }
});

test('floor lettering, custom fills, security, cross-area moves, history and SQLite round trip', async t => {
  const app = await testApplication(t);
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-areas-'));
  t.diagnostic('Area screenshots: ' + output);
  const page = await browser.newPage({ viewport:{width:1440,height:900}, reducedMotion:'reduce' });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  await page.route('**/*', route => new URL(route.request().url()).origin === app.base ? route.continue() : route.abort());
  await page.routeWebSocket(/.*/, ws => ws.close());
  app.store.savePreferences({ guided: true });
  const fixture = {
    id:'studio', name:'1F', floorBounds:{minX:-5,maxX:5,minZ:-4,maxZ:4},
    walls:[[-5,-4,5,-4],[5,-4,5,4],[5,4,-5,4],[-5,4,-5,-4],[0,-4,0,4]].map(([x1,z1,x2,z2],i)=>({id:'w'+i,x1,z1,x2,z2})),
    zones:[{ id:'living', name:'客厅', x:-4,z:1, entityId:'binary_sensor.mock_door', points:rect(-4.8,-3.8,-.2,3.8) },
      {id:'old-right',name:'书房',x:25,z:0,entityId:null,points:[]}],
    furniture:[{id:'seat',name:'沙发',type:'sofa',x:-2.5,z:2},{id:'fan',name:'风扇',type:'fan',x:3.6,z:2}],
    devices:[], deviceCollections:[],
  };
  app.store.saveLayout({version:5,activeFloorId:'studio',floors:[fixture]});
  const click = selector => page.locator(selector).first().click();
  const waitReady = () => page.locator('#boot-loader').waitFor({state:'hidden',timeout:20000});
  const snap = name => page.screenshot({path:path.join(output, name+'.png')});
  const lettering = () => page.evaluate(() => {
    const { zonesGroup } = window.areasTest.scene;
    return zonesGroup.children.flatMap(zone => zone.children.filter(child => child.userData.kind === 'zone-name')
      .map(text => {
        const pos = text.getWorldPosition(text.position.clone());
        const normal = text.getWorldDirection(text.position.clone());
        if (!text.material.map?.isCanvasTexture || Math.abs(normal.y - 1) > .001 || pos.y <= 0 || pos.y > .04)
          throw Error('area name must be a ground-plane texture');
        return [text.name, +pos.x.toFixed(3), +pos.z.toFixed(3)];
      }));
  });
  const read = () => page.evaluate(() => {
    const {state} = window.areasTest;
    return {devices:state.devices, zones:state.zones, hasRooms:"rooms" in state, selected:state.selectedZoneId};
  });
  const project = (x,z) => page.evaluate(([x,z]) => {
    const {camera,canvas,orbit} = window.areasTest.scene;
    const v = orbit.target.clone().set(x,0,z).project(camera);
    return [(1+v.x)*canvas.clientWidth/2,(1-v.y)*canvas.clientHeight/2];
  }, [x,z]);
  async function drag(selector,x,z,area) {
    const locator = page.locator(selector).first();
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
    await page.mouse.down();
    const [px,py] = await project(x,z);
    await page.mouse.move(px,py,{steps:12});
    if (area) assert.ok((await page.innerText('.device-drag-ghost')).includes(area));
    await page.mouse.up();
  }
  const input = async (selector, value) => {
    await page.fill(selector,value);
    await page.locator(selector).press('Tab');
  };
  try {
    await page.goto(app.base);
    await waitReady();
    await page.evaluate(async () => {
      window.areasTest = {state:(await import('/js/state.js')).state,scene:await import('/js/scene.js'),view:await import('/js/view.js')};
    });
    await click('#btn-edit-toggle');
    await click('#btn-view-plan');
    await page.waitForFunction(() => !window.areasTest.view.isViewTweening() && window.areasTest.scene.camera.isOrthographicCamera);
    await click('[data-workspace=layout]');
    await page.locator('[data-tool=zone]').waitFor({state:'visible'});
    assert.equal(await page.locator('[data-tool=zone]').innerText(), '区域');
    assert.equal((await read()).hasRooms, false);
    assert.equal(await page.locator('#room-panel').count(), 0);
    assert.equal(await page.locator('#room-labels, .room-label').count(), 0);
    assert.deepEqual(await lettering(), [['客厅', -2.5, 0]], 'ignore old pin offsets and omit orphan pins');
    await click('#floor-area-list button:has-text("待确认")');
    assert.equal(await page.inputValue('#zone-name'), '书房');
    assert.equal(await page.locator('#zone-environment').isVisible(), false);
    await click('#zone-draw-boundary');
    for (const [x,z] of [[.25,-3.5],[4.5,-3.5],[4.5,3.5],[.25,3.5]]) await page.mouse.click(...await project(x,z));
    await click('[data-draw-action=close]');
    await page.locator('#zone-name').waitFor({ state:'visible' });
    assert.equal(await page.inputValue('#zone-name'), '书房', 'explicit completion keeps the name even when the pin was outside');
    assert.deepEqual((await lettering()).map(item => item[0]), ['客厅','书房'], 'paired pins are not duplicated');
    assert.equal((await read()).zones.length, 2);
    await click('#btn-undo');
    assert.equal((await read()).zones[1].id, 'old-right');
    assert.deepEqual((await read()).zones[1].points, []);
    assert.deepEqual(await lettering(), [['客厅', -2.5, 0]]);
    await click('#btn-redo');
    await click('[data-workspace=layout]');
    await snap('areas');
    await click('#floor-area-list button:has-text("书房")');
    await page.evaluate(() => {
      const map = window.areasTest.scene.zonesGroup.getObjectByName('书房').material.map;
      map.addEventListener('dispose', () => { window.areasTest.oldNameReleased = true; });
    });
    await click('#zone-presets [data-name="主卧"]');
    assert.equal((await read()).zones[1].name, '主卧');
    assert.equal((await lettering())[1][0], '主卧');
    assert.equal(await page.evaluate(() => window.areasTest.oldNameReleased), true, 'renaming frees the old texture');
    await input('#zone-name','书房');
    await snap('area-name');
    const right = await areaHighlights(page);
    await page.mouse.click(...await project(0, 5));
    await page.mouse.click(...await project(-2.5, -1.5));
    await page.locator('#floor-area-list [data-area-id=living][aria-current=true]').waitFor({ state:'attached' });
    const left = await areaHighlights(page);
    assert.ok(left[0] > right[0] + 10 && right[1] > left[1] + 10, 'the tint follows the selected area only');
    await click('#btn-view-3d');
    await page.waitForFunction(() => !window.areasTest.view.isViewTweening() && window.areasTest.scene.camera.isPerspectiveCamera);
    const perspective = await areaHighlights(page);
    assert.ok(perspective[0] > perspective[1] + 10, '3D keeps the selected area highlighted');
    await snap('area-selected-3d');
    await click('#btn-view-plan');
    await page.waitForFunction(() => !window.areasTest.view.isViewTweening() && window.areasTest.scene.camera.isOrthographicCamera);
    await page.mouse.click(...await project(0, 5));
    await page.locator('#floor-area-list [aria-current=true]').waitFor({ state:'detached' });
    assert.deepEqual(await areaHighlights(page), [right[0], left[1]], 'clicking empty space restores both original fills');
    await exerciseAreaFill(page);
    await snap('area-fill');
    await click('[data-workspace=lighting]');
    await drag('#device-catalog-list [data-model-id=none] .device-drag-handle',2.5,-1.7,'书房');
    await page.waitForFunction(() => window.areasTest.state.devices.length === 1);
    const id = (await read()).devices[0].id;
    assert.equal((await read()).devices[0].room, '书房');
    await page.locator('#device-room').waitFor({state:'visible'});
    assert.equal(await page.locator('#device-room option:checked').innerText(),'自动 · 书房');
    await snap('device');
    const marker = '.device-placeholder[data-id="'+id+'"]';
    await drag(marker,-2,-1);
    assert.equal((await read()).devices[0].room, '客厅');
    await click('#btn-undo');
    assert.equal((await read()).devices[0].room, '书房');
    await click('#btn-redo');
    assert.equal((await read()).devices[0].room, '客厅');
    await page.selectOption('#device-room', 'living');
    await drag(marker,2.5,-1.7);
    assert.equal((await read()).devices[0].room, '客厅');
    assert.equal((await read()).devices[0].zoneId, 'living');
    await click('#device-area-auto');
    assert.equal((await read()).devices[0].room, '书房');
    assert.equal((await read()).devices[0].zoneId, undefined);
    await page.selectOption('#device-room', 'old-right');
    await click('[data-workspace=lighting]');
    await drag('#device-catalog-panel .catalog-tiles [data-model-id=ceiling-light-white] .device-drag-handle:visible',2,1.5,'书房');
    await page.waitForFunction(() => window.areasTest.state.devices.length === 2);
    assert.equal((await read()).devices[1].room, '书房');
    await drag('#selection-frame .selection-frame-box',-2,-1.5);
    assert.equal((await read()).devices[1].room, '客厅');
    await click('[data-workspace=layout]');
    await click('#floor-area-list button:has-text("书房")');
    await input('#zone-name','工作间');
    assert.equal((await read()).devices[0].room, '工作间');
    await click('#btn-delete-zone');
    await click('#modal-confirm');
    assert.equal((await read()).devices[0].room, '');
    assert.equal((await read()).devices[0].zoneId, undefined);
    assert.equal((await read()).devices[0].roomAuto, true);
    await click('#btn-undo');
    assert.equal((await read()).devices[0].room, '工作间');
    assert.equal((await read()).devices[0].zoneId, 'old-right');
    await click('#btn-undo');
    assert.equal((await read()).devices[0].room, '书房');
    await click('#btn-redo');
    await click('#editor-layers-toggle');
    await click('[data-freeze="zone"]');
    await snap('freeze');
    await click('#editor-layers-toggle');
    await click('#btn-view-3d');
    await page.waitForFunction(() => !window.areasTest.view.isViewTweening());
    assert.deepEqual((await lettering()).map(item => item[0]), ['客厅','工作间']);
    await snap('area-3d');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      click('#btn-edit-toggle'),
    ]);
    await page.locator('#room-deck [data-room="工作间"] .room-tile').waitFor();
    assert.deepEqual(await lettering(), [], 'editor-only names do not appear in device control mode');
    await snap('grouped');
    const saved = (await app.request('/api/layout')).json().floors[0];
    assert.equal(saved.zones[0].entityId, 'binary_sensor.mock_door');
    assert.equal(saved.zones[0].fillColor, '#30BCA5');
    assert.equal(saved.zones[0].fillTransparency, 37);
    assert.ok(!('fillColor' in saved.zones[1]) && !('fillTransparency' in saved.zones[1]));
    assert.equal(saved.zones[1].name, '工作间');
    assert.equal(saved.zones[1].id, 'old-right');
    assert.equal('rooms' in saved, false);
    assert.equal(saved.devices[0].room, '工作间');
    assert.equal(saved.devices[0].zoneId, 'old-right');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('3dhome-layout'))), []);
    await page.reload();
    await waitReady();
    assert.deepEqual(await fills(page), [custom, original], 'SQLite reload restores each material');
    assert.deepEqual((await page.locator('#room-deck h2 span').allTextContents()).sort(), ['工作间','客厅'].sort());
    await click('[data-mode=devices]');
    await page.locator('#room-deck [data-room="工作间"] .room-tile[data-device="model:fan"]').waitFor();
    await click('#btn-edit-toggle');
    await click('#editor-floor-menu summary');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      click('#btn-copy-floor'),
    ]);
    const copy = (await app.request('/api/layout')).json().floors.at(-1);
    assert.notEqual(copy.id, saved.id);
    assert.equal(copy.devices[0].zoneId, copy.zones.find(z => z.name === '工作间').id);
    assert.notEqual(copy.devices[0].zoneId, 'old-right');
    assert.ok(copy.zones.every(z => !z.entityId && !z.environment));
    await click('#btn-edit-toggle');
    // A second floor can have the same area ID without inheriting its style or its alarm.
    await page.evaluate(async () => {
      const floors = await import('/js/floors.js');
      const layout = floors.serializeLayout();
      layout.floors = layout.floors.slice(0, 1);
      layout.activeFloorId = layout.floors[0].id;
      const { floorBounds, zones } = layout.floors[0];
      layout.floors.push({id:'upstairs', name:'2F', floorBounds, zones:[{id:'living',name:'楼上',points:zones[0].points}]});
      floors.applyLayout(layout);
      window.areasTest = {state:(await import('/js/state.js')).state, scene:await import('/js/scene.js')};
    });
    await click('[data-mode=security]');
    await click('#floor-switcher .all-btn');
    await page.waitForFunction(() => window.areasTest.state.showAllFloors && window.areasTest.scene.orbit.enabled);
    assert.deepEqual(await fills(page), [['ffad42', .26], original], 'missing binding is not an all-clear');
    await alarm(page, 'unavailable');
    assert.deepEqual(await fills(page), [['ffad42', .26], original]);
    await alarm(page, 'off');
    assert.deepEqual(await fills(page), [custom, original]);
    await alarm(page, 'on');
    assert.equal((await fills(page))[0][0], 'ff3344');
    assert.deepEqual(await fills(page, 'upstairs'), [original]);
    await alarm(page, 'off');
    assert.deepEqual(await fills(page), [custom, original]);
    assert.deepEqual(errors, []);
  } catch (error) {
    await snap('failed');
    throw error;
  }
});
