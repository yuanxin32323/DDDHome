/** SQLite is the only durable store. Request/scene state lives in this page. */
import { cloneZoneSnapshot } from './floor-data.js';
import { isCurrentLayout, LAYOUT_FORMAT_MESSAGE } from './layout-schema.js';
import { WALL_H } from "./constants.js";
import { normalizeDeviceOrganization } from "./device-organization.js";
import { validFloorHeight } from './floor-height.js';
import { normalizeModelPalette } from './model-palette.js';

export const SQLITE_API = './api/layout';
export const SETTINGS_API = './api/settings';
const PREFERENCES_API = './api/preferences';
const READ_TIMEOUT = 1800;
const WRITE_TIMEOUT = 5000;

async function request(path, { method, data, expected, timeoutMs } = {}) {
  const limit = data === undefined ? READ_TIMEOUT : WRITE_TIMEOUT;
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, limit) : limit;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, {
      method, cache: 'no-store', signal: controller.signal,
      headers: {
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(expected !== undefined ? { 'If-Match': String(expected) } : {}),
      },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      // Only surface the known format error. Other 400s can indicate damaged
      // data, and proxy error bodies must never be displayed as UI text.
      if (path === SQLITE_API && !method && response.status === 400) {
        const body = await response.json().catch(() => null);
        if (body?.error === LAYOUT_FORMAT_MESSAGE) throw new Error(LAYOUT_FORMAT_MESSAGE);
      }
      throw Object.assign(new Error('SQLite request failed'), { status: response.status });
    }
    if (method === 'HEAD') return response.headers;
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

let lastServerRevision = null;
let layoutConflict = false;
let pendingAiAppend = null;
export function hasPendingAiAppend() { return !!pendingAiAppend; }
export function hasUnresolvedLayoutConflict() { return layoutConflict; }

function normalizeWallHeight(w) {
  if (!w || typeof w !== "object") return w;
  return { ...w, height: Number.isFinite(w.height) && w.height > 0 ? w.height : WALL_H };
}

function copyFloorRecord(f, i) {
  const organization = normalizeDeviceOrganization(f);
  return {
    id: f?.id,
    name: f?.name || `${i + 1}F`,
    ...(Number.isFinite(f?.displayOrder) ? { displayOrder: f.displayOrder } : {}),
    ...(validFloorHeight(f?.floorHeight) ? { floorHeight: f.floorHeight } : {}),
    sceneTags: Array.isArray(f?.sceneTags) ? f.sceneTags.map(tag => ({ ...tag })) : [],
    walls: Array.isArray(f?.walls) ? f.walls.map(normalizeWallHeight) : [],
    furniture: Array.isArray(f?.furniture) ? f.furniture : [],
    doors: Array.isArray(f?.doors) ? f.doors : [],
    windows: Array.isArray(f?.windows) ? f.windows : [],
    devices: organization.devices,
    deviceCollections: organization.deviceCollections,
    zones: (f.zones || []).map(cloneZoneSnapshot),
    floorBounds: f?.floorBounds || null,
  };
}

function floorHasGeometry(f) {
  return !!(
    (f.walls && f.walls.length) ||
    (f.furniture && f.furniture.length) ||
    (f.doors && f.doors.length) ||
    (f.windows && f.windows.length) ||
    (f.devices && f.devices.length) ||
    (f.zones && f.zones.length) ||
    (f.sceneTags && f.sceneTags.length) ||
    validFloorHeight(f.floorHeight) ||
    f.floorBounds
  );
}

export function resolveSavedLayout(data) {
  if (!isCurrentLayout(data) || !data.floors.length) return null;
  const floors = data.floors.map(copyFloorRecord);
  if (!floors.some(floorHasGeometry)) {
    for (const floor of floors) floor.floorBounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  }
  return {
    floors,
    activeFloorId: data.activeFloorId,
    modelPalette: normalizeModelPalette(data.modelPalette),
    showDims: data.showDims,
    idSeq: data.idSeq,
  };
}

export function layoutContentCount(data) {
  const floors = resolveSavedLayout(data)?.floors || [];
  return floors.reduce((count, f) => count + f.walls.length + f.furniture.length +
    f.doors.length + f.windows.length + f.devices.length + f.zones.length +
    f.sceneTags.length + Number(validFloorHeight(f.floorHeight)), 0);
}

export async function loadLayoutFromSqlite() {
  lastServerRevision = null;
  const layout = await request(SQLITE_API);
  if (!isCurrentLayout(layout)) throw new Error(LAYOUT_FORMAT_MESSAGE);
  if (!Number.isSafeInteger(layout.revision) || layout.revision < 0) {
    throw new Error('SQLite 返回的布局无效');
  }
  lastServerRevision = layout.revision;
  layoutConflict = false;
  if (pendingAiAppend && layout.floors?.some(f => f.id === 'floor-ai-' + pendingAiAppend)) pendingAiAppend = null;
  return layout;
}

