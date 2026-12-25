import { state, nextId } from './state.js';
import { $, showConfirm, toast } from './utils.js';
import { DEVICE_LAYERS } from './device-organization.js';
import { transactDeviceOrganization } from './device-organization-history.js';
import { planCollectionMembers, applyCollectionMembers } from './collection-members.js';
import { canEditKind } from './canvas-layers.js';
import { isFloorSceneReady } from './floors.js';
import { deviceAreaName } from './areas.js';
import { DEVICE_TYPE_NAMES, labelSettings } from './device-presentation.js';
import { deviceGlyph } from './device-glyphs.js';
import { visibleEditingRect } from './placement-space.js';
import { requestRender } from './scene.js';
import { revealEditorInspector } from './editor-workbench.js';
import { startCollectionCanvas, stopCollectionCanvas, refreshCollectionCanvas,
  setCollectionBoxMode } from './collection-canvas.js';

let hooks, active;
const roomName = device => deviceAreaName(device, state.zones) || '未分区';
const groupFor = id => state.deviceCollections.find(group => group.id === id);
const deviceFor = id => state.devices.find(device => device.id === id);

export function initCollectionMemberEditor(options) {
  hooks = options;
}

// Shift-click starts a new collection with the current device and the hit
// device. Once inside the picker, further taps no longer require a modifier.
export function startCollectionSelection(id) {
  const first = deviceFor(state.selectedDeviceId), next = deviceFor(id);
  if (!next || !canEditKind('device')) return;
  if (first && first.layerId !== next.layerId) return toast('请选择同一预览分类的设备', 'warn');
  openCollectionMemberEditor({ initialIds: first ? [first.id, id] : [id] });
}

