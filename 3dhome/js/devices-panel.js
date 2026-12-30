/**
 * Device control panel + Home Assistant UI binding.
 */
import { state } from "./state.js";
import { batchControlFilter, uniqueByEntity } from './home-logic.js';
import { registerLightColorSource } from './light-color.js';
import { toast, $, showConfirm, openExclusivePanel, hidePanel } from "./utils.js";
import {
  HomeAssistantClient,
  applyHaEventToDevices,
  applyHaStateToDevice,
  deviceTypeFromEntity,
  getHaDeviceStateVersion,
} from "./ha-client.js";
import { loadSettingsFromSqlite, saveSettingsToSqlite } from "./storage.js";
import { updateAllLabels, registerOverlayHooks } from "./overlays.js";
import { rebuildZoneMeshes } from "./zones.js";
import { refreshDeviceViews, updateDevice } from "./device-state.js";
import { pushUndo } from "./undo.js";
import { deviceCapabilities, canControlDevice, extraService, isDeviceBindingCompatible, snapFanPercentage } from './device-capabilities.js';
import { parseFiniteInput } from './edit-history.js';
import { DEVICE_LAYERS, changeDeviceOrganizationLayer, mergeDeviceOrganization, removeDeviceOrganization, normalizeDeviceOrganization, matchesPreviewLayer } from './device-organization.js';
import { collectionFields, collectionAdjustment } from './collection-controls.js';
import { isFloorSceneReady } from './floors.js';
import { transactDeviceOrganization } from './device-organization-history.js';
import { openCollectionMemberEditor } from './device-collection-create.js';
import { showDeviceCatalog } from './device-catalog.js';
import { attachEntityPicker, refreshEntityPickers } from './entity-picker.js';
import { syncEditorField, commitEditorField, showFieldError } from './editor-drafts.js';
import { deviceBindingDomains, deviceModel, DEVICE_TYPE_NAMES, HVAC_MODE_NAMES, isRelayLight, normalizeDevicePresentation, deviceInstallationRange, installationMetres } from './device-presentation.js';
import { bindingOwners, changeBinding } from './entity-bindings.js';
import { canEditKind } from './canvas-layers.js';
import { initDeviceInspector, syncDeviceInspector } from './device-inspector.js';
import { initMetricBindingsPanel, syncMetricBindingsPanel } from './metric-bindings-panel.js';
import { metricSpecFor, refreshMetricDevice, refreshMetricDevices } from './metric-device.js';
import { WALL_H } from './constants.js';
import { coverOptions, renderDeviceCard } from './device-cards.js';
import { assignDeviceArea, deviceAreaName, deviceArea, followsPosition, hasBoundary } from './areas.js';

export const ha = new HomeAssistantClient({ canCallService: () => !state.editMode });
export const settings = { haUrl: '', autoConnect: false, managed: false };
let haToken = '';
let haSettingsDraft = false;
let haSettingsWrite = null;
const haWriteTimers = new Map();
const haWriteVersions = new Map();
const sliderBefore = new Map();
const collectionWrites = new Map();
let catalogReturn = null;
let haStatusDetail = '';
export const canControl = (dev) => canControlDevice(dev, ha);

export async function hydrateSettingsFromSqlite() {
  const previousWrite = haSettingsWrite;
  const remote = await loadSettingsFromSqlite();
  if (!remote) return false;
  if (remote.managed === true) {
    settings.managed = true;
    settings.autoConnect = true;
    settings.haUrl = haToken = '';
    for (const item of document.querySelectorAll('[data-ha-manual]')) item.hidden = true;
    $('ha-managed').hidden = false;
    restoreHaSettingsInputs();
    ha.connectManaged();
    return true;
  }
  if (previousWrite !== haSettingsWrite) return false;
  settings.haUrl = typeof remote.haUrl === 'string' ? remote.haUrl.trim() : '';
  settings.autoConnect = remote.autoConnect === true;
  haToken = typeof remote.token === 'string' ? remote.token : '';
  if (!haSettingsDraft) {
    restoreHaSettingsInputs();
    if (settings.autoConnect && haToken && settings.haUrl && ha.status === 'disconnected') ha.connect(settings.haUrl, haToken);
  }
  return true;
}

function restoreHaSettingsInputs() {
  haSettingsDraft = false;
  if ($('ha-url')) $('ha-url').value = settings.haUrl;
  if ($('ha-token')) $('ha-token').value = haToken;
  updateHaStatusUi(ha.status);
}

async function persistHaSettings(notify = false) {
  const button = $('btn-ha-save');
  const feedback = $('ha-save-feedback');
  button.disabled = true;
  feedback.textContent = '正在保存…';
  feedback.classList.remove('is-error');
  // Keep connect/disconnect responsive while writing their preferences in order.
  const snapshot = { ...settings, token: haToken };
  const write = Promise.resolve(haSettingsWrite).then(() => saveSettingsToSqlite(snapshot));
  haSettingsWrite = write;
  const saved = await write;
  if (write !== haSettingsWrite) return;
  feedback.textContent = saved ? '已保存到服务端' : '保存失败，可重试';
  feedback.classList.toggle('is-error', !saved);
  button.disabled = false;
  if (saved && notify) toast('已保存到服务端', 'success');
}

const stopsFor = input => $(input.id + '-stops') || input.closest('.row').querySelector('.level-stops');
function syncStops(input) {
  for (const button of stopsFor(input).querySelectorAll('[data-level]')) {
    const value = Number(button.dataset.level);
    button.disabled = input.disabled || value < Number(input.min) || value > Number(input.max);
    button.setAttribute('aria-pressed', String(!button.disabled && value === input.valueAsNumber));
    button.title = value + (input.id === 'brightness' ? '%' : ' K');
  }
}

function syncDeviceVisual(dev) {
  if (state.editMode || !dev || $('control-panel').classList.contains('hidden')) return;
  const { entityId } = dev;
  const entity = ha.getState(entityId);
  const isCurrentSelection = () => state.selectedDeviceId === dev.id && state.devices.includes(dev)
    && dev.entityId === entityId && !$('control-panel').classList.contains('hidden');
  renderDeviceCard($('control-panel'), {
    ...dev, deviceClass: entity?.attributes?.device_class || dev.deviceClass,
    hvacAction: entity?.attributes?.hvac_action,
  }, deviceCapabilities(dev, entity), canControl(dev), {
    ha, isCurrentSelection, isCurrent: () => isCurrentSelection() && canControl(dev),
  });
}

