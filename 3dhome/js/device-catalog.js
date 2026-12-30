import { $, hidePanel, openExclusivePanel } from './utils.js';
import { DEVICE_MODELS, deviceModel } from './device-presentation.js';
import { deviceGlyph } from './device-glyphs.js';
import { canEditKind, kindEditHint } from './canvas-layers.js';
import { createGroupedCatalog } from './catalog-groups.js';

export const DEVICE_CATALOG_MIME = 'application/x-smart-home-device';
export const DEVICE_CATALOG_TEXT_PREFIX = 'smart-home-device:';
export const DEVICE_CATALOG_DOMAINS = Object.freeze(['light', 'sensor', 'binary_sensor', 'switch', 'cover', 'fan', 'climate', 'scene', 'camera']);
export const LOCAL_DEVICE_TEMPLATES = Object.freeze(DEVICE_MODELS.map(model => ({ type: model.type, name: model.name, modelId: model.id })));
let hooks = {}, catalog, selectedTemplate = null;
const presses = new Map();
const touches = new Set();
const templateCopy = template => template ? { ...template, entityId: null, source: 'local' } : null;

const dimensions = {
  'ceiling-light-white': '边长 56 cm', 'downlight-white': '直径 16 cm',
  'pendant-light-white': '直径 56 cm', 'light-strip-white': '长度 100 cm',
  'loop-light-strip-white': '外框 100 × 100 cm · 灯带宽 6 cm',
  'table-lamp-white': '桌面 · 高 45 cm · 灯罩直径 22 cm',
  'temperature-sensor-white': '宽度 14 cm', 'motion-sensor-white': '宽度 9.6 cm',
  'contact-sensor-white': '高度 9 cm', 'smoke-sensor-white': '直径 16 cm',
  'bath-heater-white': '顶装 · 60 × 30 cm', 'air-purifier-white': '落地 · 高 64 cm',
  'exhaust-fan-white': '顶装 · 边长 30 cm', 'smart-plug-white': '墙装 · 86 型',
  'electricity-meter-white': '墙装 · 17 × 10 cm · 多指标', 'gas-meter-white': '墙装 · 16 × 11 cm · 解析账单属性',
  'air-quality-monitor-white': '墙装 · 9 cm 见方 · 多指标',
  'camera-white': '墙装 · 高 19 cm · 快照卡片', 'gas-safety-sensor-white': '墙装 · 10 cm 见方 · 浓度 + 状态',
  'water-leak-sensor-white': '落地 · 直径 7 cm', 'climate-sensor-white': '墙装 · 13 × 9 cm · 温度 + 湿度',
  'water-purifier-white': '台面/落地 · 高 43 cm · TDS + 滤芯',
  'gas-water-heater-white': '墙装 · 宽 42 × 高 55 cm · 顶部排烟管',
  'electric-water-heater-white': '壁挂扁桶 · 宽 80 × 高 45 × 厚 29 cm',
  'vertical-water-heater-white': '墙装 · 直径 42 × 高 86 cm · 储水式',
  'smart-speaker-white': '桌面 · 直径 18 × 高 32 cm · 顶部幻彩灯环',
  'coffee-machine-white': '台面/落地 · 宽 25 × 深 34 × 高 41 cm',
  'monitor-tv-white': '显示器/电视 · 宽 96 × 高 64 cm · 可桌放或壁挂',
  'robot-vacuum-white': '落地 · 直径 35 × 高 12 cm（含 LDS 塔）· LDS 导航',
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
  'loop-light-strip-white': '<rect x="14" y="12" width="68" height="40" rx="6" fill="none" stroke="#d5dfe7" stroke-width="10"/><rect x="14" y="12" width="68" height="40" rx="6" fill="none" stroke="#e2e8ee" stroke-width="7"/><rect x="14" y="12" width="68" height="40" rx="6" fill="none" stroke="#f8fafc" stroke-width="4"/>',
  'table-lamp-white': '<ellipse cx="48" cy="56" rx="18" ry="4" fill="#c3d0dc"/><path d="M36 53a12 3 0 0 1 24 0v2H36z"/><rect x="46" y="27" width="4" height="26" rx="2"/><path d="M32 28 39 10h18l7 18z" fill="#e2e8ee"/><ellipse cx="48" cy="28" rx="16" ry="3.4" fill="#f8fafc"/><path d="M32 28a16 3.4 0 0 0 32 0" fill="none"/>',
  'temperature-sensor-white': '<rect x="17" y="12" width="62" height="41" rx="12"/><rect x="23" y="18" width="45" height="29" rx="8" fill="#e2e8ee"/><path d="M34 26v10M42 32h8m4 0h8m10-5h2m-2 5h2m-2 5h2"/><circle cx="34" cy="38" r="3"/>',
  'motion-sensor-white': '<circle cx="48" cy="32" r="24"/><circle cx="48" cy="32" r="16" fill="#c5d2dd"/><circle cx="48" cy="32" r="13" fill="#e2e8ee"/><path fill="none" stroke="#fff" d="M40 30q1-5 6-6"/>',
  'contact-sensor-white': '<rect x="28" y="8" width="23" height="48" rx="11"/><rect x="56" y="14" width="13" height="36" rx="6"/><path d="M41 32h7m11 0h5"/>',
  'smoke-sensor-white': '<ellipse cx="48" cy="21" rx="26" ry="10" fill="#d5dfe7"/><rect x="24" y="24" width="48" height="20" rx="8" fill="#adbdcb"/><path stroke="#f8fafc" d="M29 27v11m8-11v11m11-11v11m11-11v11m8-11v11"/><ellipse cx="48" cy="24" rx="29" ry="9"/><ellipse cx="48" cy="42" rx="26" ry="10"/><ellipse cx="48" cy="42" rx="8" ry="3" fill="#d5dfe7"/>',
  'electricity-meter-white': '<rect x="17" y="14" width="62" height="37" rx="5" fill="#e2e8ee"/><rect x="12" y="17" width="68" height="31" rx="4"/><rect x="19" y="21" width="38" height="13" rx="2" fill="#8e9fb1"/><path d="M36 22l-5 8h4l-1 5 5-7h-4z" fill="#f8fafc"/><circle cx="65" cy="24" r="2" fill="#f8fafc"/><circle cx="65" cy="31" r="2" fill="#f8fafc"/><rect x="20" y="38" width="52" height="8" rx="2" fill="#c3d0dc"/><path d="M24 42h32" stroke="#8e9fb1"/>',
  'gas-meter-white': '<rect x="18" y="13" width="60" height="38" rx="5" fill="#e2e8ee"/><rect x="13" y="16" width="66" height="32" rx="4"/><rect x="27" y="21" width="34" height="11" rx="2" fill="#8e9fb1"/><path d="M42 21.5c2 2.2 4 3.4 4 5.4a4 4 0 0 1-8 0c0-1 .6-1.9 1.4-2.9.3 1 .9 1.6 1.7 1.7-.5-1.5-.2-3.4.9-4.2Z" fill="#f8fafc"/><rect x="22" y="36" width="44" height="7" rx="2" fill="#c3d0dc"/><rect x="9" y="27" width="7" height="10" rx="2"/><rect x="74" y="27" width="7" height="10" rx="2"/>',
  'air-quality-monitor-white': '<rect x="27" y="12" width="42" height="42" rx="9" fill="#e2e8ee"/><rect x="22" y="15" width="44" height="36" rx="8"/><rect x="29" y="21" width="30" height="17" rx="3" fill="#8e9fb1"/><path d="M33 30h7m1-3h5m1 4h4m1-6h3" stroke="#f8fafc" stroke-width="1.6" stroke-linecap="round"/><path d="M31 41h26M31 45h18" stroke="#c3d0dc" stroke-width="2.4" stroke-linecap="round"/>',
  'camera-white': '<rect x="30" y="10" width="36" height="36" rx="7" fill="#e2e8ee"/><rect x="25" y="13" width="38" height="30" rx="6"/><path d="M36 24a12 12 0 1 1 0 9" fill="none" stroke="#f8fafc" stroke-width="2"/><circle cx="41" cy="28.5" r="5" fill="#8e9fb1"/><circle cx="41" cy="28.5" r="2" fill="#f8fafc"/><circle cx="55" cy="20" r="1.8" fill="#f8fafc"/><path d="M44 46v6m-8-4 3 5m13-5-3 5" stroke="#c3d0dc" stroke-width="2" stroke-linecap="round"/>',
  'gas-safety-sensor-white': '<rect x="27" y="12" width="42" height="42" rx="8" fill="#e2e8ee"/><rect x="22" y="15" width="44" height="36" rx="7"/><path d="M30 24h36M30 31h36M30 38h36M30 45h36" stroke="#c3d0dc" stroke-width="3" stroke-linecap="round"/><path d="M48 20c3 3.4 6 5.4 6 8.6a6 6 0 0 1-12 0c0-1.9.9-3.6 2.2-5.2.4 1.7 1.3 2.7 2.8 2.9-.6-1.7-.2-4.1 1-6.3Z" fill="#f8fafc"/><circle cx="60" cy="21" r="2" fill="#f8fafc"/>',
  'water-leak-sensor-white': '<ellipse cx="48" cy="44" rx="26" ry="6" fill="#c3d0dc"/><path d="M25 42a23 12 0 0 1 46 0v-8a23 12 0 0 0-46 0Z" fill="#8e9fb1"/><ellipse cx="48" cy="34" rx="23" ry="12"/><ellipse cx="48" cy="32" rx="17" ry="8" fill="#e2e8ee"/><circle cx="48" cy="32" r="3" fill="#8e9fb1"/><path d="M70 30q4 2 0 4" stroke="#c3d0dc" stroke-width="2" fill="none"/>',
  'climate-sensor-white': '<rect x="26" y="16" width="44" height="32" rx="6" fill="#e2e8ee"/><rect x="21" y="19" width="46" height="26" rx="5"/><rect x="28" y="25" width="12" height="14" rx="2" fill="#8e9fb1"/><rect x="46" y="25" width="12" height="14" rx="2" fill="#8e9fb1"/><path d="M33 28v8m2-7v6m6-6 3 8m0-8-3 8" stroke="#f8fafc" stroke-width="1.5" stroke-linecap="round"/>',
  'water-purifier-white': '<rect x="34" y="26" width="28" height="30" rx="5" fill="#e2e8ee"/><rect x="29" y="29" width="30" height="24" rx="4"/><path d="M36 34h16M36 40h16M36 46h16" stroke="#c3d0dc" stroke-width="2.4" stroke-linecap="round"/><rect x="32" y="12" width="32" height="10" rx="4"/><ellipse cx="48" cy="22" rx="14" ry="4" fill="#8e9fb1"/><path d="M58 16h8v5h-6" stroke="#f8fafc" stroke-width="2" fill="none"/><path d="M64 24q4 2 0 4" stroke="#c3d0dc" stroke-width="1.6" fill="none"/><path d="M42 56v4h12v-4" stroke="#c3d0dc" stroke-width="2" fill="none"/>',
  'gas-water-heater-white': '<rect x="38" y="4" width="20" height="7" rx="3" fill="#c3d0dc"/><rect x="31" y="9" width="34" height="50" rx="6" fill="#e2e8ee"/><rect x="26" y="12" width="38" height="44" rx="5"/><rect x="34" y="17" width="22" height="9" rx="2" fill="#8e9fb1"/><path d="M38 21.5h6m3 0h8" stroke="#f8fafc" stroke-width="1.6" stroke-linecap="round"/><path d="M34 47h22" stroke="#b4c2cf" stroke-width="2.6" stroke-linecap="round"/><circle cx="58" cy="47" r="2.4" fill="#f8fafc"/>',
  'electric-water-heater-white': '<rect x="10" y="21" width="76" height="24" rx="10" fill="#e2e8ee"/><path d="M13 25q-4 8 0 16M79 25q4 8 0 16" stroke="#c3d0dc" stroke-width="2.2" fill="none"/><rect x="39" y="28" width="18" height="7" rx="3" fill="#b4c2cf"/><path d="M48 45v9" stroke="#8e9fb1" stroke-width="3" stroke-linecap="round"/>',
  'vertical-water-heater-white': '<rect x="37" y="6" width="22" height="46" rx="11" fill="#e2e8ee"/><path d="M38 14q10-5 20 0M38 44q10 5 20 0" stroke="#c3d0dc" stroke-width="2.2" fill="none"/><rect x="40" y="36" width="16" height="7" rx="3" fill="#b4c2cf"/><path d="M42 52v6m12-6v6" stroke="#8e9fb1" stroke-width="3" stroke-linecap="round"/>',
  'smart-speaker-white': '<ellipse cx="48" cy="56" rx="17" ry="4.5" fill="#c3d0dc"/><rect x="33" y="16" width="30" height="40" rx="12" fill="#e2e8ee"/><path d="M36 26h24M36 32h24M36 38h24M36 44h24" stroke="#c3d0dc" stroke-width="1.8" stroke-linecap="round"/><ellipse cx="48" cy="17" rx="15" ry="5" fill="#b4c2cf"/><ellipse cx="48" cy="16" rx="11" ry="3.4" fill="none" stroke="#f8fafc" stroke-width="2"/>',
  'coffee-machine-white': '<rect x="30" y="10" width="36" height="46" rx="7" fill="#e2e8ee"/><rect x="26" y="13" width="36" height="40" rx="6"/><rect x="33" y="18" width="22" height="12" rx="3" fill="#8e9fb1"/><path d="M44 30v6m-5 3h10" stroke="#f8fafc" stroke-width="1.8" stroke-linecap="round"/><rect x="34" y="42" width="20" height="4" rx="2" fill="#b4c2cf"/><path d="M40 50h8v4a4 4 0 0 1-8 0Z" fill="#f8fafc"/><rect x="28" y="56" width="32" height="4" rx="2" fill="#c3d0dc"/>',
  'monitor-tv-white': '<rect x="10" y="12" width="76" height="44" rx="5" fill="#e2e8ee"/><rect x="7" y="9" width="76" height="42" rx="4"/><rect x="13" y="15" width="64" height="30" rx="2" fill="#b4c2cf"/><path d="M41 51v8m-9 2h18" stroke="#8e9fb1" stroke-width="3" stroke-linecap="round"/>',
  'robot-vacuum-white': '<ellipse cx="48" cy="40" rx="30" ry="12" fill="#c3d0dc"/><path d="M18 36a30 12 0 0 1 60 0v4a30 12 0 0 1-60 0Z" fill="#b4c2cf"/><ellipse cx="48" cy="36" rx="30" ry="12" fill="#e2e8ee"/><circle cx="48" cy="30" r="7" fill="#8e9fb1"/><circle cx="48" cy="30" r="3.4" fill="#f8fafc"/>',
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
