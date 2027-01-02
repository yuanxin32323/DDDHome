import { entities, requestRender } from '../renderer/scene/scene.js';
import { state } from '../core/state/state.js';
import { openExclusivePanel, hidePanel, toast } from '../ui/utils.js';
import { isFloorSceneReady, scheduleAutoSave } from '../features/floors/floors.js';
import { animateCurtainOpenness, stopCurtainAnimation } from './furniture.js';
import { FURNITURE_DEVICE_DOMAINS, furnitureBaseType, furnitureName } from '../domain/furniture/defaults.js';
import { coverOptions, renderDeviceCard } from '../ui/cards/device-cards.js';
import { deviceCapabilities, extraService } from '../domain/devices/device-capabilities.js';
import { climateActivity, HVAC_MODE_NAMES } from '../domain/devices/device-presentation.js';
import { deviceAreaName } from '../domain/areas/areas.js';
import { kitchenSpec, kitchenView } from '../domain/bindings/kitchen-bindings.js';
import { createKitchenCard } from '../ui/cards/kitchen-card.js';
import { setSelectionScan, clearSelectionScan, getSelectionScanState } from '../editor/selection/selection-scan.js';

let ha;
let kitchenCard;
let selected = null;
const runtime = new Map();
const $ = id => document.getElementById(id);
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const attached = obj => !!obj?.parent && entities.get(obj.userData.id) === obj;

export function furnitureDomains(type) {
  return FURNITURE_DEVICE_DOMAINS[type] || [];
}

export const getFurnitureDomains = furnitureDomains;

export function onBindingChanged(obj) {
  if (!kitchenSpec(obj.userData.type)) record(obj);
  refreshFurnitureControls();
  requestRender();
}

export function furnitureLabelInfo(obj) {
  const kitchen = kitchenView(obj.userData, ha);
  if (kitchen) return { name: obj.userData.name || kitchen.spec.name, value: kitchen.summary, on: kitchen.on };
  const type = furnitureDomains(obj.userData.type)[0];
  if (!type) return null;
  const entity = ha?.getState(obj.userData.entityId);
  const fresh = !runtime.has(obj);
  const entry = record(obj);
  const enabled = available(obj);
  if (fresh && enabled) syncEntity(obj, entity);
  const current = entry.value;
  const on = enabled && (type === 'cover' ? current.position > 0 : type === 'fan' ? current.on
    : type === 'switch' ? current.on : !!climateActivity(current.mode, current.action));
  const mode = current.mode !== 'off' && current.action === 'idle' ? '待机' : HVAC_MODE_NAMES[current.mode] || current.mode;
  const value = !enabled ? '离线' : type === 'cover' ? `${Math.round(current.position)}%`
    : type === 'fan' ? (current.on ? `${Math.round(current.speed)}%` : '关')
    : type === 'switch' ? (current.on ? '开' : '关')
    : `${mode}${current.temperature == null ? '' : ` ${current.temperature}${entity?.attributes?.temperature_unit || '°C'}`}`;
  const displayValue = obj.userData.entityId ? value : type === 'climate' ? '未绑定 HA' : `${value} · 本地模拟`;
  return { name: obj.userData.name || entity?.attributes?.friendly_name || obj.userData.entityId, value: displayValue, on };
}

function record(obj) {
  let entry = runtime.get(obj);
  if (!entry) {
    entry = { entityId: obj.userData.entityId || '', sequence: 0, event: 0, timer: null, pending: null, inFlight: null, value: modelValue(obj), confirmed: modelValue(obj) };
    runtime.set(obj, entry);
  }
  if (entry.entityId !== (obj.userData.entityId || '')) {
    clearTimeout(entry.timer);
    entry.entityId = obj.userData.entityId || '';
    entry.sequence++;
    entry.event++;
    entry.pending = null;
    entry.inFlight = null;
    entry.value = modelValue(obj);
    entry.confirmed = { ...entry.value };
  }
  return entry;
}

function modelValue(obj) {
  return { position: Math.round((obj.userData.openness || 0) * 100), on: !!obj.userData.running, speed: Math.round((obj.userData.fanSpeed ?? 1) * 100), mode: 'off', temperature: null };
}

