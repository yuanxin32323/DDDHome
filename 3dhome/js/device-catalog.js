import { $, hidePanel, openExclusivePanel } from './utils.js';
import { DEVICE_MODELS, deviceModel } from './device-presentation.js';
import { deviceGlyph } from './device-glyphs.js';
import { canEditKind, kindEditHint } from './canvas-layers.js';
import { createGroupedCatalog } from './catalog-groups.js';

export const DEVICE_CATALOG_MIME = 'application/x-smart-home-device';
export const DEVICE_CATALOG_TEXT_PREFIX = 'smart-home-device:';
export const DEVICE_CATALOG_DOMAINS = Object.freeze(['light', 'sensor', 'binary_sensor', 'switch', 'cover', 'fan', 'climate', 'scene']);
export const LOCAL_DEVICE_TEMPLATES = Object.freeze(DEVICE_MODELS.map(model => ({ type: model.type, name: model.name, modelId: model.id })));
let hooks = {}, catalog, selectedTemplate = null;
const presses = new Map();
const touches = new Set();
const templateCopy = template => template ? { ...template, entityId: null, source: 'local' } : null;

const dimensions = {
  'ceiling-light-white': '边长 56 cm', 'downlight-white': '直径 16 cm',
  'pendant-light-white': '直径 56 cm', 'light-strip-white': '长度 100 cm',
  'temperature-sensor-white': '宽度 14 cm', 'motion-sensor-white': '宽度 9.6 cm',
  'contact-sensor-white': '高度 9 cm', 'smoke-sensor-white': '直径 16 cm',
  'bath-heater-white': '顶装 · 60 × 30 cm', 'air-purifier-white': '落地 · 高 64 cm',
  'exhaust-fan-white': '顶装 · 边长 30 cm', 'smart-plug-white': '墙装 · 86 型',
};
function deviceGroup({ groupId, groupName, id, type, name, variant }) {
  const model = { type, modelId: id, name, label: variant, detail: dimensions[id] };
  return { id: groupId, name: groupName, models: [model] };
}
export function deviceCatalogGroups(category) {
  return DEVICE_MODELS.filter(model => model.category === category).map(deviceGroup);
}
export function setDeviceCatalogCategory(next) {
  if (!['lighting', 'sensors'].includes(next)) return;
  const lighting = next === 'lighting';
  catalog.show({
    id: next, title: lighting ? '灯光' : '传感器',
    groups: deviceCatalogGroups(next),
    extra: { type: lighting ? 'light' : 'sensor', name: '无模型', modelId: null },
  });
}