function syncControlUi(dev) {
  const caps = deviceCapabilities(dev, ha.getState(dev.entityId));
  const enabled = !state.editMode && canControl(dev);
  const row = (id, show) => { if ($(id)) $(id).style.display = show ? '' : 'none'; };
  row('power-row', !state.editMode && caps.power);
  row('brightness-row', !state.editMode && (caps.brightness || caps.position || caps.speed));
  row('kelvin-row', !state.editMode && caps.kelvin);
  row('cover-actions', !state.editMode && (caps.open || caps.close || caps.stop));
  row('vacuum-actions', !state.editMode && !!(caps.vacuumActions?.returnHome || caps.vacuumActions?.locate));
  row('media-mute-row', !state.editMode && !!caps.mute);
  if ($('media-mute')) {
    $('media-mute').checked = !!dev.muted;
    $('media-mute').disabled = !enabled || !caps.mute;
  }
  row('scene-actions', !state.editMode && caps.activate);
  row('device-climate-controls', !state.editMode && (caps.temperature || caps.hvacModes.length));
  if ($('device-climate-mode')) {
    const modes = $('device-climate-mode');
    if (modes.dataset.modes !== caps.hvacModes.join(',')) {
      modes.replaceChildren(...caps.hvacModes.map(mode => new Option(HVAC_MODE_NAMES[mode] || mode, mode)));
      modes.dataset.modes = caps.hvacModes.join(',');
    }
    modes.value = dev.hvacMode || 'off'; modes.disabled = !enabled || !caps.hvacModes.length;
    modes.closest('.field').hidden = !caps.hvacModes.length;
    const input = $('device-climate-temperature');
    input.closest('.field').hidden = !caps.temperature;
    input.closest('.field').querySelector('label').textContent = caps.waterHeater
      ? '目标水温' + (caps.unit ? ' · ' + caps.unit : '') : '目标温度';
    if (document.activeElement !== input || !enabled) input.value = dev.temperature ?? '';
    if (caps.temperature) Object.assign(input, { min: caps.min, max: caps.max, step: caps.step });
    input.disabled = !enabled || !caps.temperature;
  }
  if ($('scene-activate')) $('scene-activate').disabled = !enabled;
  for (const action of ['open', 'close', 'stop']) {
    const button = $(`cover-${action}`);
    if (button) { button.hidden = !caps[action]; button.disabled = !enabled; }
  }
  for (const [id, action] of [['vacuum-return', 'returnHome'], ['vacuum-locate', 'locate']]) {
    const button = $(id);
    if (button) { button.hidden = !caps.vacuumActions?.[action]; button.disabled = !enabled; }
  }
  $('toggle-power').disabled = !enabled || !caps.power;
  $('brightness').disabled = !enabled || !(caps.brightness || caps.position || caps.speed);
  $('brightness').step = caps.sliderStep || 1;
  $('kelvin').disabled = !enabled || !caps.kelvin;
  $('brightness').setAttribute('aria-label', caps.vacuum ? '吸力' : caps.mediaPlayer ? '音量' : caps.position ? '开度' : caps.speed ? '转速' : '亮度');
  const { minKelvin: min, maxKelvin: max } = caps;
  Object.assign($('kelvin'), { min, max, step: dev.entityId ? 1 : 50 });
  if (caps.kelvin) {
    // Keep quick choices useful even for strips with a narrow white range.
    const neutral = min < 4000 && max > 4000 ? 4000 : Math.round((min + max) / 2);
    const stops = dev.entityId ? [min, neutral, max] : [2700, 4000, 6000];
    stopsFor($('kelvin')).querySelectorAll('[data-level]').forEach((button, i) => {
      button.dataset.level = stops[i];
      button.hidden = stops.indexOf(stops[i]) !== i;
    });
  }
  stopsFor($('brightness')).hidden = dev.type !== 'light' || !caps.brightness;
  for (const id of ['brightness', 'kelvin']) syncStops($(id));
  if ($('device-availability')) $('device-availability').textContent = !dev.entityId ? '本地模拟' : !isDeviceBindingCompatible(dev) ? '绑定与类型不兼容，请重新绑定' : canControl(dev) ? '已连接' : '离线';
}

function syncAreaField(dev) {
  const automatic = followsPosition(dev);
  const selected = deviceArea(dev, state.zones);
  const name = selected?.name || (automatic ? '' : dev.room);
  const picker = $('device-room');
  const areas = state.zones.filter(hasBoundary);
  const signature = JSON.stringify([areas.map(z => [z.id, z.name]), automatic, name, selected?.id]);
  if (picker.dataset.areas !== signature) {
    picker.dataset.areas = signature;
    const options = [new Option(automatic && name ? '自动 · ' + name : '按位置自动分配', '')];
    if (!automatic && !selected) {
      const missing = new Option('区域不可用 · 请重新选择', '');
      missing.disabled = true;
      options.push(missing);
    }
    picker.replaceChildren(...options, ...areas.map(zone => new Option(zone.name, zone.id)));
    if (automatic) picker.value = '';
    else if (selected) picker.value = selected.id;
    else picker.selectedIndex = 1;
  }
  $('device-area-auto').setAttribute('aria-pressed', String(automatic));
  $('device-area-mode').textContent = automatic ? '跟随位置' : selected ? '手动指定' : '区域不可用';
  if (state.editMode) $('panel-room').textContent = name || '未分区';
}

function fillOrganizationSelects(dev) {
  const layer = $('device-layer');
  if (layer) {
    layer.value = dev.layerId;
    const hint = $('device-layer-hint');
    hint.hidden = !dev.collectionId;
    if (dev.collectionId) {
      const group = state.deviceCollections.find(item => item.id === dev.collectionId);
      const others = state.devices.filter(item => item.collectionId === dev.collectionId && item.id !== dev.id);
      hint.textContent = group && others.length === 1
        ? `单独移出或改分类将解散「${group.name}」，「${others[0].name}」会保留。换成员请使用「加入合集」。`
        : '更改分类后，此设备会退出当前合集。';
    }
  }
  const select = $('device-collection');
  if (!select) return;
  select.replaceChildren(new Option('不加入合集（独立标签）', ''));
  for (const group of state.deviceCollections || []) {
    if (group.layerId === dev.layerId) select.add(new Option(group.name, group.id));
  }
  select.value = dev.collectionId || '';
}

function typeTitle(t) {
  return DEVICE_TYPE_NAMES[t] || '设备';
}

function fillEntitySelect(dev) {
  const sel = $("entity-select");
  if (!sel) return;
  const domains = deviceBindingDomains(dev);
  const hint = sel.closest('.field').querySelector('.field-hint');
  if (hint) hint.textContent = domains.includes('water_heater')
    ? '选择热水器（water_heater）可按实体能力调温。普通开关仅支持手动启停，热水器不参与批控。'
    : dev.type === 'light'
    ? '可绑定灯光（light）或通断器（switch）。通断器仅支持开关，会参与灯光场景。'
    : '搜索兼容实体并确认绑定；控制设备请返回预览';
  const list = ha.status === "connected" ? ha.listEntities(domains) : [];
  sel.innerHTML = `<option value="">— 未绑定（本地模拟）—</option>`;
  for (const st of list) {
    const opt = document.createElement("option");
    opt.value = st.entity_id;
    opt.textContent = `${st.attributes?.friendly_name || st.entity_id} (${st.entity_id})`;
    sel.appendChild(opt);
  }
  if (dev.entityId && ![...sel.options].some((o) => o.value === dev.entityId)) {
    const opt = document.createElement("option");
    opt.value = dev.entityId;
    opt.textContent = dev.entityId;
    sel.appendChild(opt);
  }
  sel.value = dev.entityId || "";
  attachEntityPicker(sel, {
    isConnected: () => ha.status === 'connected',
    getEntities: () => ha.listEntities(domains),
    getState: id => ha.getState(id),
    isEnabled: () => canEditKind('device') && state.selectedDeviceId === dev.id,
    getBindingOwners: () => bindingOwners({ kind: 'device', id: dev.id }),
  });
}

