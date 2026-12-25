import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';
import { meterSeries, summarizeReading } from '../js/home-insights.js';

const layout = () => ({version:5,activeFloorId:'a',floors:['a','b'].map(id=>({
  id,name:id.toUpperCase(),floorBounds:{minX:-4,maxX:4,minZ:-3,maxZ:3},
  walls:[{id:'wall-'+id,x1:-3,z1:0,x2:3,z2:0,height:2.4,thickness:.1}],
  devices:[{id:'light-'+id,name:'主灯',room:'客厅',type:'light',x:0,y:1,z:1,on:false,brightness:0,entityId:'light.test_'+id}],
}))});
async function setup(t, options = {}, data = layout()) {
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const ctx = await newSQLiteContext(browser,{viewport:{width:1366,height:850},reducedMotion:'reduce', ...options});
  if (data) seedSQLite(ctx,data);
  return async () => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    await p.goto('/');
    await p.locator('#boot-loader').waitFor({state:'hidden'});
    return p;
  };
}
const db = p => p.evaluate(async ()=>(await fetch('./api/layout')).json());
const saved = (p, action) => Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/layout') && r.request().method()==='PUT' && r.ok()),action()]);
const click = (p,s) => p.locator(s).first().click();
const menu = '#editor-floor-menu summary';
const more = async (p, selector) => {
  await click(p,'#editor-more-menu summary');
  await click(p,selector);
};
const live = p => p.evaluate(async ()=>(await import('/js/floors.js')).captureCurrentFloorData());

test('first-use choices clear only the unsaved demo and preserve an existing home',async t=>{
  const buttons = page => page.locator('#guide-overlay button:visible').allTextContents();
  const choices = ['体验示例','从零创建','跳过'];
  const p=await (await setup(t,{guided:false},null))();
  await p.locator('#guide-overlay.visible').waitFor();
  assert.deepEqual(await buttons(p),choices);
  await click(p,'#guide-start [data-start=blank]');
  await p.waitForFunction(() => document.body.classList.contains('view-plan'));
  assert.equal((await live(p)).walls.length,0);
  assert.equal(await p.isVisible('#plan-underlay'),false);
  await p.getByRole('button',{name:'关闭户型工具'}).click();
  await click(p,'#plan-underlay-toggle');
  await p.locator('#plan-underlay[open]').waitFor();
  await click(p,'#underlay-cancel');
  await click(p,'#btn-undo');
  assert.ok((await live(p)).walls.length>0);
  const existing=await (await setup(t,{guided:false}))();
  await existing.locator('#guide-overlay.visible').waitFor();
  assert.deepEqual(await buttons(existing),['跳过']);
  await click(existing,'#guide-skip');
  await click(existing,'#btn-edit-toggle');
  const initial = await live(existing);
  const guide = existing.getByRole('button', {name:'引导',exact:true});
  for (const dismiss of ['跳过','Escape']) {
    await guide.click();
    assert.equal(await existing.innerText('#guide-title'),'从哪里开始？');
    assert.deepEqual(await buttons(existing),choices);
    if (dismiss === 'Escape') await existing.keyboard.press('Escape');
    else await click(existing,'#guide-skip');
    await existing.locator('#guide-overlay').waitFor({state:'hidden'});
    assert.deepEqual(await live(existing),initial);
  }
  await guide.click();
  await click(existing,'#guide-start [data-start=demo]');
  await click(existing,'#modal-cancel');
  assert.deepEqual(await live(existing),initial);
  await guide.click();
  await click(existing,'#guide-start [data-start=blank]');
  await click(existing,'#modal-cancel');
  assert.deepEqual(await live(existing),initial);
  assert.equal((await db(existing)).revision,1);
  await guide.click();
  await click(existing,'#guide-start [data-start=blank]');
  await click(existing,'#modal-confirm');
  await existing.waitForFunction(() => document.body.classList.contains('view-plan'));
  assert.equal((await live(existing)).walls.length,0);
  await existing.getByRole('button',{name:'关闭户型工具'}).click();
  await click(existing,'#editor-more-menu summary');
  assert.ok(await existing.isVisible('#btn-layout-import'));
  await click(existing,'#editor-more-menu summary');
  await click(existing,'#plan-underlay-toggle');
  await existing.locator('#plan-underlay[open]').waitFor();
});

