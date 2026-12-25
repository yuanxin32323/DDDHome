/** Presentation only: reuse the live controls, state and rendering pipeline. */
import { state } from './state.js';
import { uniqueByEntity } from './home-logic.js';
import { currentDeviceRecords, furnitureDeviceRecord, slidingDeviceRecords } from './device-runtime.js';
import { getPreviewFloorSlide, getPreviewFloorStack } from './floors.js';
import { DEVICE_LAYERS, matchesPreviewLayer } from './device-organization.js';
import { initRoomDeck } from './room-deck.js';
import { hasBoundary } from './areas.js';

const $ = id => document.getElementById(id);
const setText = (element, value) => { if (element && element.textContent !== value) element.textContent = value; };
let initialized = false;

export function initUiPresentation(hooks) {
  if (initialized) return;
  initialized = true;

  $('room-deck').setAttribute('aria-label', '按区域分组的本层设备');
  const shortcuts = document.querySelectorAll('#mode-tabs .mode-btn[data-mode]:not(.edit-only)');
  for (const button of shortcuts) {
    const name = button.querySelector('.tab-name').textContent;
    button.setAttribute('aria-label', name);
    button.title = name;
    const count = document.createElement('span');
    count.className = 'ui-mode-count'; count.setAttribute('aria-hidden', 'true');
    button.append(count);
  }

  const editTitle = document.createElement('span');
  editTitle.className = 'ui-edit-title'; editTitle.textContent = '编辑户型';
  $('editor-left-actions').prepend(editTitle);
  for (const button of document.querySelectorAll('#editor-workspaces button')) {
    if (!button.title) button.title = button.textContent.trim();
  }

  function sync() {
    const floor = state.floorsStore.find(item => item.id === state.activeFloorId);
    const slide = getPreviewFloorSlide();
    const lift = slide?.lift || getPreviewFloorStack()?.lift;
    const records = state.showAllFloors
      ? state.floorsStore.flatMap(item => uniqueByEntity([...(item.devices || []), ...(item.furniture || []).map(furnitureDeviceRecord).filter(Boolean)]))
      : state.editMode ? currentDeviceRecords() : uniqueByEntity(lift ? slidingDeviceRecords(floor, lift) : currentDeviceRecords());
    const mode = DEVICE_LAYERS.find(item => item.id === state.currentMode)?.name || '设备';
    const areas = state.showAllFloors ? [] : (lift ? floor.zones : state.zones).filter(hasBoundary);
    const boundAreas = areas.filter(zone => zone.environment).length;
    const simulated = records.some(d => d.type === 'sensor' && d.demoReading && !d.entityId);
    syncDeck(records, slide, () => {
      setText($('ui-stage-eyebrow'), state.editMode ? '我的家 · 编辑模式' : state.showAllFloors ? '我的家 · 总览' :
        '本层控制 · ' + (hooks.ha.ready ? 'HA 在线' : boundAreas || records.some(d=>d.entityId) ? 'HA 离线' : '本地模拟'));
      setText($('ui-stage-title'), state.showAllFloors ? '全楼层' : floor?.name || '我的家');
      const count = records.filter(item => matchesPreviewLayer(item.layerId, state.currentMode)).length;
      const detail = state.currentMode === 'env' && boundAreas ? boundAreas + ' 个绑定区域'
        : count + ' 个设备' + (simulated && state.currentMode === 'env' ? ' · 含模拟读数' : '');
      setText($('ui-stage-subtitle'), state.showAllFloors ? `${state.floorsStore.length} 个楼层 · ${records.length} 个设备` : `${mode} · ${detail}`);
      setText($('ui-device-count'), `${records.length} 个设备`);
      const scenesOpen = $('scene-deck-toggle').classList.contains('active');
      for (const button of shortcuts) {
        const total = records.filter(item => matchesPreviewLayer(item.layerId, button.dataset.mode)).length;
        setText(button.querySelector('.ui-mode-count'), String(total));
        button.title = `${button.getAttribute('aria-label')} · ${total} 个设备`;
        if (!state.editMode) button.classList.toggle('active', !scenesOpen && button.dataset.mode === state.currentMode);
        button.setAttribute('aria-pressed', String(button.classList.contains('active')));
      }
    }, areas);
  }
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; sync(); });
  };
  for (const event of ['workspacelayoutchange', 'floor-metadata-change', 'floor-scene-ready', 'deviceviewschange', 'device-layer-change', 'scene-tag-status']) {
    document.addEventListener(event, schedule);
  }
  const syncDeck = initRoomDeck(hooks, schedule);
  hooks.subscribeHa(schedule);
  hooks.ha.onStatus(schedule);
  sync();
}