// Keep scaled mounting limits and previously saved sub-millimetre positions
// intact, even when the generic numeric field formatter would round them.
const deviceHeightText = device => String(installationMetres(device.y ?? 0));

export function openPanel(id, { returnToCatalog = false, refreshOnly = false, resetDrafts = false } = {}) {
  if (state.editMode && !canEditKind('device')) return;
  const dev = state.devices.find((d) => d.id === id);
  if (!dev) return;
  if (returnToCatalog && state.editMode) {
    catalogReturn = {
      floorId: state.activeFloorId,
      layerId: state.currentMode,
      tool: state.currentTool,
      scrollTop: $('device-catalog-list')?.scrollTop || 0,
    };
  } else if ($('control-panel')?.classList.contains('hidden')) {
    catalogReturn = null;
  }
  state.selectedCollectionId = null;
  state.selectedDeviceId = id;
  if (!refreshOnly && state.editMode) document.dispatchEvent(new CustomEvent('device-selection', { detail: { id } }));
  if (!refreshOnly) openExclusivePanel("control-panel");
  const model = deviceModel(dev.modelId);
  const typeName = !state.editMode && model?.category === 'appliances' ? model.groupName : typeTitle(dev.type);
  $("panel-title").textContent = state.editMode ? typeName : dev.name || typeName;
  const area = deviceAreaName(dev, state.zones) || '未分区';
  $("panel-room").textContent = state.editMode ? area : [area, typeName].join(' · ');
  const owner = `${state.activeFloorId}:${dev.id}`;
  syncAreaField(dev);
  for (const [field, value] of Object.entries({ 'device-name': dev.name || '',
    'dev-y': deviceHeightText(dev), 'device-type': dev.type })) {
    syncEditorField($(field), value, owner, resetDrafts);
  }
  document.querySelectorAll("#control-panel .device-config-only").forEach((el) => {
    el.hidden = !state.editMode;
  });

  const isSensor = dev.type === "sensor";
  const isBinary = dev.type === "binary_sensor";
  const isLight = dev.type === "light";
  const metric = metricSpecFor(dev);
  if (metric) refreshMetricDevice(dev, id => ha.getState(id));
  // Primary metric roles derive entityId; auxiliary fan models keep their fan binding.
  const bindingField = $("entity-select")?.closest(".field");
  if (bindingField) bindingField.hidden = !state.editMode || (!!metric && !metric.auxiliary);
  if ($("power-row")) $("power-row").style.display = isSensor || isBinary ? "none" : "";
  // Vacuum rides the shared brightness rail as its suction level, media players
  // reuse it as the volume slider.
  const showLevelRow = isLight || dev.type === 'vacuum' || dev.type === 'media_player';
  if ($("brightness-row")) $("brightness-row").style.display = showLevelRow ? "" : "none";
  if ($("kelvin-row")) $("kelvin-row").style.display = isLight ? "" : "none";
  if ($("sensor-row")) {
    $("sensor-row").style.display = isSensor || isBinary ? "" : "none";
    if (metric) {
      const view = dev.metricView;
      $("sensor-row").firstElementChild.textContent = view?.ok ? view.primary.label : "计量读数";
      if ($("sensor-value")) {
        $("sensor-value").textContent = view?.ok
          ? `${view.primary.text}${view.grade && view.grade.id !== "unknown" ? " · " + view.grade.label : ""}`
          : view?.boundCount ? "暂无有效读数" : "未绑定指标";
      }
    } else {
      $('sensor-row').firstElementChild.textContent = '读数';
      if ($("sensor-value")) {
        $("sensor-value").textContent = isSensor
          ? `${dev.stateText ?? "—"}${dev.unit ? " " + dev.unit : ""}`
          : dev.on
            ? "已触发"
            : "未触发";
      }
    }
  }
  if ($("toggle-power")) $("toggle-power").checked = !!dev.on;
  syncControlUi(dev);
  if ($("brightness")) $("brightness").value = String(dev.brightness ?? 0);
  if ($("brightness-val")) $("brightness-val").textContent = `${dev.brightness ?? 0}%`;
  if ($("kelvin")) $("kelvin").value = String(dev.kelvin ?? 4000);
  if ($("kelvin-val")) $("kelvin-val").textContent = `${$('kelvin').value}K`;
  syncStops($('brightness'));
  syncStops($('kelvin'));
  syncDeviceVisual(dev);
  if (!refreshOnly) { fillEntitySelect(dev); fillOrganizationSelects(dev); }
  syncDeviceInspector(resetDrafts);
  syncMetricBindingsPanel(resetDrafts);
  updateAllLabels();
}

export function closePanel({ returnToCatalog = false, keepSelection = state.editMode } = {}) {
  const previous = catalogReturn;
  catalogReturn = null;
  if (!keepSelection) state.selectedDeviceId = null;
  hidePanel("control-panel");
  updateAllLabels();
  if (returnToCatalog && previous && state.editMode &&
      state.activeFloorId === previous.floorId && state.currentMode === previous.layerId &&
      state.currentTool === previous.tool) {
    showDeviceCatalog();
    $('device-catalog-list').scrollTop = previous.scrollTop;
  }
}

function controlSnapshot(dev) {
  return { on: !!dev.on, brightness: dev.brightness, kelvin: dev.kelvin, temperature: dev.temperature, hvacMode: dev.hvacMode, muted: !!dev.muted };
}

// One debounce/version owner per live entity. Keep the picked model for UI/position.
function controlOwner(dev) {
  return dev.entityId ? state.devices.find(d => d.entityId === dev.entityId) || dev : dev;
}

function assignControl(dev, patch) {
  Object.assign(dev, patch);
  if (!dev.entityId) return;
  for (const other of state.devices) {
    if (other === dev || other.entityId !== dev.entityId) continue;
    if (dev.type !== other.type && dev.entityId.startsWith('switch.')) {
      // Switch and lamp representations share power, not each other's
      // dimmer values. The same conversion is needed during rollback.
      if ('on' in patch) {
        other.on = patch.on;
        if (isRelayLight(other)) other.brightness = patch.on ? 100 : 0;
      }
    } else Object.assign(other, patch);
  }
}