test('tablet placeholders stay tappable, filter is per-floor and never changes the saved devices',async t=>{
  const p=await (await setup(t,{viewport:{width:768,height:1024},hasTouch:true},null))();
  await p.locator('#btn-edit-toggle').tap();
  await p.locator('.device-placeholder').first().waitFor();
  const before=await live(p);
  const markers=p.locator('.device-placeholder:visible');
  const blocked=()=>markers.evaluateAll(nodes=>nodes.flatMap(el=>{
    const b=el.getBoundingClientRect();
    const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
    return el.contains(hit) ? [] : [[el.title,Math.round(b.x),Math.round(b.y),hit?.closest('button')?.title,hit?.parentNode?.id,hit?.className]];
  }));
  for(const mode of ['3d','plan']) {
    await click(p,'#btn-view-'+mode);
    // A reduced-motion camera can finish before the DOM overlay is repainted.
    await p.waitForFunction(async mode => {
      const { state } = await import('/js/state.js');
      const names = document.getElementById('plan-device-names');
      const labels = [...document.querySelectorAll('#labels .device-label:not(.cluster)')];
      return state.viewMode === mode && !state.viewTweening &&
        names.hidden === (mode !== 'plan') &&
        labels.some(el => getComputedStyle(el).visibility === 'visible') === (mode === '3d');
    }, mode);
    assert.ok(await markers.count() > 0);
    assert.deepEqual(await blocked(),[],mode);
  }
  await click(p,'#editor-layers-toggle');
  await p.selectOption('#editor-device-filter','lighting');
  await click(p,'#editor-layer-menu button[aria-label="关闭图层"]');
  const ids=await markers.evaluateAll(nodes=>nodes.map(el=>el.dataset.id));
  assert.ok(ids.length>0 && ids.length<before.devices.length);
  assert.ok(ids.every(id=>before.devices.find(d=>d.id===id)?.layerId==='lighting'));
  assert.deepEqual((await live(p)).devices,before.devices);
  await markers.first().tap();
  assert.equal(await p.evaluate(async ()=>(await import('/js/state.js')).state.selectedDeviceId),ids[0]);
});

test('meter rollover, gaps and missing midnight never produce invented daily usage',()=>{
  const a={device_class:'energy',unit_of_measurement:'kWh',state_class:'total_increasing'};
  const current={state:'15',attributes:a};
  const series=rows=>meterSeries(rows.map(([lu,s])=>({lu,s,a})),current,2000,5000).today;
  assert.equal(series([[1,'10'],[3,'14']]),5);
  assert.equal(series([[1,'10'],[3,'1']]),null);
  assert.equal(series([[1,'10'],[3,'unknown']]),null);
  assert.equal(series([[3,'10']]),null);
  assert.equal(summarizeReading([{state:'68',attributes:{unit_of_measurement:'°F'}}],'temperature'),'20℃');
});

test('preview area taps never open status in plan or 3D; device and status controls still work', async t => {
  const data = layout();
  data.floors[0].zones = [{ id:'living', name:'客厅', points:[{x:-3,z:-2},{x:3,z:-2},{x:3,z:2},{x:-3,z:2}] }];
  data.floors[0].devices = [{ id:'temp', name:'温度', type:'sensor', layerId:'env', x:1, y:1, z:1 }];
  for (const [width, height, hasTouch] of [[1440,900,false], [1024,768,true], [390,844,true]]) {
    const p = await (await setup(t, { viewport:{width,height}, hasTouch }, data))();
    const press = selector => hasTouch ? p.locator(selector).tap() : p.locator(selector).click();
    await p.evaluate(() => {
      // A compatibility click can close a dialog immediately after a touch release.
      window.statusOpened = false;
      new MutationObserver(() => { window.statusOpened = true; })
        .observe(document.getElementById('home-hub'), { attributeFilter: ['open'] });
    });
    const pressFloor = async () => {
      const [x,y] = await p.evaluate(async () => {
        const { camera, canvas, orbit } = await import('/js/scene.js');
        const pos = orbit.target.clone().set(-1.5,0,-1.5).project(camera);
        const x = (1 + pos.x) * canvas.clientWidth / 2, y = (1 - pos.y) * canvas.clientHeight / 2;
        if (document.elementFromPoint(x,y) !== canvas) throw Error('area must be unobstructed');
        return [x,y];
      });
      if (hasTouch) await p.touchscreen.tap(x,y);
      else await p.mouse.click(x,y);
    };
    for (const view of ['plan', '3d']) {
      await press('#btn-view-' + view);
      await p.locator('#btn-view-' + view + '.active').waitFor();
      for (const mode of ['lighting', 'devices', 'security', 'env']) {
        const tab = '#mode-tabs [data-mode=' + mode + ']';
        await press(tab);
        await p.locator(tab + '.active').waitFor();
        await pressFloor();
        assert.equal(await p.evaluate(() => window.statusOpened), false, width + 'px ' + view + ': ' + mode);
        if (mode === 'env') {
          await press('#labels .device-label[data-id=temp]');
          await p.locator('#device-card-dialog[open] #control-panel[data-card-id=temp]').waitFor();
          await press('#panel-close');
        }
      }
      await press('#scene-deck-toggle');
      await p.locator('#scene-deck:not([inert])').waitFor();
      await pressFloor();
      assert.equal(await p.evaluate(() => window.statusOpened), false, width + 'px ' + view + ': scenes');
      await press('#scene-deck-close');
    }
    if (width < 1024) {
      await press('#room-deck-handle');
      await press('#room-deck-status');
    } else await press('#ui-device-count');
    await p.locator('#home-hub[open]').waitFor();
    assert.match(await p.innerText('#home-hub'), /客厅/);
    await p.close();
  }
});

