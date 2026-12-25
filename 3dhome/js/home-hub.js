import { state } from './state.js';
import { $, toast } from './utils.js';
import { isFloorSceneReady } from './floors.js';
import { currentDeviceRecords } from './device-runtime.js';
import { uniqueByEntity } from './home-logic.js';
import { ha, canControl, openPanel } from './devices-panel.js';
import { openFurnitureControls, furnitureLabelInfo } from './furniture-controls.js';
import { formatLabel } from './overlays.js';
import { isDemoScene, sceneAreaGroups, sceneTagName, sceneTagUnavailable } from './floor-scene-logic.js';
import { rippleSceneButton } from './scene-deck.js';
import { reading, roomInsight, meterSeries } from './home-insights.js';
import { hasBoundary } from './areas.js';
import { zoneReadings } from './zone-environment.js';
import { isDeviceBindingCompatible } from './device-capabilities.js';
import { selectPreviewModel } from './model-focus.js';
import { getDeviceModel } from './device-models.js';

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function button(text, action, cls = '') {
  const b = node('button',text,cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}

const roomName = dev => dev.room?.trim() || '未分区';
const describe = dev => dev.kind === 'furniture' ? furnitureLabelInfo(dev.object) : formatLabel(dev);

async function showMeter(dev) {
  const dialog=node('dialog','','home-dialog');
  dialog.id='hub-meter';
  dialog.setAttribute('aria-label','能耗趋势');
  const header=node('header'), status=node('p','读取近 24 小时历史…');
  header.append(node('h2',dev.name),button('关闭',()=>dialog.close()));
  dialog.append(header,status);
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  const now=Date.now(), midnight=new Date(now).setHours(0,0,0,0);
  const start=Math.min(midnight,now-86400000);
  const socket=ha.ws;
  try {
    const history=await ha.send({type:'history/history_during_period',entity_ids:[dev.entityId],
      start_time:new Date(start).toISOString(),end_time:new Date(now).toISOString(),
      significant_changes_only:false,minimal_response:false,no_attributes:false});
    if (!dialog.open || !ha.ready || socket!==ha.ws) throw new Error();
    const entity=ha.getState(dev.entityId);
    const data=meterSeries(history?.[dev.entityId],entity,midnight,now);
    if (!data) throw new Error();
    const {samples,unit,today}=data;
    const values=samples.filter(s=>s.n!==null).map(s=>s.n);
    const min=values.reduce((a,b)=>Math.min(a,b)), max=values.reduce((a,b)=>Math.max(a,b));
    const canvas=node('canvas');
    canvas.width=760;canvas.height=230;canvas.style.width='100%';
    const ctx=canvas.getContext('2d');
    ctx.strokeStyle='#80e4c4';ctx.lineWidth=3;ctx.beginPath();
    let last=null;
    for (const {at,n} of samples) {
      const x=4+752*Math.max(0,(at-start)/(now-start));
      if (last!==null) ctx.lineTo(x,last);
      if (n===null) { last=null;continue; }
      const y=min===max?115:218-(n-min)/(max-min)*206;
      if (last===null) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      last=y;
    }
    ctx.stroke();
    status.textContent='近 24 小时 · '+min+' – '+max+' '+unit+' · 当前 '+values.at(-1)+' '+unit;
    dialog.append(canvas,node('small','24 小时前 → 现在 · 断线处留空'));
    if (reading(entity)[0]==='energy') dialog.append(node('p',today===null?'无法确认今日用电：缺少零点基准、表计重置或记录不完整。':
      '今日用电 '+Number(today.toFixed(3))+' '+unit+' · 按本机零点计算'));
  } catch { status.textContent='暂无可用历史，请检查 HA 连接、记录器和读取权限。'; }
}

export function initHomeHub(runner) {
  const hub = node('dialog', '', 'home-dialog');
  hub.id = 'home-hub';
  hub.setAttribute('aria-labelledby','hub-title');
  hub.innerHTML = `<header><h2 id="hub-title">设备状态</h2><button aria-label="关闭">×</button></header>
    <div class="hub-filters">
      <select aria-label="设备状态"><option>全部</option><option>已开启</option><option>离线</option><option>未绑定</option><option>低电量</option><option>失效绑定</option><option>能耗</option><option>自动化</option></select></div>
    <div class="home-scroll"></div><footer></footer>`;
  document.body.append(hub);
  const filter = hub.querySelector('select');
  const body = hub.querySelector('.home-scroll');
  let floorId;
  document.addEventListener('scene-tag-status', refresh);
  const ready = () => hub.open && !state.editMode && isFloorSceneReady() && state.activeFloorId === floorId;
  hub.querySelector('header button').onclick = () => hub.close();
  function open() {
    if (state.editMode || !isFloorSceneReady()) return toast('请先进入一个楼层');
    floorId = state.activeFloorId;
    filter.selectedIndex = 0;
    hub.showModal();
    refresh();
    body.scrollTop = 0;
    hub.querySelector('header button').focus();
  }
  filter.onchange = () => { refresh(); body.scrollTop = 0; };
  function refresh() {
    if (!hub.open) return;
    if (!ready()) return hub.close();
    render();
  }
  function render() {
    const previous = body.scrollTop, focus = document.activeElement?.dataset.hubKey;
    const all = uniqueByEntity(currentDeviceRecords());
    const fragment = document.createDocumentFragment();
    const groups = new Map();
    if (filter.value==='自动化') {
      const entries=ha.ready ? ha.listEntities(['automation']) : [];
      fragment.append(node('p',!ha.ready?'HA 离线，无法查看自动化':entries.length?'全屋自动化 · 只读 · 启用不代表正在运行':'未找到可查看的自动化'));
      for (const entry of entries) {
        const row=node('div','','hub-row');
        const last=Date.parse(entry.attributes?.last_triggered);
        const title=node('p',entry.attributes?.friendly_name || entry.entity_id);
        title.append(node('small',Number.isFinite(last)?'上次触发 '+new Date(last).toLocaleString():'暂无触发记录'));
        row.append(title,node('small',entry.state==='on'?'启用':entry.state==='off'?'停用':'不可用'));
        fragment.append(row);
      }
    }
    for (const dev of all) {
      const name = roomName(dev);
      const info = describe(dev);
      const remote = dev.entityId && ha.ready && ha.getState(dev.entityId);
      const measure = reading(remote);
      const low = measure?.[0] === 'battery' && measure[1] <= 20;
      const invalid = !!dev.entityId && (!isDeviceBindingCompatible(dev) || (ha.ready && !remote));
      const offline = !!dev.entityId && !canControl(dev);
      const energy = ['energy','power'].includes(measure?.[0]);
      if (![true, !offline && info.on && dev.type !== 'sensor', offline, !dev.entityId, low, invalid, energy][filter.selectedIndex]) continue;
      if (!groups.has(name)) groups.set(name,[]);
      groups.get(name).push({dev,info,low,offline,invalid,measure});
    }
    const areas = new Map(state.zones.filter(z => z.environment && hasBoundary(z)).map(z => [z.name, z]));
    // A source bound directly to an area is not a second controllable device.
    if (!filter.selectedIndex) {
      for (const name of areas.keys()) if (!groups.has(name)) groups.set(name, []);
      // Keep the active ripple through synchronous pending/success refreshes.
      const actions = new Map([...body.querySelectorAll('.hub-scene')].map(el => [el.dataset.hubKey, el]));
      for (const group of sceneAreaGroups(state.sceneTags, state.zones)) {
        fragment.append(node('h3', group.zoneId ? group.name + ' · 场景' : group.name, 'hub-room'));
        for (const tag of group.sceneTags) {
          const key = 'scene-' + tag.id;
          const action = actions.get(key) || button('', null, 'hub-scene');
          if (!action.firstChild) action.append(node('span'));
          const why = sceneTagUnavailable(ha,tag), status = runner.status(floorId,tag);
          action.querySelector('span').textContent = '▷  ' + sceneTagName(ha,tag) + ' · ' + (why || status?.text || (isDemoScene(tag) ? '本地模拟' : '执行场景'));
          action.onclick = event => {
            if (!ready() || !state.sceneTags.includes(tag) || runner.status(floorId, tag)?.pending) return;
            rippleSceneButton(event);
            void runner.run(floorId, tag);
          };
          action.disabled = !!why || !!status?.pending;
          action.dataset.hubKey = key;
          fragment.append(action);
        }
      }
    }
    for (const [name,items] of groups) {
      const heading = node('div','','hub-room');
      heading.append(node('h3',name));
      const members = all.filter(d=>roomName(d)===name);
      fragment.append(heading);
      const area = areas.get(name);
      const direct = area ? zoneReadings(area, ha).map(entry => entry.label + ' ' + entry.text) : [];
      const summary = [...direct, roomInsight(members, ha, area).summary].filter(Boolean).join(' · ');
      if (summary) fragment.append(node('small',summary));
      for (const {dev,info,low,offline,invalid,measure} of items) {
        const row = node('div','','hub-row');
        const detail = button('',()=>{
          if (!ready()) return;
          hub.close();
          if (dev.kind === 'furniture') openFurnitureControls(dev.object);
          else openPanel(dev.id);
        },'hub-device');
        detail.dataset.hubKey = 'device-'+dev.id;
        const title = node('span',info.name || dev.name);
        title.append(node('small',invalid?'绑定失效':offline?'离线':!dev.entityId?'本地模拟':low?'低电量':'已连接'));
        detail.append(title,node('b',String(info.value || '—').replace(' · 本地模拟','')));
        row.append(detail);
        if (['energy','power'].includes(measure?.[0])) row.append(button('趋势',()=>showMeter(dev)));
        const model = dev.kind === 'furniture' ? dev.object : getDeviceModel(dev.id);
        if (model?.visible && model.userData.entityId) row.append(button('定位',()=>{
          if (!ready()) return;
          hub.close();
          selectPreviewModel(model,{focusCamera:true});
        }));
        fragment.append(row);
      }
    }
    if (!fragment.childElementCount) fragment.append(node('p',filter.selectedIndex?'没有匹配的设备或场景':'本层还没有设备，进入编辑添加设备或场景。'));
    body.replaceChildren(fragment);
    if (focus) [...body.querySelectorAll('[data-hub-key]')].find(el=>el.dataset.hubKey===focus)?.focus({preventScroll:true});
    body.scrollTop = previous;
  }
  const footer = hub.querySelector('footer');
  if (!state.controlOnly) {
    const toggle = button('',()=>{
      state.familyMode = !state.familyMode;
      document.body.classList.toggle('family-mode',state.familyMode);
      const url = new URL(location.href);
      if (state.familyMode) url.searchParams.set('mode','family');
      else url.searchParams.delete('mode');
      history.replaceState(history.state,'',url);
      updateMode();
      hub.close();
    });
    const updateMode = () => { toggle.textContent = state.familyMode ? '退出家庭屏' : '家庭屏 · 隐藏编辑'; };
    updateMode();
    footer.append(toggle);
  } else footer.append(node('small','家庭账号 · 仅控制'));
  $('ui-device-count').onclick = open;
  $('room-deck-status').onclick = () => {
    $('room-deck-dialog').close();
    open();
  };
  let frame;
  function schedule() {
    if (!frame) frame=requestAnimationFrame(()=>{ frame=null; refresh(); });
  }
  for (const event of ['deviceviewschange','floor-metadata-change','device-edit-mode-change']) document.addEventListener(event,schedule);
  ha.onState(schedule);
  ha.onStatus(schedule);
}