function available(obj) {
  // Kitchen power is a dedicated, explicit card action, never a room task
  // or an implicit local/HA control through the classic furniture inputs.
  if (kitchenSpec(obj.userData.type)) return false;
  if (!attached(obj)) return false;
  const id = obj.userData.entityId;
  if (!id) return furnitureDomains(obj.userData.type)[0] !== 'climate';
  if (!furnitureDomains(obj.userData.type).includes(id.split('.')[0])) return false;
  const entity = ha?.getState(id);
  return ha?.status === 'connected' && ha.ready === true && !!entity && !['unknown', 'unavailable'].includes(entity.state);
}

// Keep the last confirmed values for the panel/undo, but never animate a
// disconnected model. Read the same optimistic values as the controls do.
export function furnitureActivity(obj) {
  if (!available(obj)) return null;
  const data = obj.userData;
  if (data.entityId && !runtime.has(obj)) syncEntity(obj, ha.getState(data.entityId));
  if (furnitureDomains(data.type)[0] === 'fan') return data.running && data.fanSpeed !== 0 ? 'fan' : null;
  const { mode, action } = record(obj).value;
  return climateActivity(mode, action);
}

// A switched computer reports its state as a lit screen, never as airflow.
export function computerScreen(obj) {
  if (!available(obj)) return false;
  return !!(runtime.get(obj) || record(obj)).value.on;
}

function cardDevice(obj) {  const { id, name, type, entityId } = obj.userData;
  const attrs = ha?.getState(entityId)?.attributes;
  return { kind: 'furniture', id, name: name || attrs?.friendly_name, entityId,
    type: furnitureDomains(type)[0], modelId: furnitureBaseType(type), deviceClass: attrs?.device_class };
}

// Switch-bound furniture (a computer, for example) only needs turn_on/turn_off
// and never reaches the capability drivers used by standalone devices.
function serviceFor(dev, entity, key, value) {
  if (dev?.type === 'switch') {
    if (key !== 'power' || !dev.entityId) return null;
    const domain = dev.entityId.split('.')[0];
    if (!['switch', 'input_boolean'].includes(domain)) return null;
    return { domain, service: value ? 'turn_on' : 'turn_off', data: {} };
  }
  return extraService(dev, entity, key, value);
}

function applyModel(obj, value, command = null) {
  const type = furnitureDomains(obj.userData.type)[0];
  if (type === 'cover') {
    if (command === 'stop') stopCurtainAnimation(obj);
    else animateCurtainOpenness(obj, value.position / 100);
  } else if (type === 'fan') {
    obj.userData.running = value.on;
    obj.userData.fanSpeed = value.speed / 100;
  } else if (type === 'switch') {
    obj.userData.running = !!value.on;
    obj.userData.screenOn = !!value.on;
  }
  requestRender();
}

function syncEntity(obj, entity, authoritative = false) {
  const entry = record(obj);
  if (authoritative) {
    entry.event++;
    entry.sequence++;
    clearTimeout(entry.timer);
    entry.pending = null;
    entry.inFlight = null;
  }
  if (!entity || ['unknown', 'unavailable'].includes(entity.state)) {
    if (authoritative) { entry.value = { ...entry.confirmed }; applyModel(obj, entry.value); }
    return;
  }
  if (!authoritative && (entry.pending || entry.inFlight)) return;
  const attrs = entity.attributes || {};
  const value = { ...entry.value };
  const type = furnitureDomains(obj.userData.type)[0];
  if (type === 'cover') {
    if (Number.isFinite(attrs.current_position)) value.position = clamp(attrs.current_position, 0, 100);
    else if (entity.state === 'closed') value.position = 0;
    else if (entity.state === 'open') value.position = 100;
  } else if (type === 'fan') {
    value.on = entity.state === 'on';
    if (Number.isFinite(attrs.percentage)) value.speed = clamp(attrs.percentage, 0, 100);
    else if (value.on && !value.speed) value.speed = 100;
  } else if (type === 'switch') {
    value.on = entity.state === 'on';
    value.mode = value.on ? 'on' : 'off';
  } else {
    value.mode = entity.state;
    value.action = attrs.hvac_action;
    value.temperature = Number.isFinite(attrs.temperature) ? attrs.temperature : null;
  }
  const changed = JSON.stringify(entry.value) !== JSON.stringify(value);
  entry.value = value;
  entry.confirmed = { ...value };
  if (changed || (type === 'cover' && Math.abs((obj.userData.openness || 0) * 100 - value.position) > 0.01)
    || (type === 'fan' && (obj.userData.running !== value.on || Math.abs((obj.userData.fanSpeed || 0) * 100 - value.speed) > 0.01))) applyModel(obj, value);
}