test('phone control, room readings, automation and energy history go offline safely',async t=>{
  const data=layout(), floor=data.floors[0];
  floor.zones=[{id:'living',name:'客厅',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]}];
  for (const [id,name] of [['temp','温度'],['meter','用电'],['battery','电量']]) {
    floor.devices.push({id,name,type:'sensor',room:'客厅',x:1,z:1,entityId:'sensor.'+id});
  }
  floor.devices.push({id:'plug',name:'隐藏插座',type:'switch',x:1,z:2,label:{visible:false}});
  floor.sceneTags=[{id:'night',name:'晚安',entityId:'scene.night',zoneId:'living'}];
  const p=await (await setup(t,{viewport:{width:390,height:844},hasTouch:true},data))();
  await p.evaluate(async ()=>{
    const {ha}=await import('/js/devices-panel.js');
    window.commands=[];
    ha.ready=true;ha._setStatus('connected');
    const energy={device_class:'energy',unit_of_measurement:'kWh',state_class:'total_increasing'};
    for (const [entity_id,state,attributes] of [
      ['sensor.temp','24.5',{device_class:'temperature',unit_of_measurement:'°C'}],
      ['sensor.battery','10',{device_class:'battery',unit_of_measurement:'%'}],
      ['sensor.meter','18',energy],['automation.test','on',{friendly_name:'晨间灯光'}],
      ['light.test_a','on',{supported_color_modes:['onoff']}],['scene.night','unknown',{}],
    ]) ha.states.set(entity_id,{entity_id,state,attributes});
    ha.send=async payload=>{
      if (payload.type==='history/history_during_period') return {'sensor.meter':[{lu:Date.parse(payload.start_time)/1000,s:'14',a:energy}]};
      window.commands.push([payload.domain,payload.service,payload.target?.entity_id]);
    };
    for (const fn of ha.listeners) fn(null,null,null,{full:true});
    window.offline=()=>ha._setStatus('disconnected');
  });
  await p.locator('#ui-stage-eyebrow').tap();
  assert.equal(await p.isVisible('#home-hub'),false);
  const hub=async()=>{
    await p.locator('#room-deck-handle').tap();
    await p.locator('#room-deck-status').tap();
  };
  const filter=value=>p.selectOption('#home-hub .hub-filters select',{label:value});
  await hub();
  assert.equal(await p.locator('#home-hub input').count(),0);
  assert.equal(await p.innerText('#home-hub h3.hub-room'), '客厅 · 场景');
  await p.locator('.hub-scene').tap();
  assert.equal(await p.locator('.scene-ripple').count(), 0, 'reduced motion still dispatches the action');
  await click(p,'#home-hub header button');
  await p.locator('#room-deck-handle').tap();
  await p.locator('#room-deck h2 span').first().tap();
  await p.locator('#room-power button:has-text("全关")').tap();
  await p.locator('#room-power p').filter({hasText:'关闭 1 台'}).waitFor();
  await p.keyboard.press('Escape');
  await p.locator('#room-deck-status').tap();
  assert.deepEqual(await p.evaluate(()=>window.commands),[['scene','turn_on','scene.night'],['light','turn_off','light.test_a']]);
  await filter('低电量');
  assert.equal(await p.locator('.hub-device').count(),1);
  await filter('自动化');
  assert.match(await p.innerText('#home-hub'),/晨间灯光/);
  await filter('能耗');
  await click(p,'#home-hub button:has-text("趋势")');
  await p.locator('#hub-meter canvas').waitFor();
  assert.match(await p.innerText('#hub-meter'),/今日用电 4 kWh/);
  await click(p,'#hub-meter button');
  assert.equal(await p.locator('#home-hub footer select').count(),0);
  await filter('全部');
  const summary=p.locator('#home-hub .home-scroll > small').filter({hasText:'温度 24.5℃'});
  await summary.waitFor();
  await p.evaluate(()=>window.offline());
  await summary.waitFor({state:'hidden'});
  await click(p,'#home-hub header button');
  await hub();
  await click(p,'.hub-device:has-text("隐藏插座")');
  await p.locator('#control-panel').waitFor({state:'visible'});
});


