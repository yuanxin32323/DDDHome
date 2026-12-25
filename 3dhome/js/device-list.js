import { state } from './state.js';
import { $, openExclusivePanel, hidePanel } from './utils.js';
import { camera, orbit, requestRender, entities } from './scene.js';
import { interruptViewTransition } from './view.js';
import { isFloorSceneReady } from './floors.js';
import { currentDeviceRecords } from './device-runtime.js';
import { openCollectionPanel } from './collection-panel.js';
import { selectEntity } from './editor.js';
import { openCollectionMemberEditor } from './device-collection-create.js';
import { canEditKind } from './canvas-layers.js';
import { DEVICE_LAYERS } from './device-organization.js';
import { deviceGlyph } from './device-glyphs.js';
import { DEVICE_TYPE_NAMES } from './device-presentation.js';

let hooks = {};
let subset = null;
let listFloor = null;
let savedScroll = 0;
let listScope = 'all';
const scopeTitles = { all: '查找设备', collections: '设备合集', scenes: '本层场景控制点' };
const rows = new Map();
const names = { ...DEVICE_TYPE_NAMES, collection: '合集' };

function visibleDevices() {
  if (listScope === 'collections') {
    return state.deviceCollections.map(group => ({ ...group, kind: 'collection', type: 'collection', sourceId: group.id }));
  }
  const devices = currentDeviceRecords();
  return listScope === 'scenes' ? devices.filter(dev => dev.kind === 'device' && dev.type === 'scene') : devices;
}

function locateDevice(dev) {
  interruptViewTransition();
  const dx = dev.x - orbit.target.x;
  const dz = dev.z - orbit.target.z;
  camera.position.x += dx;
  camera.position.z += dz;
  orbit.target.x = dev.x;
  orbit.target.z = dev.z;
  orbit.update();
  requestRender();
}

// Both lists select the same live object. Navigation and focus belong to the caller.
export function selectListRecord(current) {
  if (!state.editMode || !isFloorSceneReady() || !current || !canEditKind(current.kind)) return false;
  if (state.currentTool !== 'select') hooks.setTool?.('select');
  hooks.deselect?.(false);
  if (current.kind === 'furniture') selectEntity(entities.get(current.sourceId));
  else if (current.kind === 'collection') openCollectionPanel(current.id);
  else hooks.openPanel?.(current.sourceId || current.id);
  state.selectionSource = 'list';
  $('device-list-back').hidden = true;
  return true;
}

function selectFromList(id) {
  if (!state.editMode || !isFloorSceneReady()) return;
  const current = visibleDevices().find(item => item.id === id);
  savedScroll = $('device-list-items').scrollTop;
  if (!selectListRecord(current)) return;
  hidePanel('device-list-panel');
  locateDevice(current);
  // One return path for device, collection and smart-furniture properties.
  const panelId = { device: 'control-panel', collection: 'collection-panel', furniture: 'edit-panel' }[current.kind];
  const back = $('device-list-back');
  $(panelId).querySelector('.panel-header').prepend(back);
  back.dataset.id = id;
  back.hidden = false;
}

export function refreshDeviceList() {
  const panel = $('device-list-panel');
  if (!state.editMode || !panel || panel.classList.contains('hidden')) return;
  const collectionsOnly = listScope === 'collections';
  const scenesOnly = listScope === 'scenes';
  panel.dataset.listScope = listScope;
  $('device-list-new-collection').disabled = !canEditKind('device');
  const prompt = collectionsOnly ? '搜索合集' : scenesOnly ? '搜索场景控制点' : '搜索名称、房间或实体 ID';
  $('device-list-search').placeholder = prompt;
  $('device-list-search').setAttribute('aria-label', prompt);
  if (listFloor !== state.activeFloorId) {
    listFloor = state.activeFloorId;
    subset = null;
    savedScroll = 0;
    $('device-list-search').value = '';
    $('device-list-title').textContent = scopeTitles[listScope];
  }
  $('device-list-scopes').hidden = !collectionsOnly;
  $('device-list-scope-collections').hidden = listScope !== 'all' || subset !== null;
  if (!isFloorSceneReady()) {
    for (const row of rows.values()) row.disabled = true;
    $('device-list-new-collection').disabled = true; $('device-list-count').textContent = '楼层切换中…'; return;
  }
  const query = $('device-list-search').value.trim().toLocaleLowerCase();
  const devices = visibleDevices().filter(dev =>
    (!subset || subset.has(dev.id)) &&
    `${dev.name} ${dev.room || ''} ${dev.entityId || ''} ${names[dev.type] || ''}`.toLocaleLowerCase().includes(query));
  const keep = new Set(devices.map(dev => dev.id));
  for (const [id, row] of rows) if (!keep.has(id)) { row.remove(); rows.delete(id); }
  const list = $('device-list-items');
  for (const [index, dev] of devices.entries()) {
    let row = rows.get(dev.id);
    if (!row) {
      row = document.createElement('button');
      row.type = 'button';
      row.className = 'existing-device-row';
      row.dataset.id = dev.id;
      row.innerHTML = '<svg display="none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path/></svg><span class="existing-device-name"></span><span class="existing-device-meta"></span>';
      row.addEventListener('click', () => selectFromList(row.dataset.id));
      rows.set(dev.id, row);
    }
    row.querySelector('path').setAttribute('d', dev.kind === 'collection'
      ? 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5'
      : deviceGlyph(dev));
    row.querySelector('.existing-device-name').textContent = dev.name || names[dev.type] || '设备';
    row.disabled = !canEditKind(dev.kind);
    row.title = row.disabled ? '此对象已冻结或所在图层不可编辑' : '';
    row.querySelector('.existing-device-meta').textContent = dev.kind === 'collection'
      ? `${state.devices.filter(device => device.collectionId === dev.id).length} 个设备 · ${DEVICE_LAYERS.find(layer => layer.id === dev.layerId)?.name || '合集'}`
      : `${dev.room || '未分区'} · ${names[dev.type] || '设备'} · ${dev.entityId ? (dev.haUnavailable ? '离线' : '已绑定') : '本地'}`;
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
  }
  $('device-list-count').textContent = `${devices.length} 个${collectionsOnly ? '合集' : scenesOnly ? '场景控制点' : '设备'}`;
  $('device-list-empty').textContent = collectionsOnly ? (query ? '没有匹配的合集' : '本层还没有设备合集，点击“新建合集”创建。')
    : scenesOnly ? '没有匹配的场景控制点' : '没有匹配的设备';
  $('device-list-empty').hidden = devices.length !== 0;
}

