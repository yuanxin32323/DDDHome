import { state } from './state.js';
import { $, openExclusivePanel, hidePanel } from './utils.js';
import { DEVICE_LAYERS, changeDeviceOrganizationLayer, disbandDeviceCollection } from './device-organization.js';
import { transactDeviceOrganization } from './device-organization-history.js';
import { parseFiniteInput } from './edit-history.js';
import { updateAllLabels, closeZonePanel } from './overlays.js';
import { syncEditorField, commitEditorField, showFieldError } from './editor-drafts.js';
import { canEditKind } from './canvas-layers.js';
import { initCollectionPosition } from './collection-position.js';
import { memberRow, openCollectionMemberEditor } from './device-collection-create.js';
import { locateCollectionMember } from './collection-canvas.js';

let selectedId = null;
const hooks = {};

function clearSelection(keepExpanded = false) {
  if (state.editMode && !keepExpanded) state.expandedCollectionId = null;
  if (state.selectionSource === 'collection') state.selectionSource = null;
  selectedId = null;
  state.selectedCollectionId = null;
}

export function closeCollectionPanel({ keepExpanded = false } = {}) {
  clearSelection(keepExpanded);
  hidePanel('collection-panel');
  updateAllLabels();
}

function syncCollectionFields(group, reset = false) {
  const owner = `${state.activeFloorId}:${group.id}`;
  const members = state.devices.filter(item => item.collectionId === group.id);
  $('collection-count').textContent = `${members.length} 个设备`;
  // Use the actual members, not just the labels visible in this view.
  const list = $('collection-members');
  for (const [index, device] of members.entries()) {
    let row = list.children[index];
    if (row?.dataset.id !== device.id) {
      row = document.createElement('div');
      row.className = 'collection-member';
      row.dataset.id = device.id;
      row.innerHTML = '<button type="button" data-locate></button><button type="button" data-remove>−</button>';
      if (list.children[index]) list.children[index].replaceWith(row);
      else list.append(row);
    }
    const locate = row.firstElementChild;
    memberRow(locate, device);
    locate.title = `定位 ${device.name}`;
    row.lastElementChild.setAttribute('aria-label', `移出 ${device.name}`);
    row.lastElementChild.title = '移出合集，保留设备';
  }
  while (list.children.length > members.length) list.lastElementChild.remove();
  $('collection-use-anchor-height').checked = !!group.useAnchorHeight;
  $('collection-y').disabled = !group.useAnchorHeight || !canEditKind('device');
  for (const field of ['name', 'layer', 'y']) {
    const input = $(`collection-${field}`);
    syncEditorField(input, group[field === 'layer' ? 'layerId' : field], owner, reset || (field === 'y' && input.disabled));
  }
}

export function openCollectionPanel(id, { expanded = state.expandedCollectionId === id } = {}) {
  if (!canEditKind('collection')) return false;
  const group = state.deviceCollections?.find(item => item.id === id);
  if (!group) return false;
  initCollectionPanel();
  if (state.currentTool !== 'select') hooks.setTool?.('select');
  if (state.selected || state.selectedDeviceId || state.selectedZoneId) hooks.deselect?.(false);
  closeZonePanel();
  selectedId = id;
  state.selectedCollectionId = id;
  // An inspector refresh is not a toggle. Commit the requested expansion only
  // after releasing the previous object, whose deselection clears its labels.
  state.expandedCollectionId = expanded ? id : null;
  state.selectedDeviceId = null;
  for (const input of document.querySelectorAll('#collection-body input, #collection-body select, #collection-body button')) input.disabled = !canEditKind('device');
  syncCollectionFields(group, true);
  openExclusivePanel('collection-panel');
  updateAllLabels();
  return true;
}