export function memberRow(host, device, source) {
  const label = labelSettings(device.label);
  const hidden = !label.visible || !(label.showName || label.showState);
  const meta = [roomName(device), DEVICE_TYPE_NAMES[device.type] || '设备', source,
    hidden && '标签已隐藏', device.haUnavailable && '离线'].filter(Boolean).join(' · ');
  if (!host.firstElementChild) {
    host.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>
      <span class="member-text"><b></b><small></small></span>`;
  }
  const text = host.lastElementChild;
  const path = host.querySelector('path'), glyph = deviceGlyph(device);
  if (path.getAttribute('d') !== glyph) path.setAttribute('d', glyph);
  if (text.firstElementChild.textContent !== device.name) text.firstElementChild.textContent = device.name;
  if (text.lastElementChild.textContent !== meta) text.lastElementChild.textContent = meta;
  text.title = device.name + ' · ' + meta;
  return meta;
}

function buildEditor() {
  const editor = document.createElement('section');
  editor.id = 'collection-member-editor';
  editor.setAttribute('role', 'dialog');
  editor.setAttribute('aria-labelledby', 'collection-member-title');
  editor.innerHTML = `<header><h2 id="collection-member-title"></h2>
      <button type="button" data-close aria-label="取消编辑">×</button></header>
    <div class="member-filters">
      <label id="collection-target-field">加入合集<select id="collection-target"></select></label>
      <label id="collection-name-field">名称<input type="text" id="collection-member-name" placeholder="例如客厅照明" maxlength="80"></label>
      <div class="member-filter-pair">
        <label>预览分类<select id="collection-member-layer"></select></label>
        <label>房间<select id="collection-member-room"></select></label>
      </div>
      <input id="collection-member-search" aria-label="搜索设备" type="search" placeholder="搜索设备、房间或原合集">
    </div>
    <div class="member-batch">
      <button type="button" id="collection-only-selected" aria-pressed="false">已选</button>
      <button type="button" id="collection-select-all">全选结果</button>
      <button type="button" id="collection-clear">清空</button>
    </div>
    <div class="member-choices thin-scroll"></div>
    <footer>
      <p role="status" id="collection-impact"></p>
      <div><button type="button" id="collection-member-cancel">取消</button>
      <button type="button" id="collection-member-apply" data-create disabled>创建合集</button></div>
    </footer>`;
  $('panel-dock').append(editor);
  const bar = document.createElement('div');
  bar.id = 'collection-pick-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '画布选取设备');
  bar.innerHTML = `<span><b></b><small></small></span>
    <button type="button" aria-pressed="false" id="collection-box">框选</button>
    <button type="button" data-cancel>取消</button><button type="button" data-apply>完成</button>`;
  document.body.append(bar);
  return { editor, bar };
}

function transferMessage(transfers) {
  return transfers.map(({ name, moved, remaining, dissolves }) => {
    const names = moved.slice(0, 3).map(id => deviceFor(id).name).join('、');
    const moving = names + (moved.length > 3 ? `等 ${moved.length} 台设备` : '');
    const rest = remaining.length ? `「${deviceFor(remaining[0]).name}」将保留为独立设备。` : '';
    return `从「${name}」移入${moving}。` + (dissolves ? `「${name}」将解散。${rest}` : `原合集保留 ${remaining.length} 台。`);
  }).join('\n');
}

// The inspector and canvas share one draft. Neither changes the saved membership
// until the final, revalidated transaction, even when the last member is unchecked.
export function openCollectionMemberEditor({ id = null, seedId, removeId, focusSearch = false, initialIds } = {}) {
  if (active || !isFloorSceneReady() || !canEditKind('device')) return;
  const seed = deviceFor(seedId);
  if ((id && !groupFor(id)) || (seedId && !seed)) return;
  if (state.currentTool !== 'select') hooks.setTool('select');
  document.dispatchEvent(new Event('editor-library-close'));
  if (!id || seed) hooks.deselect();
  revealEditorInspector();
  const floorId = state.activeFloorId;
  const controller = new AbortController(), { signal } = controller;
  active = controller;
  const previous = document.activeElement;
  const { editor, bar } = buildEditor();
  document.body.classList.add('collection-picking');
  const title = $('collection-member-title'), name = $('collection-member-name');
  const target = $('collection-target'), layer = $('collection-member-layer'), room = $('collection-member-room');
  const search = $('collection-member-search'), list = editor.querySelector('.member-choices');
  const only = $('collection-only-selected'), all = $('collection-select-all'), clear = $('collection-clear');
  const submit = $('collection-member-apply'), impact = $('collection-impact');
  const finish = bar.querySelector('[data-apply]'), box = $('collection-box');
  const groups = state.deviceCollections.filter(group => seed && group.layerId === seed.layerId);
  target.add(new Option('＋ 新建合集', ''));
  for (const group of groups) target.add(new Option(group.name, group.id));
  $('collection-target-field').hidden = !groups.length;
  layer.add(new Option('自动识别', ''));
  for (const item of DEVICE_LAYERS) layer.add(new Option(item.name, item.id));
  room.add(new Option('全部房间', ''));
  for (const item of new Set(state.devices.map(roomName))) room.add(new Option(item, item));

  let selected, visible, onlySelected = false, manualLayer = '', lockedLayer;
  const drafts = new Map();
  const rows = state.devices.map(device => {
    const row = document.createElement('label');
    row.className = 'device-label-setting';
    row.dataset.id = device.id;
    row.innerHTML = '<span class="member-info"></span><input type="checkbox">';
    const group = groupFor(device.collectionId);
    const meta = memberRow(row.firstElementChild, device, group ? '属于「' + group.name + '」' : '未入组');
    const check = row.lastElementChild;
    check.addEventListener('change', () => {
      const next = new Set(selected);
      if (check.checked) next.add(device.id);
      else next.delete(device.id);
      pick(next);
    });
    list.append(row);
    return { row, check, device, room: roomName(device),
      text: [device.name, device.entityId, meta].join(' ').toLocaleLowerCase() };
  });
  const empty = document.createElement('p');
  list.append(empty);
  const options = () => ({ id, floorId, name: name.value, layerId: layer.value, selected });
  function status() {
    const plan = planCollectionMembers(state, options());
    submit.disabled = finish.disabled = !plan.changed || !!plan.error;
    const hint = selected.size ? '点选画布或勾选列表，调整合集成员' : layer.value ? '请至少选择 2 台设备' : '请选择至少 2 台设备，首台决定预览分类';
    const summary = plan.transfers.length ? transferMessage(plan.transfers)
      : id && plan.changed ? `加入 ${plan.added.length} 台 · 移出 ${plan.removed.length} 台` : hint;
    impact.textContent = selected.size === 0 ? hint : plan.error || summary;
    impact.classList.toggle('warning', plan.transfers.length > 0 || (!!plan.error && selected.size > 0));
    bar.querySelector('b').textContent = name.value.trim() || '新建合集';
    bar.querySelector('small').textContent = `已选 ${selected.size} 台`;
  }

  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    visible = [];
    for (const item of rows) {
      const { row, check, device } = item;
      check.checked = selected.has(device.id);
      row.hidden = onlySelected ? !check.checked : !!((layer.value && device.layerId !== layer.value)
        || (room.value && item.room !== room.value) || !item.text.includes(query));
      if (!row.hidden) visible.push(item);
    }
    const mixed = new Set(visible.map(item => item.device.layerId)).size > 1;
    all.disabled = mixed || !visible.some(item => !item.check.checked);
    all.title = mixed ? '先选一个预览分类或设备' : '选择当前筛选结果';
    clear.disabled = selected.size === 0;
    only.textContent = `已选 ${selected.size}`;
    only.setAttribute('aria-pressed', String(onlySelected));
    only.title = onlySelected ? '返回全部设备' : '只看已选设备';
    empty.hidden = visible.length > 0;
    empty.textContent = onlySelected ? '暂无已选设备，点击「已选」返回列表。' : '没有符合条件的设备';
  }
  function pick(next) {
    selected = next;
    layer.value = lockedLayer || manualLayer || deviceFor(selected.values().next().value)?.layerId || '';
    layer.disabled = !!lockedLayer || !!selected.size;
    layer.title = lockedLayer ? '同一合集的预览分类需一致' : selected.size ? '清空选择后可切换分类' : '';
    if (!selected.size) onlySelected = false;
    filter();
    status();
    refreshCollectionCanvas(options());
  }

  function setTarget(groupId) {
    if (selected) drafts.set(id, { name: name.value, selected });
    id = groupId || null;
    const group = groupFor(id), previousDraft = drafts.get(id);
    lockedLayer = group?.layerId || seed?.layerId;
    title.textContent = group ? '编辑合集成员' : '新建设备合集';
    name.value = previousDraft?.name ?? group?.name ?? '';
    submit.textContent = group ? '应用修改' : '创建合集';
    target.value = groupId || '';
    if (previousDraft) return pick(previousDraft.selected);
    const ids = new Set(group ? state.devices.filter(d => d.collectionId === id).map(d => d.id) : initialIds);
    if (seed) ids.add(seed.id);
    if (removeId) ids.delete(removeId);
    pick(ids);
  }
  target.addEventListener('change', () => setTarget(target.value));
  name.addEventListener('input', status);
  layer.addEventListener('change', () => { manualLayer = layer.value; pick(selected); });
  room.addEventListener('change', () => { onlySelected = false; filter(); });
  search.addEventListener('input', () => { onlySelected = false; filter(); });
  only.addEventListener('click', () => { onlySelected = !onlySelected; filter(); });
  clear.addEventListener('click', () => pick(new Set()));
  all.addEventListener('click', () => pick(new Set([...selected, ...visible.map(item => item.device.id)])));

  function positionBar() {
    const rect = visibleEditingRect();
    if (!rect) return;
    bar.style.left = (rect.left + rect.right) / 2 + 'px';
    bar.style.top = rect.bottom - 14 + 'px';
    bar.style.maxWidth = Math.max(240, rect.right - rect.left - 16) + 'px';
    requestRender();
  }
  box.addEventListener('click', () => {
    setCollectionBoxMode(box.getAttribute('aria-pressed') !== 'true');
  });
  function close() {
    if (signal.aborted) return;
    controller.abort();
    active = null;
    stopCollectionCanvas();
    document.body.classList.remove('collection-picking');
    editor.remove();
    bar.remove();
    requestRender();
  }
  function cancel() {
    close();
    if (seed && deviceFor(seed.id)) hooks.openPanel(seed.id);
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }
  async function commit() {
    if (submit.disabled || signal.aborted) return;
    const draft = options(), plan = planCollectionMembers(state, draft);
    if (!plan.changed || plan.error) return status();
    if (plan.transfers.length && !await showConfirm(transferMessage(plan.transfers), {
      title: '确认调整设备归属', confirmText: '确认移入', cancelText: '返回编辑',
    })) return;
    if (signal.aborted || !isFloorSceneReady() || !canEditKind('device') || floorId !== state.activeFloorId) return;
    const current = planCollectionMembers(state, draft);
    if (current.error || JSON.stringify(current.transfers) !== JSON.stringify(plan.transfers)) return status();
    if (!id) draft.newId = nextId('collection');
    const changed = transactDeviceOrganization(id ? '编辑合集成员' : '新建设备合集',
      data => applyCollectionMembers(data, draft));
    if (!changed) return toast('合集已变化，请重新确认成员', 'warn');
    close();
    hooks.openCollectionPanel(id || draft.newId);
    toast(id ? '已更新合集成员' : '已创建合集', 'success');
  }
  for (const button of [editor.querySelector('[data-close]'), $('collection-member-cancel'), bar.querySelector('[data-cancel]')]) {
    button.addEventListener('click', cancel);
  }
  for (const button of [submit, finish]) button.addEventListener('click', commit);
  window.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      commit();
      return;
    }
    if (event.key === 'Escape') {
      if (document.querySelector('#editor-topbar details[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    }
  }, { signal, capture: true });
  for (const event of ['editor-tool-change', 'editor-workspace-change', 'device-edit-mode-change',
    'floor-edit-boundary', 'deviceorganizationrestore']) {
    document.addEventListener(event, close, { signal });
  }
  document.addEventListener('canvas-layers-change', event => {
    if (!canEditKind('device')) close();
    else if (event.detail.layer === 'models') startCollectionCanvas({ ...options(), onChange: pick });
  }, { signal });
  document.addEventListener('panel-shown', event => {
    if (['modal', 'library'].includes($(event.detail.id)?.dataset.panelScope)) close();
  }, { signal });
  document.addEventListener('workspacelayoutchange', positionBar, { signal });
  setTarget(id || seed?.collectionId);
  positionBar();
  startCollectionCanvas({ ...options(), onChange: pick });
  (focusSearch ? search : editor.querySelector('[data-close]')).focus({ preventScroll: true });
}