async function writeDeviceToHa(dev, payload, previous, version, eventVersion, command, movement) {
  if (!dev.entityId) return true;
  if (state.editMode || state.showAllFloors || state.suppressHaWrite || !state.devices.includes(dev)) return false;
  try {
    if (!canControl(dev)) throw new Error("Home Assistant 已断开或设备离线");
    const entity = ha.getState(dev.entityId);
    const caps = deviceCapabilities(dev, entity);
    if (dev.type === 'light') {
      // HA treats color temperature as a mode change. Never send the last
      // white temperature with a brightness gesture or a power toggle.
      if (!caps[command]) throw new Error('灯光属性已变更');
      const data = { on: payload.on };
      if (command === 'brightness') data.brightness = payload.brightness;
      if (command === 'kelvin') data.kelvin = Math.min(caps.maxKelvin, Math.max(caps.minKelvin, payload.kelvin));
      await ha.setLight(dev.entityId, data);
    } else if (dev.type === 'switch' && !caps.waterHeater) {
      await ha.setSwitch(dev.entityId, payload.on);
    } else {
      const value = dev.type === 'cover' ? movement : command === 'speed' ? payload.brightness
        : command === 'power' ? payload.on : payload[command];
      const call = extraService(dev, entity, command, value);
      if (!call) throw new Error('设备不再支持该操作');
      await ha.callService(call.domain, call.service, call.data, { entity_id: dev.entityId });
    }
    return true;
  } catch (error) {
    if (haWriteVersions.get(dev.id) !== version || getHaDeviceStateVersion(dev) !== eventVersion || !state.devices.includes(dev)) return false;
    assignControl(dev, previous);
    refreshDeviceViews();
    if (state.devices.some(d => d.id === state.selectedDeviceId && d.entityId === dev.entityId)
      && !$('control-panel').classList.contains('hidden')) openPanel(state.selectedDeviceId, { refreshOnly: true });
    toast("HA 控制失败，已恢复设备状态: " + (error.message || error), "warn");
    return false;
  }
}

function queueHaWrite(picked, previous, delay, command = null) {
  const dev = controlOwner(picked);
  if (!dev.entityId) return Promise.resolve(true);
  if (state.editMode || !canControl(dev) || state.suppressHaWrite) return Promise.resolve(false);
  const version = (haWriteVersions.get(dev.id) || 0) + 1;
  haWriteVersions.set(dev.id, version);
  const pending = haWriteTimers.get(dev.id);
  if (pending) clearTimeout(pending.timer);
  const rollback = pending?.previous || previous;
  const payload = controlSnapshot(dev);
  const eventVersion = getHaDeviceStateVersion(dev);
  command ??= pending?.command ?? 'power';
  const position = command === 'position' ? payload.brightness : undefined;
  const movement = dev.type === 'cover' && state.selectedDeviceId === picked.id && $('device-card-dialog')?.open
    ? coverOptions($('control-panel'), position) : position;
  if (!delay) {
    haWriteTimers.delete(dev.id);
    return writeDeviceToHa(dev, payload, rollback, version, eventVersion, command, movement);
  }
  const queued = { previous: rollback, payload, eventVersion, command, entityId: dev.entityId };
  const timer = setTimeout(() => {
    haWriteTimers.delete(dev.id);
    if (dev.entityId === queued.entityId) void writeDeviceToHa(dev, queued.payload, queued.previous, version, queued.eventVersion, command, movement);
  }, delay);
  queued.timer = timer;
  haWriteTimers.set(dev.id, queued);
}

export function toggleDevicePower(id) {
  if (state.editMode) return false;
  const dev = state.devices.find((item) => item.id === id);
  if (!dev || !deviceCapabilities(dev, ha.getState(dev.entityId)).power || !canControl(dev)) return false;
  const patch = { on: !dev.on };
  if (['light', 'fan'].includes(dev.type) && patch.on && Number(dev.brightness || 0) <= 0) patch.brightness = 100;
  return controlDevice(id, patch);
}

export async function activateDeviceScene(id) {
  const dev = state.devices.find(item => item.id === id);
  if (state.editMode || state.showAllFloors || state.suppressHaWrite || !dev || dev.type !== 'scene' || !canControl(dev)) return false;
  try {
    if (dev.entityId) await ha.callService(dev.entityId.split('.')[0], 'turn_on', {}, { entity_id: dev.entityId });
    else updateDevice(dev, { stateText: '已激活' }, { save: true });
    if ($('device-card-dialog')?.open && state.selectedDeviceId === id) {
      const display = $('control-panel').querySelector('.card-metric strong');
      if (display) display.textContent = '已激活';
    } else toast('场景已激活', 'success');
    return true;
  } catch (error) {
    toast('场景激活失败: ' + (error.message || error), 'warn');
    return false;
  }
}

export function controlDevice(id, patch, { delay = 0, command = null, gesture = false, onSettled } = {}) {
  const reject = () => { onSettled?.(false); return false; };
  if (state.editMode || state.showAllFloors || state.suppressHaWrite) return reject();
  const dev = state.devices.find(item => item.id === id);
  if (!dev || !canControl(dev)) return reject();
  const caps = deviceCapabilities(dev, ha.getState(dev.entityId));
  // Vacuum lifecycle commands (returnHome/locate) and media mute are not caps
  // keys; they go straight to extraService like the cover/scene paths.
  const vacuumCommand = dev.type === 'vacuum' && ['pause', 'stop', 'returnHome', 'locate'].includes(command);
  if (caps.readOnly || (command && command !== 'hvacMode' && !vacuumCommand && !caps[command])) return reject();
  if ('hvacMode' in patch && !caps.hvacModes.includes(patch.hvacMode)) return reject();
  if ('temperature' in patch && (!caps.temperature || !Number.isFinite(patch.temperature)
    || (dev.entityId && !extraService(dev, ha.getState(dev.entityId), 'temperature', patch.temperature)))) return reject();
  const previous = controlSnapshot(dev);
  const before = structuredClone(dev);
  const allowed = {};
  if ('on' in patch && (caps.power || caps.open || caps.close || caps.position)) allowed.on = !!patch.on;
  if ('on' in allowed && dev.type === 'light' && !caps.brightness) allowed.brightness = allowed.on ? 100 : 0;
  if ('brightness' in patch && (caps.brightness || caps.position || caps.speed)) allowed.brightness = Math.max(0, Math.min(100, Number(patch.brightness) || 0));
  if (caps.speed && dev.entityId && 'brightness' in allowed && (gesture || !('on' in patch))) {
    allowed.brightness = snapFanPercentage(allowed.brightness, caps.percentageStep);
    allowed.on = allowed.brightness > 0;
  }
  if ('kelvin' in patch && caps.kelvin) allowed.kelvin = Math.max(caps.minKelvin, Math.min(caps.maxKelvin, Number(patch.kelvin) || 4000));
  if (caps.waterHeater && 'temperature' in patch) allowed.temperature = patch.temperature;
  if (dev.type === 'climate') {
    if ('on' in allowed) allowed.hvacMode = allowed.on ? (dev.hvacMode && dev.hvacMode !== 'off' ? dev.hvacMode : caps.hvacModes.find(mode => mode !== 'off') ?? dev.hvacMode) : 'off';
    if ('hvacMode' in patch && caps.hvacModes.includes(patch.hvacMode)) { allowed.hvacMode = patch.hvacMode; allowed.on = patch.hvacMode !== 'off'; }
    if ('temperature' in patch) allowed.temperature = Math.max(caps.min, Math.min(caps.max, patch.temperature));
  }
  if (gesture && !sliderBefore.has(id)) sliderBefore.set(id, before);
  const changed = Object.entries(allowed).some(([key, value]) => dev[key] !== value);
  if (changed) {
    assignControl(dev, allowed);
    refreshDeviceViews({ save: true });
  }
  const levelCommand = caps.position ? 'position' : caps.speed ? 'speed' : 'brightness';
  const operation = command || ('temperature' in allowed ? 'temperature' : 'kelvin' in allowed ? 'kelvin'
    : 'brightness' in allowed && (gesture || caps.position || !('on' in patch)) ? levelCommand : 'power');
  const completion = changed || command || haWriteTimers.has(controlOwner(dev).id) ? queueHaWrite(dev, previous, delay, operation) : true;
  if (onSettled) Promise.resolve(completion).then(value => onSettled(value !== false));
  if (changed && state.editMode && !gesture) pushUndo({ type: 'editDevice', id, value: before });
  return changed || !!command;
}