export function initCollectionPanel(options = {}) {
  Object.assign(hooks, options);
  if ($('collection-panel')) return;
  const panel = document.createElement('aside');
  panel.id = 'collection-panel';
  panel.className = 'panel hidden';
  panel.setAttribute('aria-labelledby', 'collection-title');
  panel.innerHTML = `<div class="panel-header"><div><div class="panel-title" id="collection-title">设备合集</div><div class="panel-room" id="collection-count"></div></div><button type="button" class="panel-sheet-toggle" aria-label="收起面板" aria-expanded="true" aria-controls="collection-body"><span aria-hidden="true"></span></button><button type="button" class="icon-btn" id="collection-close" aria-label="关闭">&times;</button></div>
    <div class="panel-body thin-scroll" id="collection-body">
      <div class="field"><label for="collection-name">名称</label><input id="collection-name" type="text"></div>
      <section id="collection-roster" aria-label="合集成员">
        <div class="collection-roster-heading"><strong>合集成员</strong><button type="button" id="collection-add">＋ 添加设备</button></div>
        <div id="collection-members" class="thin-scroll"></div>
        <button type="button" id="collection-edit-members"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 12l3 3 5-6"/></svg>在画布中编辑成员</button>
      </section>
      <div class="field"><label for="collection-layer">预览分类</label><select id="collection-layer" aria-describedby="collection-layer-hint"></select>
        <p class="field-hint" id="collection-layer-hint">更改分类会同步调整合集内的所有设备。</p></div>
      <details class="property-advanced"><summary>标签位置与高度</summary>
        <div id="collection-position"></div>
        <label class="device-label-setting"><input id="collection-use-anchor-height" type="checkbox" aria-describedby="collection-height-hint">自定义高度</label>
        <p class="field-hint" id="collection-height-hint">3D 视图中，合集标签默认跟随本层层高。</p>
        <div class="field"><label for="collection-y">离地高度（米）</label><input id="collection-y" type="number" step="0.1"></div>
      </details>
      <button type="button" class="btn-danger-text" id="collection-disband">解散合集</button>
    </div>`;
  document.body.append(panel);
  initCollectionPosition();
  $('collection-add').addEventListener('click', () => openCollectionMemberEditor({ id: selectedId, focusSearch: true }));
  $('collection-edit-members').addEventListener('click', () => openCollectionMemberEditor({ id: selectedId }));
  $('collection-members').addEventListener('click', event => {
    const member = event.target.closest('.collection-member');
    if (!member || !canEditKind('device')) return;
    if (event.target.closest('[data-remove]')) openCollectionMemberEditor({ id: selectedId, removeId: member.dataset.id });
    else if (event.target.closest('[data-locate]')) locateCollectionMember(member.dataset.id);
  });
  for (const layer of DEVICE_LAYERS) $('collection-layer').add(new Option(layer.name, layer.id));
  $('collection-close').addEventListener('click', closeCollectionPanel);
  $('collection-name').addEventListener('change', () => {
    if (!canEditKind('device')) return;
    const group = state.deviceCollections?.find(item => item.id === selectedId);
    if (!group) return closeCollectionPanel();
    const input = $('collection-name');
    const name = input.value.trim();
    if (!name) { showFieldError(input, '请输入合集名称'); return; }
    transactDeviceOrganization('重命名合集', () => { group.name = name; });
    input.value = name;
    commitEditorField(input);
  });
  $('collection-use-anchor-height').addEventListener('change', event => {
    if (!canEditKind('device')) return;
    const group = state.deviceCollections?.find(item => item.id === selectedId);
    if (!group) return closeCollectionPanel();
    transactDeviceOrganization('修改合集标签高度模式', () => {
      if (event.target.checked) group.useAnchorHeight = true;
      else delete group.useAnchorHeight;
    });
  });
  $('collection-y').addEventListener('change', () => {
    if (!canEditKind('device')) return;
    const group = state.deviceCollections?.find(item => item.id === selectedId);
    if (!group) return closeCollectionPanel();
    if (!group.useAnchorHeight) return;
    const input = $('collection-y');
    const value = parseFiniteInput(input.value);
    if (value === null) { showFieldError(input, '请输入有效数字'); return; }
    transactDeviceOrganization('修改合集标签高度', () => { group.y = value; });
    commitEditorField(input);
  });
  $('collection-layer').addEventListener('change', () => {
    if (!canEditKind('device') || !selectedId) return;
    const id = selectedId;
    const layerId = $('collection-layer').value;
    if (transactDeviceOrganization('修改合集预览分类', draft => changeDeviceOrganizationLayer(draft, { kind: 'collection', id }, layerId))) {
      openCollectionPanel(id);
    }
  });
  $('collection-disband').addEventListener('click', () => {
    if (!canEditKind('device') || !selectedId) return;
    transactDeviceOrganization('解散合集', draft => disbandDeviceCollection(draft, selectedId));
    closeCollectionPanel();
  });
  const toggle = panel.querySelector('.panel-sheet-toggle');
  toggle.addEventListener('click', () => {
    const expanded = !panel.classList.toggle('sheet-collapsed');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', expanded ? '收起面板' : '展开面板');
  });
  new MutationObserver(() => {
    if (!panel.classList.contains('hidden')) return;
    if (selectedId !== null || state.selectedCollectionId !== null) {
      clearSelection();
      updateAllLabels();
    }
    if (panel.classList.contains('sheet-collapsed')) panel.classList.remove('sheet-collapsed');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', '收起面板');
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('deviceviewschange', () => {
    if (panel.classList.contains('hidden')) return;
    const group = state.deviceCollections?.find(item => item.id === selectedId);
    if (!state.editMode || !group) return closeCollectionPanel();
    syncCollectionFields(group);
  });
  document.addEventListener('deviceorganizationrestore', () => {
    if (panel.classList.contains('hidden') || !selectedId) return;
    const group = state.deviceCollections?.find(item => item.id === selectedId);
    if (!group) return closeCollectionPanel();
    openCollectionPanel(group.id);
  });
}