export function openDeviceList({ ids = null, title = null, preserve = false, scope = 'all' } = {}) {
  if (!state.editMode || state.showAllFloors) return;
  if (!preserve) listScope = Object.hasOwn(scopeTitles, scope) ? scope : 'all';
  if (!preserve || listFloor !== state.activeFloorId) {
    subset = ids ? new Set(ids) : null;
    $('device-list-title').textContent = title || scopeTitles[listScope];
    $('device-list-search').value = '';
    savedScroll = 0;
  }
  listFloor = state.activeFloorId;
  openExclusivePanel('device-list-panel');
  refreshDeviceList();
  const list = $('device-list-items');
  list.scrollTop = 0;
  $('device-list-back').hidden = true;
  // The library can still be hidden until the workbench's next layout pass.
  if (preserve) requestAnimationFrame(() => {
    if ($('device-list-panel').classList.contains('hidden')) return;
    list.scrollTop = savedScroll;
    const row = rows.get($('device-list-back').dataset.id);
    (row && !row.disabled ? row : $('device-list-search')).focus({ preventScroll: true });
  });
}

export function initDeviceList(options = {}) {
  hooks = options;
  const panel = document.createElement('section');
  panel.id = 'device-list-panel';
  panel.className = 'panel edit-only hidden';
  panel.setAttribute('aria-labelledby', 'device-list-title');
  panel.innerHTML = '<div class="panel-header"><div><div id="device-list-title" class="panel-title">已有设备</div><div id="device-list-count" class="panel-room"></div></div><button class="icon-btn" id="device-list-close" type="button" title="关闭设备列表" aria-label="关闭设备列表">×</button></div><div class="existing-device-search"><input id="device-list-search" type="search" placeholder="搜索设备" aria-label="搜索已有设备"></div><div id="device-list-items" class="panel-body"></div><p id="device-list-empty" class="muted">没有匹配的设备</p>';
  document.body.appendChild(panel);
  const controls = document.createElement('div');
  controls.id = 'device-list-scopes';
  controls.innerHTML = `<button id="device-list-new-collection" type="button" class="btn"><span aria-hidden="true">＋</span>新建合集</button>
    <button id="device-list-scope-all" type="button" class="btn">查找设备</button>`;
  panel.querySelector('.existing-device-search').append(controls);
  const returnToCollections = document.createElement('button');
  returnToCollections.type = 'button';
  returnToCollections.id = 'device-list-scope-collections';
  returnToCollections.textContent = '←';
  returnToCollections.title = '返回设备合集';
  returnToCollections.setAttribute('aria-label', returnToCollections.title);
  panel.querySelector('.panel-header').prepend(returnToCollections);
  // The touch release replaces the button under the pointer. Suppress its
  // compatibility mousedown so the newly focused field keeps keyboard focus.
  for (const button of [$('device-list-scope-all'), returnToCollections]) {
    button.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') e.preventDefault();
    });
  }
  $('device-list-scope-all').addEventListener('click', () => {
    openDeviceList({ scope: 'all' });
    $('device-list-search').focus({ preventScroll: true });
  });
  returnToCollections.addEventListener('click', () => {
    openDeviceList({ scope: 'collections' });
    $('device-list-scope-all').focus({ preventScroll: true });
  });
  $('device-list-new-collection').addEventListener('click', () => openCollectionMemberEditor());
  $('device-list-search').addEventListener('input', refreshDeviceList);
  $('device-list-close').addEventListener('click', () => hidePanel(panel.id));
  const back = document.createElement('button');
  back.type = 'button';
  back.id = 'device-list-back';
  back.className = 'btn edit-only';
  back.textContent = '←';
  back.title = '返回列表';
  back.setAttribute('aria-label', back.title);
  back.hidden = true;
  $('control-panel').querySelector('.panel-header').prepend(back);
  back.addEventListener('click', () => {
    if (!state.editMode || back.hidden) return;
    openDeviceList({ preserve: true });
  });
  const resetBack = () => { back.hidden = true; };
  $('panel-close').addEventListener('click', resetBack);
  $('device-list-close').addEventListener('click', resetBack);
  document.addEventListener('device-edit-mode-change', resetBack);
  document.addEventListener('floor-edit-boundary', resetBack);
  document.addEventListener('editor-workspace-change', resetBack);
  document.addEventListener('editor-selection-change', ({ detail }) => {
    if (back.dataset.id !== (detail?.device || detail)?.id) resetBack();
  });
  document.addEventListener('deviceviewschange', refreshDeviceList);
  document.addEventListener('canvas-layers-change', refreshDeviceList);
  document.addEventListener('floor-scene-ready', refreshDeviceList);
  document.addEventListener('device-layer-change', () => {
    subset = null;
    requestAnimationFrame(refreshDeviceList);
  });
  new MutationObserver(refreshDeviceList).observe($('floor-switcher'), { childList: true });
}
