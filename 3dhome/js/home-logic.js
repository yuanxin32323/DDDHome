import { DEVICE_LAYERS, defaultDeviceLayer, matchesPreviewLayer } from './device-organization.js';
import { containsPoint, deviceArea } from './areas.js';

/** One logical control per bound entity within a floor. Local models stay independent. */
export function uniqueByEntity(records) {
  const seen = new Set();
  return records.filter(({ entityId }) => {
    if (!entityId) return true;
    if (seen.has(entityId)) return false;
    seen.add(entityId);
    return true;
  });
}

/**
 * Pure home-control logic (no DOM / WebGL).
 * Scene presets + tab label visibility — shared by UI and unit tests.
 */

/** @typedef {'reading'|'entertainment'|'away'|'sleep'|null} SceneId */

/**
 * Scene mode definitions (DDDHome labels).
 * match(dev) decides which lights stay on for focus scenes.
 */
export const SCENE_DEFS = {
  reading: {
    id: "reading",
    name: "阅读模式",
    match: (dev) =>
      dev.type === "light" &&
      /办公|书房|床头|阅读|色温|主卧灯/.test(`${dev.name || ""}${dev.room || ""}`),
    on: true,
    brightness: 72,
    kelvin: 3200,
    ambient: { amb: 0.82, key: 1.05 },
  },
  entertainment: {
    id: "entertainment",
    name: "娱乐模式",
    match: (dev) =>
      dev.type === "light" &&
      /客厅|影音|餐厅|电视|沙发/.test(`${dev.name || ""}${dev.room || ""}`),
    on: true,
    brightness: 100,
    kelvin: 4200,
    ambient: { amb: 0.98, key: 1.32 },
  },
  away: {
    id: "away",
    name: "离家模式",
    match: () => true,
    on: false,
    brightness: 0,
    kelvin: 4000,
    ambient: { amb: 0.62, key: 0.85 },
  },
  sleep: {
    id: "sleep",
    name: "睡眠模式",
    // Night / bedroom style only (name or room)
    match: (dev) =>
      dev.type === "light" && /床头|夜灯|主卧/.test(`${dev.name || ""}${dev.room || ""}`),
    on: true,
    brightness: 18,
    kelvin: 2700,
    ambient: { amb: 0.58, key: 0.75 },
  },
};

/**
 * Apply a scene preset to a device list in place.
 * Only mutates light devices' on/brightness/kelvin.
 * @param {Array<object>} devices
 * @param {SceneId} sceneId
 * @returns {{ sceneMode: SceneId, def: object|null }}
 */
export function applySceneToDevices(devices, sceneId) {
  const def = sceneId ? SCENE_DEFS[sceneId] : null;
  if (!def || !Array.isArray(devices)) {
    return { sceneMode: null, def: null };
  }

  const matches = new Map();
  for (const dev of devices) {
    if (dev.type !== "light") continue;
    if (dev.entityId && !matches.has(dev.entityId)) matches.set(dev.entityId, def.match(dev));
    const hit = dev.entityId ? matches.get(dev.entityId) : def.match(dev);
    if (def.id === "away") {
      dev.on = false;
      dev.brightness = 0;
    } else if (hit) {
      dev.on = !!def.on;
      dev.brightness = def.brightness;
      if (def.kelvin != null) dev.kelvin = def.kelvin;
    } else {
      dev.on = false;
      dev.brightness = 0;
    }
  }

  return { sceneMode: sceneId, def };
}

/** Split scene lights by whether they can be executed by Home Assistant. */
export function partitionSceneLightTargets(devices) {
  const lights = (Array.isArray(devices) ? devices : []).filter((dev) => dev?.type === "light");
  return {
    bound: uniqueByEntity(lights.filter((dev) => !!dev.entityId)),
    local: lights.filter((dev) => !dev.entityId),
  };
}

/** Execute all bound scene lights and retain the device associated with each result. */
export async function executeSceneWrites(devices, setLight) {
  const { bound, local } = partitionSceneLightTargets(devices);
  const settled = await Promise.allSettled(
    bound.map((dev) => Promise.resolve().then(() => setLight(dev)))
  );
  const succeeded = [];
  const failed = [];
  settled.forEach((result, index) => {
    const device = bound[index];
    if (result.status === "fulfilled") succeeded.push(device);
    else failed.push({ device, error: result.reason });
  });
  return { bound, local, succeeded, failed };
}