function powerAction(dev, on) {
  const caps = deviceCapabilities(dev, ha.getState(dev.entityId));
  if (caps.readOnly || caps.activate) return null;
  if (dev.type === 'cover') {
    const command = on ? 'open' : 'close';
    if (!caps[command] && !caps.position) return null;
    return { patch: { on, brightness: on ? 100 : 0 }, command: caps[command] ? command : null };
  }
  if (!caps.power) return null;
  const patch = { on };
  if (['light', 'fan'].includes(dev.type)) patch.brightness = on ? Math.max(1, Number(dev.brightness) || 100) : 0;
  return { patch, command: null };
}

function deviceTask(dev, action) {
  if (!action) return null;
  if (action.color) return async () => {
    if (!dev.entityId?.startsWith('light.')) return false;
    await ha.callService('light', 'turn_on', action.color, { entity_id: dev.entityId });
    return true;
  };
  return () => new Promise(resolve => {
    controlDevice(dev.id, action.patch, { command: action.command, onSettled: resolve });
  });
}

export function devicePowerTask(dev, on, allowed = batchControlFilter(state.devices)) {
  return !state.editMode && allowed(dev) && canControl(dev) ? deviceTask(dev, powerAction(dev, on)) : null;
}

const collectionMemberSignature = (members, allowed) =>
  JSON.stringify(members.map(dev => [dev.id, dev.type, dev.entityId || null, allowed(dev)]).sort());

export function collectionControlStatus(collectionId) {
  const members = uniqueByEntity(state.devices.filter(device => device.collectionId === collectionId));
  const allowed = batchControlFilter(state.devices);
  const available = on => members.filter(dev => allowed(dev) && canControl(dev) && powerAction(dev, on)).length;
  const onCount = available(true), offCount = available(false);
  const previous = collectionWrites.get(`${state.activeFloorId}:${collectionId}`);
  return { onCount, offCount, ...(previous?.signature === collectionMemberSignature(members, allowed) ? previous : {}) };
}

export function controlCollectionPower(collectionId, on) {
  return controlCollection(collectionId, 'power', on);
}

export async function controlCollection(collectionId, command, value) {
  const group = state.deviceCollections.find(item => item.id === collectionId);
  if (!group || state.editMode || state.suppressHaWrite || !isFloorSceneReady() ||
      !matchesPreviewLayer(group.layerId, state.currentMode)) return false;
  const key = `${state.activeFloorId}:${collectionId}`;
  if (collectionWrites.get(key)?.pending) return false;
  const members = uniqueByEntity(state.devices.filter(dev => dev.collectionId === collectionId));
  const allowed = batchControlFilter(state.devices);
  const on = command === 'power' ? value : undefined;
  let label, targets;
  if (command === 'power') {
    if (typeof on !== 'boolean') return false;
    label = on ? '开启' : '关闭';
    targets = members.map(dev => devicePowerTask(dev, on, allowed)).filter(Boolean);
  } else {
    const field = collectionFields(members, ha, state.devices).get(command);
    if (!field || (typeof value === 'number' && (value < field.min || value > field.max))) return false;
    label = field.label;
    targets = field.targets.map(item => deviceTask(item.dev, collectionAdjustment(item, command, value))).filter(Boolean);
  }
  if (!targets.length) return false;
  const skipped = members.length - targets.length;
  const operation = { pending: true, on, signature: collectionMemberSignature(members, allowed), text: `正在${label} ${targets.length} 台…` };
  collectionWrites.set(key, operation);
  refreshDeviceViews();
  const results = await Promise.allSettled(targets.map(async run => run()));
  const success = results.filter(r => r.status === 'fulfilled' && r.value).length, failed = results.length - success;
  const details = [success ? `${label} ${success} 台` : '未完成'];
  if (failed) details.push(`失败 ${failed}`);
  if (skipped) details.push(`跳过 ${skipped}`);
  Object.assign(operation, { pending: false, warning: failed > 0 || skipped > 0 || !success, text: details.join(' · '),
    detail: `指令完成 ${success} 台，${failed} 台失败，${skipped} 台离线或不支持` });
  if (state.devices.includes(members[0])) refreshDeviceViews({ save: success > 0 && command !== 'color' });
  return success > 0;
}

function applyDeviceChange(event) {
  const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
  if (!dev || !canEditKind('device')) return;
  const input = event.target;
  if (input.id === 'device-name' && !input.value.trim()) { showFieldError(input, '请输入设备名称'); return; }
  if (input.id === 'dev-y') {
    const range = deviceInstallationRange(dev, state.floorHeight ?? WALL_H);
    if (parseFiniteInput(input.value, range.min, range.max) === null) {
      showFieldError(input, `此模型的安装高度范围为 ${range.min}～${range.max} 米`);
      return;
    }
    if (input.validity.stepMismatch) {
      showFieldError(input, '安装高度最多保留三位小数');
      return;
    }
  }
  let removedBinding = null;
  transactDeviceOrganization('编辑设备属性', () => {
    if (input.id === 'device-name' && input.value.trim() && input.value.trim() !== dev.name) {
      dev.name = input.value.trim();
      dev.nameLocked = true;
    }
    if (input.id === 'device-room') {
      const area = state.zones.find(zone => zone.id === input.value && hasBoundary(zone));
      dev.roomAuto = !area;
      if (area) dev.zoneId = area.id;
      assignDeviceArea(dev, state.zones);
    }
    if (input.id === 'device-type' && input.value !== dev.type) {
      dev.type = input.value;
      if (!isDeviceBindingCompatible(dev)) {
        removedBinding = dev.entityId;
        dev.entityId = null;
        dev.haUnavailable = false;
      }
      fillEntitySelect(dev);
      Object.assign(dev, normalizeDevicePresentation(dev));
    }
    if (input.id === 'dev-y') dev.y = Number(input.value);
  });
  commitEditorField(input);
  if (input.id === 'device-room') syncAreaField(dev);
  if ($("panel-title")) $("panel-title").textContent = typeTitle(dev.type);
  syncControlUi(dev);
  if (removedBinding) toast(`类型已改为${typeTitle(dev.type)}，已解除不兼容绑定 ${removedBinding}`, 'warn');
}

function updateHaStatusUi(status, detail) {
  if (detail !== undefined) haStatusDetail = detail;
  detail = haStatusDetail;
  const dot = $("ha-status-dot");
  const text = $("ha-status-text");
  if (dot) dot.className = "ha-dot " + status;
  if (text) {
    const map = {
      disconnected: "未连接",
      connecting: "连接中…",
      connected: "已连接" + (detail ? ` · ${detail}` : ""),
      error: "错误" + (detail ? ` · ${detail}` : ""),
    };
    text.textContent = map[status] || status;
  }
  if ($('ha-connection-detail')) $('ha-connection-detail').textContent = text?.textContent || status;
  const btn = $("btn-ha-connect");
  if (btn) btn.textContent = status === "connected" || status === "connecting" ? "断开" : "连接";
  const live = $("live-pill");
  if (live) {
    live.classList.toggle("online", status === "connected");
    live.title = status === "connected" ? "Home Assistant 已连接" : "本地演示";
    const label = live.querySelector("span:last-child");
    if (label) label.textContent = status === "connected" ? "已连接 HA" : "本地模拟";
  }
}