async function send(obj, pending) {
  if (state.editMode) return;
  const entry = record(obj);
  if (pending.sequence !== entry.sequence || pending.entityId !== obj.userData.entityId || !obj.parent) return;
  entry.pending = null;
  entry.inFlight = pending;
  try {
    if (state.suppressHaWrite || state.showAllFloors || !available(obj)) throw new Error('设备当前不可控制');
    const call = serviceFor(cardDevice(obj), ha.getState(pending.entityId), pending.key, pending.input);
    if (!call) throw new Error('设备不再支持此操作');
    await ha.callService(call.domain, call.service, call.data, { entity_id: pending.entityId });
    return true;
  } catch (error) {
    if (entry.sequence !== pending.sequence || entry.event !== pending.event || entry.entityId !== pending.entityId || !obj.parent) return;
    entry.value = pending.before;
    applyModel(obj, entry.value);
    render();
    toast(`HA 控制失败，已恢复状态: ${error.message || error}`, 'warn');
  } finally {
    if (entry.inFlight === pending) entry.inFlight = null;
  }
}

export function furniturePowerTask(obj, on) {
  if (!available(obj)) return null;
  const dev = cardDevice(obj);
  const entity = ha.getState(dev.entityId);
  const caps = deviceCapabilities(dev, entity);
  if (dev.type === 'fan' && caps.power) return () => command('power', on, 0, obj);
  if (dev.type === 'switch' && caps.power) return () => command('power', on, 0, obj);
  if (dev.type === 'cover') {
    const action = on ? 'open' : 'close';
    if (caps[action]) return () => command(action, undefined, 0, obj);
    if (caps.position) return () => command('position', on ? 100 : 0, 0, obj);
  }
  if (dev.type === 'climate') {
    const mode = on ? entity.state !== 'off' ? entity.state : caps.hvacModes.find(m => m !== 'off') : 'off';
    if (caps.hvacModes.includes(mode)) return () => command('mode', mode, 0, obj);
  }
  return null;
}

function command(action, raw, delay = 0, target = null) {
  if (state.editMode || state.suppressHaWrite || state.showAllFloors) return;
  const obj = target || selected;
  if (!obj || !available(obj)) return;
  const dev = cardDevice(obj);
  const entity = ha.getState(dev.entityId);
  const caps = deviceCapabilities(dev, entity);
  if (action === 'mode' ? !caps.hvacModes.includes(raw) : !caps[action]) return;
  if (action === 'power' && !['fan', 'switch'].includes(dev.type)) return;
  const key = action === 'mode' ? 'hvacMode' : action;
  const numeric = ['position', 'speed', 'temperature'].includes(action);
  if (numeric && !Number.isFinite(Number(raw))) return;
  const amount = numeric ? Number(raw) : raw;
  const input = !target && ['open', 'close', 'position'].includes(action) ? coverOptions($('furniture-control-panel'), amount) : amount;
  const call = dev.entityId && serviceFor(dev, entity, key, input);
  if (dev.entityId && !call) return;
  const entry = record(obj);
  const previous = entry.pending?.before || entry.inFlight?.before || { ...entry.value };
  const value = { ...entry.value };
  if (action === 'open' || action === 'close') value.position = action === 'open' ? 100 : 0;
  if (action === 'position') value.position = clamp(amount, 0, 100);
  if (action === 'stop') {
    stopCurtainAnimation(obj);
    value.position = Math.round((obj.userData.openness || 0) * 100);
  }
  if (action === 'power') { value.on = !!raw; if (value.on && !value.speed && dev.type === 'fan') value.speed = 100; }
  if (action === 'power' && dev.type === 'switch') value.mode = value.on ? 'on' : 'off';
  if (action === 'speed') { value.speed = call ? call.data.percentage : clamp(amount, 0, 100); value.on = value.speed > 0; }
  if (action === 'mode') { value.mode = raw; value.action = null; }
  if (action === 'temperature') value.temperature = amount;
  clearTimeout(entry.timer);
  entry.sequence++;
  entry.value = value;
  applyModel(obj, value, action);
  if (!obj.userData.entityId) {
    scheduleAutoSave();
    render();
    return true;
  }
  const pending = { sequence: entry.sequence, event: entry.event, entityId: entry.entityId, before: previous, key, input };
  entry.pending = pending;
  render();
  if (delay) entry.timer = setTimeout(() => void send(obj, pending), delay);
  else return send(obj, pending);
}