test('editor menu, floor-local undo, safe duplication and single-floor restore', async t=>{
  const data=layout();
  data.floors[0].zones=[{id:'living',name:'客厅',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]}];
  data.floors[0].sceneTags=[{id:'night',name:'晚安',entityId:'scene.night',zoneId:'living'}];
  data.floors[0].devices.push({id:'two',name:'筒灯',type:'light',x:1,z:2});
  const p=await (await setup(t,{},data))();
  await click(p,'#btn-edit-toggle');
  await click(p,'#editor-more-menu summary');
  assert.deepEqual(await p.locator('.editor-more-items button:visible').evaluateAll(nodes=>nodes.map(el=>el.id)),
    ['btn-layout-import','btn-layout-export','btn-layout-restore','btn-versions','btn-fit-view','btn-link-walls','btn-clear-floor','btn-delete-floor']);
  assert.equal(await p.locator('.editor-more-items button:visible > svg:visible').count(),8);
  for (const status of ['开','关']) {
    await click(p,'#btn-link-walls svg');
    await click(p,'#editor-more-menu summary');
    assert.equal(await p.innerText('#btn-link-walls'),'端点联动 · '+status);
    assert.ok(await p.isVisible('#btn-link-walls svg'));
  }
  await click(p,'#editor-more-menu summary');
  await click(p,menu);
  await click(p,'#btn-rename-floor');
  await p.fill('#floor-rename-name','新楼层');
  await p.locator('#floor-rename-name').press('Enter');
  await saved(p,()=>click(p,'#btn-save'));
  await click(p,menu);
  await saved(p,()=>click(p,'#btn-copy-floor'));
  const copy=await live(p);
  assert.notEqual(copy.zones[0].id,'living');
  assert.equal(copy.sceneTags[0].zoneId,copy.zones[0].id);
  assert.equal(copy.sceneTags[0].entityId,null);
  assert.equal(copy.devices.length,2);
  assert.ok(copy.devices.every(d=>!d.entityId && !['light-a','two'].includes(d.id)));
  assert.ok(await p.isDisabled('#btn-undo'));
  await click(p,menu);
  await click(p,'#floor-switcher [data-floor-id="a"]');
  await p.waitForFunction(async ()=>(await import('/js/floors.js')).isFloorSceneReady());
  await click(p,'#btn-undo');
  assert.equal(await p.innerText('#editor-floor-name'),'A');
  await click(p,'#btn-redo');
  await click(p,'#editor-more-menu summary');
  await click(p,'#btn-versions');
  await p.selectOption('#layout-versions select','1');
  await click(p,'#layout-versions .hub-row button');
  await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/layout/import') && r.ok()),click(p,'#modal-confirm')]);
  const result=await db(p);
  assert.equal(result.floors.length,3);
  assert.equal(result.floors.find(f=>f.id==='a').name,'A');
  const backup=await p.evaluate(async ()=>(await fetch('./api/layout/import-backup')).json());
  assert.equal(backup.layout.floors.find(f=>f.id==='a').name,'新楼层');
  assert.equal(await p.isDisabled('#btn-layout-restore'),false);
});