const whiteThumbnails = {
  'bath-heater-white': '<rect x="7" y="15" width="82" height="40" rx="6" fill="#c3d0dc"/><rect x="7" y="11" width="82" height="40" rx="6"/><rect x="11" y="15" width="32" height="32" rx="4" fill="#e7edf3"/><rect x="48" y="15" width="36" height="20" rx="3" fill="#c3d0dc"/><path d="M51 19h30m-30 4h30m-30 4h30m-30 4h30"/><rect x="48" y="39" width="36" height="7" rx="3" fill="#b7c4d1"/>',
  'air-purifier-white': '<rect x="32" y="9" width="32" height="51" rx="6" fill="#e2e8ee"/><path d="M32 10h32v22q-16 4-32 0Z"/><rect x="32" y="4" width="32" height="12" rx="6"/><ellipse cx="48" cy="10" rx="11" ry="3.5" fill="#b4c2cf"/><circle cx="48" cy="23" r="4" fill="#a8b6c5"/><path d="M36 38v15m4-15v16m4-16v17m4-17v17m4-17v17m4-17v16m4-16v15"/>',
  'exhaust-fan-white': '<rect x="22" y="6" width="52" height="52" rx="6"/><circle cx="48" cy="32" r="22" fill="#c3d0dc"/>' +
    [0,72,144,216,288].map(angle => `<path transform="rotate(${angle} 48 32)" d="M46 29Q49 23 42 18C43 10 63 12 50 29Z"/>`).join('') + '<circle cx="48" cy="32" r="5"/>',
  'smart-plug-white': '<rect x="22" y="6" width="52" height="52" rx="7" fill="#d5dfe7"/><rect x="25" y="9" width="46" height="46" rx="5"/><path d="M41 16v6m14-6v6m-7 4v6m-10 9 3-6m17 6-3-6" stroke="#6a7d92" stroke-width="3" stroke-linecap="round"/><rect x="40" y="47" width="16" height="4" rx="2" fill="#d5dfe7"/>',
  'ceiling-light-white': '<rect x="24" y="12" width="48" height="26" rx="11" fill="#d5dfe7"/><rect x="17" y="18" width="62" height="33" rx="13" fill="#e2e8ee"/><rect x="17" y="24" width="62" height="29" rx="12"/>',
  'downlight-white': '<ellipse cx="48" cy="20" rx="19" ry="7" fill="#d5dfe7"/><rect x="20" y="19" width="56" height="26" rx="12"/><ellipse cx="48" cy="39" rx="28" ry="11"/><ellipse cx="48" cy="39" rx="19" ry="8" fill="#b4c2cf"/><ellipse cx="48" cy="41" rx="15" ry="6"/>',
  'pendant-light-white': '<path d="M44 9 22 44m30-35 22 35M48 9v26"/><rect x="40" y="4" width="16" height="6" rx="3"/><path d="M16 43v5c0 14 64 14 64 0v-5"/><path fill="#e2e8ee" fill-rule="evenodd" d="M16 43a32 11 0 1 0 64 0 32 11 0 1 0-64 0M24 43a24 6 0 1 0 48 0 24 6 0 1 0-48 0"/>',
  'light-strip-white': '<g transform="rotate(-15 48 32)"><rect x="18" y="21" width="60" height="7" rx="3" fill="#d5dfe7"/><rect x="9" y="25" width="78" height="14" rx="7" fill="#e2e8ee"/><rect x="7" y="30" width="82" height="11" rx="5.5"/></g>',
  'temperature-sensor-white': '<rect x="17" y="12" width="62" height="41" rx="12"/><rect x="23" y="18" width="45" height="29" rx="8" fill="#e2e8ee"/><path d="M34 26v10M42 32h8m4 0h8m10-5h2m-2 5h2m-2 5h2"/><circle cx="34" cy="38" r="3"/>',
  'motion-sensor-white': '<circle cx="48" cy="32" r="24"/><circle cx="48" cy="32" r="16" fill="#c5d2dd"/><circle cx="48" cy="32" r="13" fill="#e2e8ee"/><path fill="none" stroke="#fff" d="M40 30q1-5 6-6"/>',
  'contact-sensor-white': '<rect x="28" y="8" width="23" height="48" rx="11"/><rect x="56" y="14" width="13" height="36" rx="6"/><path d="M41 32h7m11 0h5"/>',
  'smoke-sensor-white': '<ellipse cx="48" cy="21" rx="26" ry="10" fill="#d5dfe7"/><rect x="24" y="24" width="48" height="20" rx="8" fill="#adbdcb"/><path stroke="#f8fafc" d="M29 27v11m8-11v11m11-11v11m11-11v11m8-11v11"/><ellipse cx="48" cy="24" rx="29" ry="9"/><ellipse cx="48" cy="42" rx="26" ry="10"/><ellipse cx="48" cy="42" rx="8" ry="3" fill="#d5dfe7"/>',
};

export function deviceThumbnail(template) {
  const el = document.createElement('span'); el.className = 'device-model-thumbnail';
  const drawing = whiteThumbnails[template.modelId];
  if (drawing) el.innerHTML = `<svg viewBox="0 0 96 64" aria-hidden="true"><g fill="#f8fafc" stroke="#8e9fb1">${drawing}</g></svg>`;
  else {
    el.classList.add('no-model-thumbnail');
    el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>';
    el.firstChild.firstChild.setAttribute('d', deviceGlyph(template));
  }
  return el;
}

function syncDeviceItem(row) {
  const hint = kindEditHint('device');
  row.setAttribute('aria-disabled', String(!!hint));
  row.tabIndex = hint ? -1 : 0;
  row.title = hint || '点击添加到画布中心，也可拖入画布';
  for (const button of row.querySelectorAll('button')) button.disabled = !!hint;
}