export function initDevicesPanel() {
  registerLightColorSource(id => ha.getState(id)?.attributes);
  document.addEventListener('device-edit-mode-change', () => {
    for (const [id, pending] of haWriteTimers) {
      clearTimeout(pending.timer);
      const dev = state.devices.find(item => item.id === id);
      if (dev && dev.entityId === pending.entityId) assignControl(dev, pending.previous);
      haWriteVersions.set(id, (haWriteVersions.get(id) || 0) + 1);
    }
    haWriteTimers.clear();
    sliderBefore.clear();
  });
  window.addEventListener('collection-control', event => {
    const { collectionId, on } = event.detail || {};
    void controlCollectionPower(collectionId, on);
  });
  const previewStates = new Map();
  registerOverlayHooks({ readCollectionControlStatus: collectionControlStatus, readPreviewDevice: dev => {
    if (!dev.entityId) return dev;
    const previous = previewStates.get(dev.id);
    const current = { ...dev, ...previous };
    const remote = ha.getState(dev.entityId);
    if (remote) applyHaStateToDevice(current, remote);
    else if (ha.ready) current.haUnavailable = true;
    const fields = ['on', 'brightness', 'kelvin', 'stateText', 'unit', 'name', 'haUnavailable', 'deviceClass'];
    previewStates.set(dev.id, Object.fromEntries(fields.filter(key => key in current).map(key => [key, current[key]])));
    return current;
  } });
  document.addEventListener('deviceviewschange', () => { if (!state.showAllFloors) previewStates.clear(); });
  document.addEventListener('deviceviewschange', () => {
    if (!state.selectedDeviceId || $('control-panel').classList.contains('hidden')) return;
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!dev) return closePanel();
    if (!state.editMode) return syncDeviceVisual(dev);
    syncAreaField(dev);
    syncEditorField($('dev-y'), deviceHeightText(dev), `${state.activeFloorId}:${dev.id}`);
    fillOrganizationSelects(dev);
  });
  document.addEventListener('deviceorganizationrestore', () => {
    for (const dev of state.devices) {
      const pending = haWriteTimers.get(dev.id);
      if (pending) clearTimeout(pending.timer);
      haWriteTimers.delete(dev.id);
      haWriteVersions.set(dev.id, (haWriteVersions.get(dev.id) || 0) + 1);
      if (dev.entityId) {
        const remote = ha.getState(dev.entityId);
        if (remote) applyHaStateToDevice(dev, remote);
      } else if (dev.metricView && !metricSpecFor(dev)) {
        Object.assign(dev, { on: false, haUnavailable: false, unit: '', stateText: '' });
      }
      refreshMetricDevice(dev, id => ha.getState(id));
    }
    if (state.selectedDeviceId && !$('control-panel').classList.contains('hidden')) {
      const dev = state.devices.find(dev => dev.id === state.selectedDeviceId);
      if (!dev) closePanel();
      else {
        openPanel(dev.id, { resetDrafts: true });
      }
    }
  });
  const organization = document.createElement('div');
  organization.className = 'device-config-only';
  organization.innerHTML = `<div class="field"><label for="device-layer">预览分类</label><select id="device-layer"></select>
    <p id="device-layer-hint" class="field-hint" hidden>更改分类后，此设备会退出当前合集。</p></div>
    <div class="field"><label for="device-collection">所属合集</label><select id="device-collection"></select></div>`;
  $('control-panel').querySelector('.panel-body').prepend(organization);
  for (const layer of DEVICE_LAYERS) $('device-layer').add(new Option(layer.name, layer.id));
  $('device-layer').addEventListener('change', () => {
    if (!canEditKind('device') || !state.selectedDeviceId) return;
    const id = state.selectedDeviceId;
    const layerId = $('device-layer').value;
    if (transactDeviceOrganization('修改设备预览分类', draft => changeDeviceOrganizationLayer(draft, { kind: 'device', id }, layerId))) {
      openPanel(id);
    }
  });
  $('device-collection').addEventListener('change', () => {
    if (!canEditKind('device') || !state.selectedDeviceId) return;
    const id = state.selectedDeviceId;
    const collectionId = $('device-collection').value;
    const current = state.devices.find(item => item.id === id);
    if (collectionId && current?.collectionId && current.collectionId !== collectionId) {
      $('device-collection').value = current.collectionId;
      openCollectionMemberEditor({ id: collectionId, seedId: id });
      return;
    }
    transactDeviceOrganization(collectionId ? '加入合集' : '退出合集', draft => {
      if (collectionId) return mergeDeviceOrganization(draft, { kind: 'device', id }, { kind: 'collection', id: collectionId });
      const dev = draft.devices.find(item => item.id === id);
      if (!dev) return;
      dev.collectionId = null;
      const normalized = normalizeDeviceOrganization(draft);
      draft.devices = normalized.devices;
      draft.deviceCollections = normalized.deviceCollections;
    });
    openPanel(id);
  });
  const status = document.createElement('div');
  status.id = 'device-availability';
  status.className = 'muted';
  status.setAttribute('role', 'status');
  const body = $('control-panel').querySelector('.panel-body');
  const advanced = document.createElement('details'); advanced.className = 'property-advanced device-config-only';
  advanced.innerHTML = '<summary>高级属性 · 预览分类与合集</summary>';
  advanced.append(organization, $('device-type').closest('.field'));
  body.append(advanced);
  const nameField = $('device-name').closest('.field');
  const bindingField = $('entity-select').closest('.field');
  body.prepend(nameField, $('device-room').closest('.field'), bindingField, status);
  const typeSelect = $('device-type');
  if (![...typeSelect.options].some(option => option.value === 'climate')) typeSelect.add(new Option('恒温器（空调 / 地暖）', 'climate'));
  // Vacuum and media_player bindings need their own domains; offer them like climate was added.
  if (![...typeSelect.options].some(option => option.value === 'vacuum')) typeSelect.add(new Option('扫地机器人 vacuum', 'vacuum'));
  if (![...typeSelect.options].some(option => option.value === 'media_player')) typeSelect.add(new Option('媒体播放器 media_player（音箱 / 电视）', 'media_player'));
  initDeviceInspector(advanced, device => openPanel(device.id));
  // Multi-metric devices configure per-role bindings instead of one entity.
  const metricFields = initMetricBindingsPanel({ ha });
  document.querySelector('.device-label-fields')?.after(metricFields);
  $('device-area-auto').addEventListener('click', () => {
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!dev || !canEditKind('device')) return;
    transactDeviceOrganization('恢复区域自动分配', () => {
      dev.roomAuto = true;
      assignDeviceArea(dev, state.zones);
    });
    syncAreaField(dev);
  });
  const cover = document.createElement('div');
  cover.id = 'cover-actions';
  cover.className = 'field-row';
  cover.innerHTML = '<button type="button" id="cover-open">打开</button><button type="button" id="cover-stop">停止</button><button type="button" id="cover-close">关闭</button>';
  $('power-row').after(cover);
  // Vacuum lifecycle actions: return-to-base and locate are one-shot commands.
  const vacuumActions = document.createElement('div');
  vacuumActions.id = 'vacuum-actions';
  vacuumActions.className = 'field-row';
  vacuumActions.innerHTML = '<button type="button" id="vacuum-return">回充</button><button type="button" id="vacuum-locate">定位</button>';
  cover.after(vacuumActions);
  // Media players expose a mute checkbox beside the shared volume rail.
  const mediaMute = document.createElement('label');
  mediaMute.id = 'media-mute-row';
  mediaMute.className = 'row';
  mediaMute.innerHTML = '<span>静音</span><input type="checkbox" id="media-mute" aria-label="静音" />';
  vacuumActions.after(mediaMute);
  const sceneActions = document.createElement('div');
  sceneActions.id = 'scene-actions';
  sceneActions.className = 'field-row';
  const activate = document.createElement('button');
  activate.type = 'button';
  activate.id = 'scene-activate';
  activate.textContent = '激活场景';
  activate.addEventListener('click', async () => {
    if (activate.getAttribute('aria-busy') === 'true') return;
    activate.setAttribute('aria-busy', 'true');
    activate.textContent = '执行中…';
    try { await activateDeviceScene(state.selectedDeviceId); }
    finally { activate.removeAttribute('aria-busy'); activate.textContent = '激活场景'; }
  });
  sceneActions.append(activate);
  cover.after(sceneActions);
  const climate = document.createElement('div'); climate.id = 'device-climate-controls';
  climate.innerHTML = '<div class="field"><label for="device-climate-mode">运行模式</label><select id="device-climate-mode"></select></div><div class="field"><label for="device-climate-temperature">目标温度</label><input id="device-climate-temperature" type="number"></div>';
  sceneActions.after(climate);
  $('device-climate-mode').addEventListener('change', event => { controlDevice(state.selectedDeviceId, { hvacMode: event.target.value }, { command: 'hvacMode' }); openPanel(state.selectedDeviceId); });
  $('device-climate-temperature').addEventListener('change', event => {
    const input = event.target;
    const value = parseFiniteInput(input.value, Number(input.min), Number(input.max));
    if (value === null || !input.checkValidity()) { showFieldError(input, '请按设备支持的范围和步长设置温度'); return; }
    controlDevice(state.selectedDeviceId, { temperature: value }, { command: 'temperature' }); commitEditorField(input);
  });
  for (const command of ['open', 'close', 'stop']) $(`cover-${command}`).addEventListener('click', () => {
    const patch = command === 'stop' ? {} : { on: command === 'open', brightness: command === 'open' ? 100 : 0 };
    controlDevice(state.selectedDeviceId, patch, { command });
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (dev) openPanel(dev.id);
  });
  for (const [id, action] of [['vacuum-return', 'returnHome'], ['vacuum-locate', 'locate']]) $(id)?.addEventListener('click', () => {
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!dev || !canControl(dev)) return;
    // Vacuum lifecycle commands change no optimistic field: send the service,
    // then let HA's state event refresh the panel.
    void (async () => {
      try {
        const call = extraService(dev, ha.getState(dev.entityId), action);
        if (!call) throw new Error('设备不再支持该操作');
        await ha.callService(call.domain, call.service, call.data, { entity_id: dev.entityId });
      } catch (error) {
        toast('扫地机器人控制失败：' + (error.message || error), 'warn');
      } finally { openPanel(dev.id); }
    })();
  });
  $("toggle-power")?.addEventListener("change", () => {
    const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
    if (!dev) return;
    const on = $('toggle-power').checked;
    const patch = { on };
    if (on && ['light', 'fan'].includes(dev.type) && !dev.brightness) patch.brightness = 100;
    controlDevice(dev.id, patch);
    openPanel(dev.id);
  });
  $("media-mute")?.addEventListener("change", () => {
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!dev || !canControl(dev)) return;
    // Mute is a one-shot command, not an optimistic field: send volume_mute /
    // volume_unmute and let HA's state event refresh the checkbox.
    void (async () => {
      try {
        const call = extraService(dev, ha.getState(dev.entityId), 'muted', !!$('media-mute').checked);
        if (!call) throw new Error('设备不再支持该操作');
        await ha.callService(call.domain, call.service, call.data, { entity_id: dev.entityId });
      } catch (error) {
        toast('媒体播放器控制失败：' + (error.message || error), 'warn');
      } finally { openPanel(dev.id); }
    })();
  });
  for (const id of ['brightness', 'kelvin']) {
    const input = $(id);
    input.addEventListener('input', () => syncStops(input));
    stopsFor(input).addEventListener('click', event => {
      const button = event.target.closest('[data-level]');
      const dev = state.devices.find(item => item.id === state.selectedDeviceId);
      if (!button || button.disabled || input.disabled || state.editMode || state.showAllFloors ||
          dev?.type !== 'light' || !canControl(dev)) return;
      input.value = button.dataset.level;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  $("brightness")?.addEventListener("input", () => {
    if ($('brightness').disabled) return;
    const v = Number($("brightness").value);
    if ($("brightness-val")) $("brightness-val").textContent = `${Math.round(v)}%`;
    if ($("toggle-power")) $("toggle-power").checked = v > 0;
    controlDevice(state.selectedDeviceId, { brightness: v, on: v > 0 }, { delay: 200, gesture: true });
  });
  $("kelvin")?.addEventListener("input", () => {
    if ($('kelvin').disabled) return;
    if ($("kelvin-val")) $("kelvin-val").textContent = `${$("kelvin").value}K`;
    controlDevice(state.selectedDeviceId, { on: true, kelvin: Number($('kelvin').value) }, { delay: 200, gesture: true });
    $('toggle-power').checked = true;
  });
  for (const id of ['brightness', 'kelvin']) $(id)?.addEventListener('change', () => {
    const dev = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!dev) return;
    if (haWriteTimers.has(controlOwner(dev).id)) queueHaWrite(dev, controlSnapshot(dev), 0);
    const before = sliderBefore.get(dev.id);
    sliderBefore.delete(dev.id);
    if (before && state.editMode && JSON.stringify(before) !== JSON.stringify(dev)) pushUndo({ type: 'editDevice', id: dev.id, value: before });
  });
  $("panel-close")?.addEventListener("click", () => closePanel({ returnToCatalog: true }));
  document.addEventListener('entitybindingschange', ({ detail }) => {
    for (const { kind, id } of detail) {
      if (kind !== 'device') continue;
      const dev = state.devices.find(item => item.id === id);
      const pending = haWriteTimers.get(id);
      if (pending) clearTimeout(pending.timer);
      haWriteTimers.delete(id);
      haWriteVersions.set(id, (haWriteVersions.get(id) || 0) + 1);
      if (dev.entityId) {
        if (['sensor', 'binary_sensor'].includes(dev.type)) dev.type = deviceTypeFromEntity(dev.entityId);
        const remote = ha.getState(dev.entityId);
        if (remote) applyHaStateToDevice(dev, remote);
        else dev.haUnavailable = ha.ready;
      } else {
        dev.haUnavailable = false;
        if (metricSpecFor(dev)?.binding) dev.on = false;
      }
      refreshMetricDevice(dev, id => ha.getState(id));
      if (state.selectedDeviceId === id) openPanel(id, { resetDrafts: true });
    }
  });
  $("entity-select")?.addEventListener("change", event => {
    const dev = state.devices.find(d => d.id === state.selectedDeviceId);
    if (!dev) return;
    const entityId = event.target.value || null;
    if (ha.status !== 'connected' || (entityId && !deviceBindingDomains(dev).includes(entityId.split('.')[0]))
      || !changeBinding({ kind: 'device', id: dev.id }, entityId, event.detail)) {
      fillEntitySelect(dev);
      toast('无法更改绑定，请检查连接和图层状态', 'warn');
      return;
    }
    toast(entityId ? `已绑定 ${entityId}` : '已解除绑定');
  });
  for (const id of ['device-type', 'device-name', 'device-room', 'dev-y']) $(id)?.addEventListener('change', applyDeviceChange);
  $("btn-delete-device")?.addEventListener("click", async () => {
    if (!canEditKind('device')) return;
    const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
    if (!dev) return;
    const ok = await showConfirm(`删除设备「${dev.name}」？`, {
      title: "删除设备",
      confirmText: "删除",
      danger: true,
    });
    if (!ok || !canEditKind('device') || state.selectedDeviceId !== dev.id) return;
    const changed = transactDeviceOrganization('删除设备', draft => removeDeviceOrganization(draft, { kind: 'device', id: dev.id }));
    closePanel();
    if (changed) toast("设备已删除", "success");
  });

  ha.onStatus((s, d) => {
    updateHaStatusUi(s, d);
    refreshDeviceViews({ save: false });
    if (s !== 'connected') {
      for (const [id, pending] of haWriteTimers) {
        clearTimeout(pending.timer);
        const dev = state.devices.find(item => item.id === id);
        if (dev && dev.entityId === pending.entityId) assignControl(dev, pending.previous);
        haWriteVersions.set(id, (haWriteVersions.get(id) || 0) + 1);
      }
      if (haWriteTimers.size) refreshDeviceViews();
      haWriteTimers.clear();
    }
    if (s === "connected") toast("Home Assistant 已连接");
    if (s === "error") toast("HA: " + (d || "连接失败"));
    if (state.selectedDeviceId) {
      const dev = state.devices.find((x) => x.id === state.selectedDeviceId);
      if (dev) { fillEntitySelect(dev); syncControlUi(dev); syncDeviceVisual(dev); }
    }
    refreshEntityPickers();
  });

  ha.onState((entityId, haState, _o, meta) => {
    refreshEntityPickers();
    if (state.showAllFloors) {
      refreshDeviceViews({ save: false });
      return;
    }
    if (meta?.full) {
      state.suppressHaWrite = true;
      const boundEntityIds = new Set(state.devices.map((dev) => dev.entityId).filter(Boolean));
      for (const boundEntityId of boundEntityIds) {
        applyHaEventToDevices(state.devices, boundEntityId, ha.getState(boundEntityId), id => ha.getState(id));
      }
      refreshMetricDevices(state.devices, id => ha.getState(id));
      for (const dev of state.devices.filter(item => item.entityId)) {
        const pending = haWriteTimers.get(dev.id);
        if (pending) clearTimeout(pending.timer);
        haWriteTimers.delete(dev.id);
        haWriteVersions.set(dev.id, (haWriteVersions.get(dev.id) || 0) + 1);
      }
      state.suppressHaWrite = false;
      refreshDeviceViews();
      if (state.selectedDeviceId && !$('control-panel').classList.contains('hidden')) openPanel(state.selectedDeviceId, { refreshOnly: true });
      return;
    }
    if (!entityId) return;
    state.suppressHaWrite = true;
    const bound = applyHaEventToDevices(state.devices, entityId, haState, id => ha.getState(id));
    state.suppressHaWrite = false;
    for (const dev of bound) {
      if (dev.entityId !== entityId) continue;
      const pending = haWriteTimers.get(dev.id);
      if (pending && pending.entityId === dev.entityId && canControl(dev)) {
        // A response to an earlier value must not discard the user's newer,
        // still-debounced input. Keep HA's latest state as its rollback base.
        pending.previous = controlSnapshot(dev);
        pending.eventVersion = getHaDeviceStateVersion(dev);
        assignControl(dev, pending.payload);
        continue;
      }
      if (pending) {
        clearTimeout(pending.timer);
        assignControl(dev, pending.previous);
      }
      haWriteTimers.delete(dev.id);
      haWriteVersions.set(dev.id, (haWriteVersions.get(dev.id) || 0) + 1);
    }
    if (bound.length) refreshDeviceViews();
    if (bound.some(dev => dev.id === state.selectedDeviceId) && !$('control-panel').classList.contains('hidden')) openPanel(state.selectedDeviceId, { refreshOnly: true });
    if (!bound.length) rebuildZoneMeshes();
  });

  function connectHa() {
    if (settings.managed) return ha.connectManaged();
    const url = $("ha-url")?.value?.trim() || settings.haUrl;
    const token = $("ha-token")?.value?.trim() || haToken;
    if (!url || !token) {
      toast("请先填写 HA 地址和长期访问令牌", "warn");
      return;
    }
    settings.haUrl = url;
    settings.autoConnect = true;
    haToken = token;
    void persistHaSettings();
    ha.connect(url, token);
  }
  function disconnectHa() {
    if (settings.managed) return ha.disconnect();
    settings.autoConnect = false;
    void persistHaSettings();
    ha.disconnect();
  }

  for (const id of ['ha-url', 'ha-token']) {
    $(id)?.addEventListener('input', () => { haSettingsDraft = true; });
  }
  restoreHaSettingsInputs();
  const settingsPanel = $('settings-panel');
  let settingsVisible = !settingsPanel.classList.contains('hidden');
  new MutationObserver(() => {
    const visible = !settingsPanel.classList.contains('hidden');
    if (visible && !settingsVisible) restoreHaSettingsInputs();
    settingsVisible = visible;
  }).observe(settingsPanel, { attributes: true, attributeFilter: ['class'] });
  $("btn-settings")?.addEventListener("click", () => {
    openExclusivePanel("settings-panel");
    restoreHaSettingsInputs();
  });
  $("settings-close")?.addEventListener("click", () => hidePanel("settings-panel"));
  $("btn-ha-connect")?.addEventListener("click", () => {
    if (ha.status === "connected" || ha.status === "connecting") disconnectHa();
    else connectHa();
  });
  $("btn-ha-save")?.addEventListener("click", () => {
    if (settings.managed) return;
    settings.haUrl = $("ha-url")?.value?.trim() || settings.haUrl;
    // An empty password field must not erase a previously saved credential.
    haToken = $("ha-token")?.value?.trim() || haToken;
    void persistHaSettings(true);
  });
}