test('view-only tabs never advance layout revision; All saves the preceding edit',async t=>{
  const page = await setup(t), editor = await page(), display = await page();
  await click(editor,'#btn-edit-toggle');
  const rev=(await db(display)).revision;
  await click(display,'#floor-switcher .floor-btn:has-text("B")');
  const reading = await display.evaluate(async()=>{
    const {ha} = await import('/js/devices-panel.js');
    const {state}=await import('/js/state.js');
    const {formatLabel}=await import('/js/overlays.js');
    const {silentSave}=await import('/js/floors.js');
    ha.ready=true;ha._setStatus('connected');
    const id=state.devices[0].entityId;
    for(const value of ['off','on']){
      const event={entity_id:id,state:value,attributes:{supported_color_modes:['onoff']}};
      ha.states.set(id,event);
      for(const f of ha.listeners) f(id,event);
    }
    await silentSave({onlyChanges:true});
    return [state.activeFloorId,formatLabel(state.devices[0]).value];
  });
  assert.deepEqual(reading,['b','开']);
  await click(display,'#btn-edit-toggle');
  await click(display,'#btn-edit-toggle');
  assert.equal((await db(display)).revision,rev);
  await click(editor,menu);
  await click(editor,'#btn-rename-floor');
  await editor.fill('#floor-rename-name','新楼层');
  await editor.locator('#floor-rename-name').press('Enter');
  await click(editor,menu);
  await saved(editor,()=>click(editor,'.all-btn'));
  await editor.reload();
  await editor.locator('#boot-loader').waitFor({state:'hidden'});
  assert.equal((await db(editor)).floors[0].name,'新楼层');
  assert.equal(await editor.locator('#ui-stage-title').textContent(),'新楼层');
});