let persistQueue = Promise.resolve();
function enqueueWrite(write) {
  const operation = persistQueue.then(write);
  persistQueue = operation.catch(() => {});
  return operation;
}

// Reserve the revision only when the preceding transaction has been acknowledged.
// A failed load, an unresolved AI append or a stale page must never overwrite SQLite.
export function persistLayout(data, { previous, timeoutMs } = {}) {
  return enqueueWrite(async () => {
    if (pendingAiAppend) return { sqlite: false, pendingAi: true };
    if (layoutConflict) return { sqlite: false, conflict: true };
    if (lastServerRevision === null) return { sqlite: false };
    const { revision, updatedAt, ...layout } = data;
    try {
      const result = await request(previous ? SQLITE_API + '/import' : SQLITE_API, {
        method: 'PUT', expected: lastServerRevision, timeoutMs,
        data: previous ? { layout, previous } : layout,
      });
      if (result?.ok !== true || result.revision !== lastServerRevision + 1) return { sqlite: false };
      lastServerRevision = result.revision;
      return { sqlite: true, revision: result.revision };
    } catch (error) {
      if (error.status === 409) layoutConflict = true;
      return { sqlite: false, conflict: layoutConflict };
    }
  });
}

export async function hasImportBackup() {
  const headers = await request(SQLITE_API + '/import-backup', { method: 'HEAD' });
  return headers.get('X-Has-Backup') === '1';
}

export async function loadImportBackup() {
  return (await request(SQLITE_API + '/import-backup')).layout;
}

export const listVersions = () => request(SQLITE_API + '/history');
export const fetchVersion = revision => request(SQLITE_API + '/history/' + revision);

function comparableAiLayout(floors, modelPalette) {
  const clone = structuredClone(floors || []);
  for (const floor of clone) {
    for (const device of floor.devices || []) for (const field of ['on', 'brightness', 'kelvin', 'stateText', 'unit', 'haUnavailable', 'deviceClass', 'hvacMode', 'temperature']) delete device[field];
    for (const furniture of floor.furniture || []) for (const field of ['openness', 'running', 'fanSpeed']) delete furniture[field];
  }
  return JSON.stringify({ floors: clone, modelPalette: normalizeModelPalette(modelPalette) }, (_key, value) => value && !Array.isArray(value) && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

const conflictMessage = '项目已在另一页面修改，请先导出当前修改再刷新；AI 草稿已保留';

export function appendAiFloor(currentLayout, requestAppend, applyToScene, findApplied = async () => null, jobId = 'pending') {
  return enqueueWrite(async () => {
    let result = await findApplied();
    if (result) {
      const remoteFloors = result.layout?.floors?.filter(f => f.id !== result.floorId) || [];
      const currentFloors = currentLayout.floors?.filter(f => f.id !== result.floorId);
      if (comparableAiLayout(currentFloors, currentLayout.modelPalette) !== comparableAiLayout(remoteFloors, result.layout?.modelPalette)) {
        layoutConflict = true;
        pendingAiAppend = null;
        throw new Error('该任务已创建楼层，但当前页面还有不同的修改；请关闭向导导出当前布局，再刷新');
      }
    } else {
      if (lastServerRevision === null) throw new Error('尚未读取 SQLite 项目，请刷新页面后重试；AI 草稿已保留');
      if (layoutConflict) throw new Error(conflictMessage);
      const snapshot = { ...structuredClone(currentLayout), revision: lastServerRevision, updatedAt: new Date().toISOString() };
      pendingAiAppend = jobId;
      try { result = await requestAppend(lastServerRevision, snapshot); }
      catch (error) {
        // An interrupted request may already have committed. Pause all other
        // layout saves until the wizard reconciles its receipt with SQLite.
        if (error.status >= 400 && error.status < 500) pendingAiAppend = null;
        if (error.code === 'layout_conflict') {
          layoutConflict = true;
          throw new Error(conflictMessage);
        }
        throw error;
      }
    }
    if (!result?.layout?.floors?.some(f => f.id === result.floorId) || !Number.isSafeInteger(result.layout.revision)) {
      throw new Error('SQLite 未返回完整的新楼层，请重新查询新建结果');
    }
    applyToScene(result.layout);
    lastServerRevision = result.layout.revision;
    pendingAiAppend = null;
    return result;
  });
}

async function loadObject(path) {
  try {
    const data = await request(path);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

async function saveObject(path, data) {
  try { return (await request(path, { method: 'PUT', data }))?.ok === true; }
  catch { return false; }
}

export function loadSettingsFromSqlite() { return loadObject(SETTINGS_API); }
export function saveSettingsToSqlite(settings) {
  return saveObject(SETTINGS_API, { haUrl: settings.haUrl || '', token: settings.token || '', autoConnect: settings.autoConnect === true });
}

export function loadPreferences() { return loadObject(PREFERENCES_API); }
let preferenceQueue = Promise.resolve();
export function savePreference(key, value) {
  preferenceQueue = preferenceQueue.then(() => saveObject(PREFERENCES_API, { [key]: value }));
  return preferenceQueue;
}
