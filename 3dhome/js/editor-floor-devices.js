import { state } from './state.js';
import { onHistoryChange } from './undo.js';
import { getActiveFloorMeta, isFloorSceneReady } from './floors.js';
import { currentDeviceRecords } from './device-runtime.js';
import { deviceGlyph } from './device-glyphs.js';
import { DEVICE_TYPE_NAMES, deviceModel } from './device-presentation.js';
import { canEditKind, isCanvasItemVisible, isKindVisible } from './canvas-layers.js';
import { getEditorSelection } from './editor-selection.js';
import { locateEditorDevice } from './editor-device-locate.js';

function createRow(record) {
  const row = document.createElement('li');
  row.className = 'floor-device-row';
  row.dataset.id = record.id;
  row.dataset.kind = record.kind;
  row.innerHTML = `<button type="button" data-properties>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>
      <span><strong></strong><small></small></span>
    </button>
    <button type="button" data-locate>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/>
        <path d="M12 1v4m0 14v4M1 12h4m14 0h4"/></svg>定位
    </button>`;
  return row;
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function updateRow(row, record, name, room, type, selected) {
  const visible = isCanvasItemVisible(record);
  const editable = visible && canEditKind(record.kind);
  const status = !isKindVisible(record.kind) ? '已隐藏' : !visible ? '已筛除' : !editable ? '已冻结' :
    record.entityId ? (record.haUnavailable ? '离线' : '已绑定') : '未绑定';
  const properties = row.firstElementChild, locate = row.lastElementChild;
  const meta = [room, type, status].join(' · ');
  setText(properties.querySelector('strong'), name);
  setText(properties.querySelector('small'), meta);
  properties.querySelector('path').setAttribute('d', deviceGlyph(record));
  properties.title = [name, meta, record.entityId].filter(Boolean).join(' · ');
  properties.setAttribute('aria-label', name + '，' + meta + '，查看属性');
  properties.disabled = !editable;
  locate.disabled = !visible;
  locate.setAttribute('aria-label', '定位 ' + name);
  locate.title = visible ? '在画布中定位 ' + name : '请在图层中显示该设备';
  row.classList.toggle('selected', record.kind === 'device'
    ? selected?.kind === 'device' && selected.id === record.sourceId
    : selected?.value === record.object);
}

export function createFloorDevices({ select, showProperties, closeLibrary }) {
  const panel = document.createElement('section');
  panel.id = 'editor-floor-devices';
  panel.hidden = true;
  panel.setAttribute('aria-labelledby', 'editor-floor-devices-toggle');
  panel.innerHTML = `<div class="panel-header">
      <h3></h3><span id="editor-floor-device-count" role="status"></span>
    </div>
    <label class="floor-device-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
      <input type="search" id="editor-floor-device-search" autocomplete="off" aria-label="搜索本层设备" placeholder="搜索名称、区域、类型或实体 ID">
    </label>
    <ul id="editor-floor-device-items" class="thin-scroll"></ul>
    <p id="editor-floor-device-empty" hidden></p>`;
  const title = panel.querySelector('h3');
  const count = panel.querySelector('#editor-floor-device-count');
  const search = panel.querySelector('input');
  const list = panel.querySelector('ul');
  const empty = panel.querySelector('p');
  let floorId, frame = 0;
  const rows = new Map();

  function refresh() {
    if (panel.hidden || !state.editMode) return;
    const ready = isFloorSceneReady();
    if (floorId !== state.activeFloorId) {
      floorId = state.activeFloorId;
      search.value = '';
      list.scrollTop = 0;
      rows.clear();
      list.replaceChildren();
    }
    const floorName = getActiveFloorMeta()?.name || '本层设备';
    setText(title, floorName);
    title.title = floorName;
    search.disabled = !ready;
    const query = search.value.trim().toLocaleLowerCase();
    const records = ready ? currentDeviceRecords() : [];
    const selected = getEditorSelection();
    const keep = new Set();
    for (const record of records) {
      const type = DEVICE_TYPE_NAMES[record.type] || '设备';
      const model = deviceModel(record.modelId)?.groupName;
      const name = record.name || model || type;
      const room = record.room || '未分区';
      if (query && ![name, room, type, model, record.entityId].some(value => String(value ?? '').toLocaleLowerCase().includes(query))) continue;
      // Furniture uses a synthetic "model:" ID, not the raw scene ID.
      const key = record.kind + ':' + record.id;
      let row = rows.get(key);
      if (!row) {
        row = createRow(record);
        rows.set(key, row);
      }
      updateRow(row, record, name, room, model || type, selected);
      const next = list.children[keep.size];
      if (next !== row) list.insertBefore(row, next || null);
      keep.add(key);
    }
    for (const [key, row] of rows) {
      if (keep.has(key)) continue;
      row.remove();
      rows.delete(key);
    }
    setText(count, !ready ? '切换中…' : (query ? keep.size + ' / ' : '') + records.length + ' 个设备');
    empty.hidden = keep.size > 0;
    setText(empty, !ready ? '正在载入楼层…' : !records.length ? '本层还没有添加设备' : '没有匹配的设备');
  }

  function schedule() {
    if (frame || panel.hidden) return;
    frame = requestAnimationFrame(() => { frame = 0; refresh(); });
  }
  // Resolve again on activation: redraws and floor switches may reuse the same ID.
  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || panel.hidden || !state.editMode || !isFloorSceneReady()
        || state.activeFloorId !== floorId || document.body.classList.contains('collection-picking')) return;
    const { id, kind } = button.closest('li').dataset;
    const record = currentDeviceRecords().find(item => item.id === id && item.kind === kind);
    if (!record || !isCanvasItemVisible(record)) return refresh();
    if (button.hasAttribute('data-locate')) return locateEditorDevice(record);
    if (!canEditKind(kind)) return;
    closeLibrary();
    if (select(record)) showProperties();
  });
  search.addEventListener('input', () => { list.scrollTop = 0; refresh(); });
  for (const event of ['deviceviewschange', 'canvas-layers-change', 'floor-metadata-change',
    'floor-edit-boundary', 'floor-scene-ready', 'editor-selection-change']) document.addEventListener(event, schedule);
  document.addEventListener('device-edit-mode-change', () => { floorId = null; });
  onHistoryChange(schedule);
  return { panel, refresh };
}