/**
 * Whether a device label should show under a bottom tab mode.
 * @param {{ type?: string }} dev
 * @param {string} mode lighting | devices | security | env | edit | ...
 */
export function isDeviceVisibleForMode(dev, mode) {
  if (!dev) return false;
  const layer = DEVICE_LAYERS.some(item => item.id === dev.layerId) ? dev.layerId : defaultDeviceLayer(dev.type);
  return matchesPreviewLayer(layer, mode);
}

/**
 * @param {Array<object>} devices
 * @returns {{ lightsOn: number, deviceCount: number }}
 */
export function computeQuickStats(devices) {
  const list = Array.isArray(devices) ? uniqueByEntity(devices) : [];
  const lights = list.filter((d) => d.type === "light");
  const lightsOn = lights.filter((d) => d.on && (d.brightness ?? 0) > 0).length;
  return { lightsOn, deviceCount: list.length };
}

/** Official UI labels required by the DDDHome shell. */
export const SCENE_LABELS = ["阅读模式", "娱乐模式", "离家模式", "睡眠模式"];
export const MODE_TAB_LABELS = ["照明", "设备", "环境", "安防", "场景"];

/** Explicit collections are organizational anchors, never aggregate controls. */
export function buildDeviceLabelItems(devices, collections, mode, expandedId = null, logical = false) {
  const visible = (devices || []).filter(device => mode === 'all' || isDeviceVisibleForMode(device, mode));
  const groups = new Map((collections || []).filter(group => mode === 'all' || matchesPreviewLayer(group.layerId, mode)).map(group => [group.id, group]));
  const members = new Map();
  for (const device of visible) {
    if (!groups.has(device.collectionId)) continue;
    if (!members.has(device.collectionId)) members.set(device.collectionId, []);
    members.get(device.collectionId).push(device);
  }
  const items = [];
  for (const [id, group] of groups) {
    const models = members.get(id) || [];
    if (models.length < 2) continue;
    const children = logical ? uniqueByEntity(models) : models;
    const lights = children.filter(device => device.type === 'light');
    const lightsOn = lights.filter(isLightOn).length;
    items.push({ ...group, kind: 'collection', expanded: id === expandedId, on: lightsOn > 0,
      value: id !== expandedId && lights.length ? `开 ${lightsOn} · 关 ${lights.length - lightsOn}` : `${children.length} 个设备`,
      count: children.length, deviceIds: children.map(device => device.id) });
  }
  const activeGroups = new Set(items.map(item => item.id));
  const focusedGroupId = activeGroups.has(expandedId) ? expandedId : null;
  const seen = new Set();
  if (logical && !focusedGroupId) {
    for (const device of visible) if (activeGroups.has(device.collectionId) && device.entityId) seen.add(device.entityId);
  }
  // Keep the expanded anchor as the way back, in both preview and edit mode.
  if (focusedGroupId) items.splice(0, items.length, ...items.filter(item => item.id === focusedGroupId));
  for (const device of visible) {
    if (focusedGroupId && device.collectionId !== focusedGroupId) continue;
    if (activeGroups.has(device.collectionId) && device.collectionId !== expandedId) continue;
    if (logical && device.entityId) {
      if (seen.has(device.entityId)) continue;
      seen.add(device.entityId);
    }
    items.push({ ...device, kind: 'device', deviceId: device.id,
      expandedMember: activeGroups.has(device.collectionId) && device.collectionId === expandedId });
  }
  return items;
}

export function regionKey(dev) {
  const r = String(dev?.room || "").trim();
  return r || "未分区";
}

export function isLightOn(dev) {
  return !!(dev && dev.type === "light" && dev.on && (dev.brightness ?? 0) > 0);
}

/** Group light devices by room / 分区. */
export function groupLightsByRegion(devices) {
  const map = new Map();
  for (const d of devices || []) {
    if (!d || d.type !== "light") continue;
    const k = regionKey(d);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(d);
  }
  return map;
}

function centroid(devs) {
  const n = devs.length || 1;
  let x = 0;
  let z = 0;
  let y = 0;
  for (const d of devs) {
    x += Number(d.x) || 0;
    z += Number(d.z) || 0;
    y += Number(d.y) || 1.2;
  }
  return { x: x / n, z: z / n, y: y / n };
}