function value(id, next) {
  const input = $(id);
  if (document.activeElement !== input) input.value = next ?? '';
}

function render() {
  const panel = $('furniture-control-panel');
  if (!selected || !panel) return;
  const obj = selected;
  const area = deviceAreaName(obj.position, state.zones) || state.floorsStore.find(f => f.id === state.activeFloorId)?.name;
  const kitchen = kitchenView(obj.userData, ha);
  if (kitchen) {
    $('furniture-control-title').textContent = obj.userData.name || kitchen.spec.name;
    $('furniture-control-entity').textContent = [area, kitchen.spec.name].filter(Boolean).join(' · ');
    $('furniture-control-status').textContent = kitchen.online ? '已连接' : kitchen.summary;
    kitchenCard.render(obj, kitchen);
    return;
  }
  kitchenCard.clear();
  const entry = record(obj);
  const dev = cardDevice(obj);
  const { entityId } = dev;
  const entity = ha.getState(entityId);
  const caps = deviceCapabilities(dev, entity);
  const enabled = !state.editMode && available(obj);
  const type = dev.type;
  const category = furnitureName(dev.modelId);
  const friendly = entity?.attributes?.friendly_name;
  $('furniture-control-title').textContent = dev.name || category;
  $('furniture-control-entity').textContent = [area, friendly && friendly !== $('furniture-control-title').textContent
    ? friendly : category].filter(Boolean).join(' · ');
  $('furniture-control-status').textContent = !obj.userData.entityId ? type === 'climate' ? '请在编辑模式绑定空调设备' : '本地模拟' : enabled ? '已连接' : '离线 · 保留最后状态';
  $('furniture-cover-controls').hidden = type !== 'cover';
  $('furniture-fan-controls').hidden = type !== 'fan';
  $('furniture-climate-controls').hidden = type !== 'climate';
  $('furniture-switch-controls').hidden = type !== 'switch';
  if (type === 'switch') $('furniture-switch-power').checked = entry.value.on;
  for (const action of ['open', 'close', 'stop']) $('furniture-cover-' + action).hidden = !caps[action];
  $('furniture-cover-controls').querySelector('.furniture-control-actions').hidden = !caps.open && !caps.close && !caps.stop;
  $('furniture-position-row').hidden = !caps.position;
  $('furniture-fan-power').closest('label').hidden = !caps.power;
  $('furniture-speed-row').hidden = !caps.speed;
  $('furniture-temperature-row').hidden = !caps.temperature;
  $('furniture-mode-row').hidden = !caps.hvacModes.length;
  const mode = $('furniture-climate-mode');
  if (JSON.stringify([...mode.options].map(option => option.value)) !== JSON.stringify(caps.hvacModes)) {
    mode.replaceChildren(...caps.hvacModes.map(name => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = HVAC_MODE_NAMES[name] || name;
      return option;
    }));
  }
  value('furniture-climate-mode', entry.value.mode);
  value('furniture-cover-position', entry.value.position);
  value('furniture-cover-percent', entry.value.position);
  $('furniture-cover-value').textContent = `${Math.round(entry.value.position)}%`;
  $('furniture-fan-power').checked = entry.value.on;
  if (caps.speed) $('furniture-fan-speed').step = caps.sliderStep;
  value('furniture-fan-speed', entry.value.speed);
  $('furniture-speed-value').textContent = `${Math.round(entry.value.speed)}%`;
  if (caps.temperature) {
    Object.assign($('furniture-climate-temperature'), { min: caps.min, max: caps.max, step: caps.step });
    value('furniture-climate-temperature', entry.value.temperature);
    $('furniture-temperature-unit').textContent = caps.unit;
  }
  panel.querySelectorAll('.panel-body input, .panel-body select, .panel-body button').forEach(control => { control.disabled = !enabled; });
  if (!state.editMode) {
    const current = entry.value;
    renderDeviceCard(panel, {
      ...dev,
      on: type === 'cover' ? current.position > 0 : type === 'fan' ? current.on : current.mode !== 'off',
      brightness: type === 'cover' ? current.position : current.speed,
      hvacMode: current.mode, hvacAction: current.action, temperature: current.temperature, unit: caps.unit,
    }, caps, enabled, { ha, isCurrent: () => selected === obj && available(obj) && obj.userData.entityId === entityId });
  }
}