test('reject old imports without changing SQLite; clear a v5 zone and reopen',async t=>{
  const p=await (await setup(t,{},null))();
  await click(p,'#btn-edit-toggle');
  await p.locator('#layout-file').setInputFiles({name:'room.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:2,rooms:[{id:'r1',name:'书房',x:1,z:1}]}))});
  await p.getByText(/仅支持 v5 户型/).waitFor();
  assert.equal((await db(p)).revision, 0);
  const floor = { id: 'v5', zones: [{id:'r1',name:'书房',x:1,z:1,entityId:null,points:[]}] };
  await p.locator('#layout-file').setInputFiles({name:'home.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:5,floors:[floor]}))});
  await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/layout/import') && r.ok()),click(p,'#modal-confirm')]);
  const imported = (await db(p)).floors[0];
  assert.equal('rooms' in imported, false);
  assert.deepEqual(imported.zones, [{ id:'r1',name:'书房',x:1,z:1,entityId:null,points:[] }]);
  assert.equal(await p.locator('.room-label').count(),0);
  await click(p,'[data-workspace=layout]');
  await click(p,'#floor-area-list button:has-text("待确认")');
  await click(p,'#btn-delete-zone');
  await click(p,'#modal-confirm');
  assert.equal((await live(p)).zones.length,0);
  await click(p,'#btn-undo');
  assert.deepEqual((await live(p)).zones,imported.zones);
  if (!await p.isVisible('#btn-clear-floor')) await click(p,'#editor-more-menu summary');
  await click(p,'#btn-clear-floor');
  await click(p,'#modal-confirm');
  await saved(p,()=>click(p,'#btn-save'));
  const f=(await db(p)).floors[0];
  assert.equal('rooms' in f,false);
  assert.equal(f.zones.length,0);
  assert.ok(f.floorBounds);
  await p.reload();
  await p.locator('#boot-loader').waitFor({state:'hidden'});
});

test('device inspector rotates a model without rewriting its position or scale',async t=>{
  const data=layout();
  // This valid imported scale is below the minimum used by the canvas resize handles.
  const scale={x:2.6,y:.0005,z:1.3};
  Object.assign(data.floors[0].devices[0],{modelId:'light-strip',scale,x:-.25,y:1.8,z:.75,rotY:0});
  const p=await (await setup(t,{},data))();
  await click(p,'#btn-edit-toggle');
  await p.evaluate(async ()=>(await import('/js/devices-panel.js')).openPanel('light-a'));
  await click(p,'#control-panel .property-advanced summary');
  assert.equal(await p.locator('#control-panel :is(#dev-x,#dev-z,[id^="device-scale-"])').count(),0);
  const read=()=>p.evaluate(async ()=>{
    const {x,y,z,scale,rotY}=(await import('/js/floors.js')).captureCurrentFloorData().devices[0];
    const model=(await import('/js/device-models.js')).getDeviceModel('light-a');
    return {x,y,z,scale,rotY,modelAngle:model.rotation.y};
  });
  const before=await read();
  assert.deepEqual(before.scale,scale);
  await p.locator('#device-rotation').fill('45');
  await p.locator('#device-rotation').press('Tab');
  const after={...before,rotY:Math.PI/4,modelAngle:Math.PI/4};
  assert.deepEqual(await read(),after);
  await click(p,'#btn-undo');
  assert.deepEqual(await read(),before);
  await click(p,'#btn-redo');
  assert.deepEqual(await read(),after);
});

test('linked endpoints move areas and walls atomically; invalid cuts and frozen openings are rejected',async t=>{
  const data=layout(), floor=data.floors[0];
  floor.zones=[{id:'r',name:'客厅',points:[{x:-3,z:0},{x:3,z:0},{x:3,z:3},{x:-3,z:3}]}];
  floor.walls.push({id:'side',x1:3,z1:0,x2:3,z2:3,height:2.4,thickness:.1});
  floor.doors=[{id:'door',wallId:'side',x:3,z:1.5,width:.8,height:2,rotY:-Math.PI/2}];
  const p=await (await setup(t,{},data))();
  await click(p,'#btn-edit-toggle');
  await more(p,'#btn-link-walls');
  const move=(z,frozen=false)=>p.evaluate(async ([z,frozen])=>{
    const {entities}=await import('/js/scene.js');
    const {editEntity}=await import('/js/editor.js');
    (await import('/js/canvas-layers.js')).setKindFrozen('opening',frozen);
    return editEntity(entities.get('wall-a'),o=>{o.position.z=z;});
  },[z,frozen]);
  const read=async ()=>{
    const f=await live(p);
    return [f.walls[0].z1,f.walls[1].z1,f.zones[0].points[1].z,f.doors[0].z].map(x=>Math.round(x*100)/100);
  };
  assert.equal(await move(.5,true),false);
  assert.deepEqual(await read(),[0,0,0,1.5]);
  assert.equal(await move(2.8),false);
  assert.deepEqual(await read(),[0,0,0,1.5]);
  assert.equal(await move(.5),true);
  assert.deepEqual(await read(),[.5,.5,.5,1.5]);
  await click(p,'#btn-undo');
  assert.deepEqual(await read(),[0,0,0,1.5]);
  await click(p,'#btn-redo');
  assert.deepEqual(await read(),[.5,.5,.5,1.5]);
});

test('doors follow walls; unfinished drawing owns Ctrl+Z', async t=>{
  const p=await (await setup(t))();
  await click(p,'#btn-edit-toggle');
  await click(p,'#btn-view-plan');
  const point = (x,z) => p.evaluate(async ([x,z])=>{
    const {camera,canvas,orbit}=await import('/js/scene.js');
    const v=orbit.target.clone().set(x,0,z).project(camera);
    const r=canvas.getBoundingClientRect();
    return [r.left+(1+v.x)*r.width/2,r.top+(1-v.y)*r.height/2];
  },[x,z]);
  const at = async (x,z) => p.mouse.click(...await point(x,z));
  const read = () => p.evaluate(async()=>{
    const {captureCurrentFloorData}=await import('/js/floors.js');
    const {collectOpeningsForWall}=await import('/js/entities.js');
    const {entities}=await import('/js/scene.js');
    const {doors,walls}=captureCurrentFloorData();
    return [walls[0].z1,doors[0]?.z,collectOpeningsForWall(entities.get('wall-a')).length,walls.length];
  });
  await at(0,0);
  await click(p,'#selection-action-add-door');
  await at(1.8,0);
  await p.locator('#ep-length').waitFor();
  assert.equal(await p.locator('#edit-panel summary:has-text("精确位置"):visible, #ep-x:visible, #ep-z:visible').count(),0);
  // The grab point is the press, even when the move crosses the drag threshold.
  const [x,y]=await point(1.8,0);
  await p.mouse.move(x,y);
  await p.mouse.down();
  await p.mouse.move(...await point(1.8,.5));
  await p.mouse.up();
  const moved=await read();
  assert.ok(Math.abs(moved[0]-.5)<.01, 'wall follows the pointer');
  assert.deepEqual(moved,[moved[0],moved[0],1,1]);
  await click(p,'#btn-undo');
  assert.deepEqual(await read(),[0,0,1,1]);
  await click(p,'#btn-redo');
  assert.deepEqual(await read(),moved);
  await click(p,'[data-workspace=layout]');
  await click(p,'[data-tool=wall]:visible');
  await at(-2,-1);
  await at(1,-1);
  assert.equal((await read())[3],2);
  await p.keyboard.press('Control+z');
  assert.deepEqual(await read(),moved);
  await click(p,'[data-draw-action=cancel]');
  await saved(p,()=>click(p,'#btn-save'));
  assert.equal((await db(p)).floors[0].doors[0].z,moved[0]);
});