/**
 * Lighting-tab labels: one cluster per region; click expands into sub-labels.
 * @param {Array<object>} devices
 * @param {string[]|Set<string>} expandedRegions
 */
export function buildLightingLabelItems(devices, expandedRegions = []) {
  const expanded = expandedRegions instanceof Set ? expandedRegions : new Set(expandedRegions || []);
  const items = [];
  for (const [region, lights] of groupLightsByRegion(devices)) {
    if (expanded.size && !expanded.has(region)) continue;
    const c = centroid(lights);
    const onCount = lights.filter(isLightOn).length;
    const single = lights.length === 1;
    const open = expanded.has(region);
    if (single || open) {
      if (!single) {
        items.push({
          kind: "cluster",
          id: `cluster:${region}`,
          region,
          x: c.x,
          z: c.z,
          y: c.y,
          name: region,
          value: "收起",
          on: onCount > 0,
          expanded: true,
          count: lights.length,
          onCount,
          deviceIds: lights.map((d) => d.id),
        });
      }
      for (const d of lights) {
        items.push({
          kind: "light",
          id: d.id,
          region,
          deviceId: d.id,
          x: d.x,
          z: d.z,
          y: d.y || 1.2,
          name: d.name || "灯光",
          value: isLightOn(d) ? `${Math.round(d.brightness)}%` : "关",
          on: isLightOn(d),
        });
      }
    } else {
      items.push({
        kind: "cluster",
        id: `cluster:${region}`,
        region,
        x: c.x,
        z: c.z,
        y: c.y,
        name: region,
        value: onCount ? `${onCount}/${lights.length} 开` : `${lights.length}盏 · 关`,
        on: onCount > 0,
        expanded: false,
        count: lights.length,
        onCount,
        deviceIds: lights.map((d) => d.id),
      });
    }
  }
  return items;
}

export function toggleLightRegion(expanded, region) {
  const next = new Set(expanded || []);
  return next.has(region) ? [] : [region];
}

/** HA cover → 0 closed … 1 fully open. */
export function coverOpennessFromHa(haState) {
  if (!haState) return 0;
  const pos = haState.attributes?.current_position;
  if (pos != null && Number.isFinite(Number(pos))) {
    return Math.max(0, Math.min(1, Number(pos) / 100));
  }
  const s = String(haState.state || "");
  if (s === "open") return 1;
  if (s === "closed") return 0;
  if (s === "opening" || s === "closing") return 0.5;
  return 0;
}

export function fanRunningFromHa(haState) {
  return String(haState?.state || "") === "on";
}

export function fanSpeedRatioFromHa(haState) {
  const p = haState?.attributes?.percentage;
  if (p != null && Number.isFinite(Number(p))) return Math.max(0, Math.min(1, Number(p) / 100));
  return fanRunningFromHa(haState) ? 0.6 : 0;
}

export function isOccupancySensor(dev) {
  if (!dev || dev.type !== "binary_sensor") return false;
  const blob = `${dev.name || ""} ${dev.room || ""} ${dev.entityId || ""} ${dev.deviceClass || ""}`;
  return /人体|人感|motion|occupancy|presence/i.test(blob);
}

export function pointInZone(x, z, points) {
  return containsPoint(points, { x, z });
}

export function zoneStatus(zone, devices, entityState, zones = [zone]) {
  if (zone.entityId) {
    const value = entityState?.state;
    return value === 'on' ? 'occupied' : value === 'off' ? 'idle' : 'unknown';
  }
  let status = 'idle';
  for (const d of devices || []) {
    if (!isOccupancySensor(d) || deviceArea(d, zones) !== zone) continue;
    if (d.haUnavailable) status = 'unknown';
    else if (d.on || d.stateText === 'on') return 'occupied';
  }
  return status;
}

/** Keep the boolean API consistent with the renderer's area ownership. */
export function zoneOccupied(zone, devices, entityState, zones = [zone]) {
  if (!zone) return false;
  const list = Array.isArray(devices) ? devices : [];
  if (zone.entityId) {
    if (entityState) return entityState.state === 'on';
    const d = list.find((x) => x.entityId === zone.entityId);
    if (d) return !!(d.on || d.stateText === "on");
    return false;
  }
  return zoneStatus(zone, list, entityState, zones) === 'occupied';
}