export function refreshFurnitureControls() {
  for (const obj of entities.values()) {
    if (!furnitureDomains(obj.userData.type).length || kitchenSpec(obj.userData.type)) continue;
    const entry = record(obj);
    if (entry.entityId && available(obj)) syncEntity(obj, ha.getState(entry.entityId));
    else if (!entry.entityId) { entry.value = modelValue(obj); entry.confirmed = { ...entry.value }; }
  }
  for (const [obj, entry] of runtime) if (!obj.parent) { clearTimeout(entry.timer); runtime.delete(obj); }
  if (selected && !attached(selected)) {
    selected = null;
    hidePanel('furniture-control-panel');
  }
  render();
}

export function openFurnitureControls(obj) {
  if (state.editMode) return false;
  if (!attached(obj) || !furnitureDomains(obj.userData.type).length || !ha) return false;
  if (kitchenSpec(obj.userData.type) && !isFloorSceneReady()) return false;
  selected = obj;
  refreshFurnitureControls();
  openExclusivePanel('furniture-control-panel');
  setSelectionScan(obj);
  render();
  return true;
}

export function initFurnitureControls({ ha: client }) {
  if ($('furniture-control-panel')) return;
  ha = client;
  document.addEventListener('device-edit-mode-change', () => {
    for (const [obj, entry] of runtime) {
      clearTimeout(entry.timer);
      if (entry.pending) { entry.value = { ...entry.confirmed }; applyModel(obj, entry.value); }
      entry.pending = null;
      entry.inFlight = null;
      entry.sequence++;
    }
  });
  const panel = document.createElement('aside');
  panel.id = 'furniture-control-panel';
  panel.className = 'panel hidden';
  panel.innerHTML = `<div class="panel-header"><div><strong id="furniture-control-title"></strong><div id="furniture-control-entity" class="muted"></div></div><button type="button" class="panel-sheet-toggle" aria-label="收起面板" aria-expanded="true" aria-controls="furniture-control-body"><span aria-hidden="true"></span></button><button type="button" id="furniture-control-close" class="icon-btn" aria-label="关闭"><span aria-hidden="true">&times;</span></button></div>
    <div class="panel-body" id="furniture-control-body"><div id="furniture-control-status" class="muted" role="status"></div>
    <div id="furniture-cover-controls"><div class="furniture-control-actions"><button type="button" id="furniture-cover-open">打开</button><button type="button" id="furniture-cover-stop">停止</button><button type="button" id="furniture-cover-close">关闭</button></div><div id="furniture-position-row"><label for="furniture-cover-position">开度 <output id="furniture-cover-value"></output></label><input id="furniture-cover-position" type="range" min="0" max="100" step="1" aria-label="窗帘开度"><div class="furniture-control-number"><label for="furniture-cover-percent">目标开度</label><input id="furniture-cover-percent" type="number" min="0" max="100" step="1"><span>%</span></div></div></div>
    <div id="furniture-fan-controls"><label class="furniture-control-number">启停<input type="checkbox" id="furniture-fan-power" aria-label="风扇启停"></label><div id="furniture-speed-row"><label for="furniture-fan-speed">转速 <output id="furniture-speed-value"></output></label><input id="furniture-fan-speed" type="range" min="0" max="100" step="1" aria-label="风扇转速"></div></div>
    <div id="furniture-climate-controls"><label id="furniture-mode-row" class="furniture-control-number">模式<select id="furniture-climate-mode" aria-label="空调模式"></select></label><label id="furniture-temperature-row" class="furniture-control-number">目标温度<input id="furniture-climate-temperature" type="number" aria-label="空调目标温度"><span id="furniture-temperature-unit"></span></label></div>
    <div id="furniture-switch-controls"><label class="furniture-control-number">电源<input type="checkbox" id="furniture-switch-power" aria-label="设备电源"></label></div></div>`;
  document.body.appendChild(panel);
  kitchenCard = createKitchenCard(panel, ha, obj => selected === obj && attached(obj) && isFloorSceneReady());
  // Invalidate queued clicks even when the same panel reopens in this task.
  document.addEventListener('panel-hiding', event => {
    if (event.detail.id === panel.id) kitchenCard.clear();
  });
  $('furniture-control-close').addEventListener('click', () => { selected = null; clearSelectionScan(); hidePanel(panel.id); });
  const toggle = panel.querySelector('.panel-sheet-toggle');
  new MutationObserver(() => {
    if (!panel.classList.contains('hidden')) return;
    if (selected && getSelectionScanState().id === selected.userData.id) clearSelectionScan();
    selected = null;
    kitchenCard.clear();
    if (panel.classList.contains('sheet-collapsed')) panel.classList.remove('sheet-collapsed');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', '收起面板');
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });
  toggle.addEventListener('click', () => {
    const expanded = !panel.classList.toggle('sheet-collapsed');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? '收起面板' : '展开面板');
  });
  for (const action of ['open', 'close', 'stop']) $('furniture-cover-' + action).addEventListener('click', () => command(action));
  $('furniture-switch-power').addEventListener('change', event => command('power', event.target.checked));
  for (const [id, action] of [['furniture-cover-position', 'position'], ['furniture-fan-speed', 'speed']]) {
    $(id).addEventListener('input', () => command(action, $(id).value, 200));
    $(id).addEventListener('change', () => command(action, $(id).value));
  }
  for (const [id, action] of [['furniture-cover-percent', 'position'], ['furniture-climate-temperature', 'temperature']]) {
    $(id).addEventListener('change', () => {
      const valid = $(id).value.trim() !== '' && $(id).checkValidity();
      $(id).setAttribute('aria-invalid', String(!valid));
      if (valid) command(action, Number($(id).value));
    });
  }
  $('furniture-fan-power').addEventListener('change', () => command('power', $('furniture-fan-power').checked));
  $('furniture-climate-mode').addEventListener('change', () => command('mode', $('furniture-climate-mode').value));
  panel.addEventListener('focusout', () => requestAnimationFrame(render));
  ha.onState((id, entity, _old, meta) => {
    for (const obj of entities.values()) {
      if (!obj.userData.entityId || !furnitureDomains(obj.userData.type).length || kitchenSpec(obj.userData.type)) continue;
      if (meta?.full || id === obj.userData.entityId) syncEntity(obj, meta?.full ? ha.getState(obj.userData.entityId) : entity, true);
    }
    render();
    requestRender();
  });
  ha.onStatus(status => {
    if (status !== 'connected') kitchenCard.clear();
    if (status !== 'connected') for (const [obj, entry] of runtime) {
      if (!entry.entityId) continue;
      entry.value = { ...entry.confirmed };
      applyModel(obj, entry.value);
      clearTimeout(entry.timer);
      entry.pending = null;
      entry.inFlight = null;
      entry.sequence++;
    }
    render();
    requestRender();
  });
}