/** The appliance library also uses these rows for models and control points. */
export function createDeviceCatalogItem(template) {
  const row = document.createElement('div');
  row.className = 'device-catalog-item'; row.dataset.deviceType = template.type;
  row.dataset.modelId = template.modelId || 'none'; row.setAttribute('role', 'button');
  const copy = document.createElement('span'); copy.className = 'device-catalog-copy';
  const name = document.createElement('span'); name.className = 'device-catalog-name'; name.textContent = template.label || template.name;
  const detail = document.createElement('span'); detail.className = 'device-catalog-entity';
  detail.textContent = template.detail || '仅显示标签';
  copy.append(name, detail);
  const drag = document.createElement('button'); drag.type = 'button'; drag.className = 'device-drag-handle';
  const description = [template.name, template.detail].filter(Boolean).join(' ');
  row.dataset.description = description;
  row.setAttribute('aria-label', description);
  name.textContent = template.name.replace(/^基础白模/, '');
  drag.textContent = '↕'; drag.setAttribute('aria-label', '拖动添加' + description);
  const add = document.createElement('button'); add.type = 'button'; add.className = 'device-keyboard-place'; add.textContent = '添加';
  add.setAttribute('aria-label', '添加' + description);
  row.append(deviceThumbnail(template), copy, drag, add);
  syncDeviceItem(row);
  const place = () => {
    if (row.dataset.suppressClick === 'true' || !row.isConnected || !canEditKind('device')) return;
    selectedTemplate = templateCopy(template); hooks.onSelect?.(selectedTemplate);
    hooks.onAdd?.(templateCopy(template));
  };
  row.addEventListener('click', place);
  row.addEventListener('keydown', event => {
    if (event.target !== row || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault(); place();
  });
  row.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !canEditKind('device')) return;
    if (touches.size > 1 || (event.pointerType === 'touch' && !event.isPrimary)) { row.dataset.suppressClick = 'true'; return; }
    delete row.dataset.suppressClick;
    presses.set(event.pointerId, { row, x: event.clientX, y: event.clientY });
    if (presses.size > 1) for (const press of presses.values()) press.row.dataset.suppressClick = 'true';
    if (innerWidth < 768 && event.target.closest('.device-keyboard-place')) return;
    if (event.pointerType === 'touch' && !event.target.closest('.device-drag-handle')) return;
    hooks.onPointerDrag?.(event, templateCopy(template));
  });
  return row;
}

export function renderDeviceCatalog() {
  catalog?.render();
}
export const refreshDeviceCatalog = renderDeviceCatalog;
export function filterDeviceCatalog(type) { setDeviceCatalogCategory(type === 'light' ? 'lighting' : 'sensors'); showDeviceCatalog(); }
export function showDeviceCatalog() { renderDeviceCatalog(); openExclusivePanel('device-catalog-panel'); }
export function hideDeviceCatalog({ clearSelection = false } = {}) { hidePanel('device-catalog-panel'); if (clearSelection) clearDeviceCatalogSelection(); }
export function clearDeviceCatalogSelection() { selectedTemplate = null; }
export function getSelectedDeviceTemplate() { return templateCopy(selectedTemplate); }
export function parseDeviceCatalogDrag(event) {
  const transfer = event?.dataTransfer; if (!transfer) return null;
  const plain = transfer.getData('text/plain');
  const raw = transfer.getData(DEVICE_CATALOG_MIME) || (plain.startsWith(DEVICE_CATALOG_TEXT_PREFIX) ? plain.slice(DEVICE_CATALOG_TEXT_PREFIX.length) : '');
  try {
    const template = JSON.parse(raw);
    if (!DEVICE_CATALOG_DOMAINS.includes(template?.type) || (template.modelId && !deviceModel(template.modelId))) return null;
    return templateCopy(template);
  } catch { return null; }
}
export function initDeviceCatalog(options = {}) {
  hooks = options;
  for (const event of ['canvas-layers-change', 'floor-scene-ready', 'editor-workspace-change']) {
    document.addEventListener(event, () => document.querySelectorAll('.device-catalog-item').forEach(syncDeviceItem));
  }
  catalog = createGroupedCatalog({
    panel: $('device-catalog-panel'), list: $('device-catalog-list'), search: $('device-catalog-search'),
    preview: deviceThumbnail, createItem: createDeviceCatalogItem,
  });
  $('device-catalog-close').addEventListener('click', () => { hideDeviceCatalog(); hooks.onClose?.(); });
  document.addEventListener('pointermove', event => {
    const press = presses.get(event.pointerId);
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press.row.dataset.suppressClick = 'true';
  }, true);
  const cancel = () => { for (const press of presses.values()) press.row.dataset.suppressClick = 'true'; presses.clear(); };
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    touches.add(event.pointerId);
    if (touches.size > 1) cancel();
  }, true);
  // A completed placement consumes pointerup at document capture. Release the
  // catalog's touch tracking first so the next drag isn't treated as multi-touch.
  window.addEventListener('pointerup', event => { presses.delete(event.pointerId); touches.delete(event.pointerId); }, true);
  window.addEventListener('pointercancel', event => { cancel(); touches.delete(event.pointerId); }, true);
  window.addEventListener('blur', () => { cancel(); touches.clear(); });
  document.addEventListener('editor-gesture-cancel', cancel);
  setDeviceCatalogCategory('lighting');
}
