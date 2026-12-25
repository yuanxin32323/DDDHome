/**
 * Scene modes (情景模式) — UI adapter over pure home-logic.
 */
import { state } from "./state.js";
import { toast } from "./utils.js";
import { refreshDeviceViews } from "./device-state.js";
import { getHaDeviceStateVersion } from "./ha-client.js";
import { setSceneLightCorrection } from './daylight.js';
import {
  SCENE_DEFS,
  applySceneToDevices,
  computeQuickStats,
  uniqueByEntity,
  executeSceneWrites,
} from "./home-logic.js";

export { SCENE_DEFS, applySceneToDevices } from "./home-logic.js";

const sceneHooks = {
  isConnected: () => false,
  canControl: (dev) => !dev.entityId,
  setLight: async () => {},
};
let sceneExecutionId = 0;

export function registerSceneHooks(hooks = {}) {
  Object.assign(sceneHooks, hooks);
}

export function runDemoScene(floorId, mode) {
  if (state.editMode || state.showAllFloors || state.activeFloorId !== floorId || !Object.hasOwn(SCENE_DEFS, mode)) return false;
  const lamps = state.devices.filter(d => d.demoLight === true && d.type === 'light' && !d.entityId);
  if (!lamps.length) return false;
  applySceneToDevices(lamps, mode);
  refreshDeviceViews();
  return true;
}

/**
 * Apply a scene preset to all lights on the current floor + refresh UI/3D.
 * @param {import('./home-logic.js').SceneId} sceneId
 * @param {{ amb?: { intensity: number }, key?: { intensity: number } }} [lights]
 */
export async function applySceneMode(sceneId, lights = {}, { execution = "auto" } = {}) {
  if (state.editMode) return { mode: 'edit', skipped: true };
  const executionId = ++sceneExecutionId;
  const connected = sceneHooks.isConnected();
  const shouldExecuteHa = execution === "ha" || (execution === "auto" && connected);
  const targets = state.devices.filter((dev) => !dev.entityId ||
    (shouldExecuteHa && connected && sceneHooks.canControl(dev)));
  const skipped = uniqueByEntity(state.devices.filter((dev) => dev.type === "light" && !targets.includes(dev))).length;
  const previous = new Map(
    state.devices
      .filter((dev) => dev.type === "light")
      .map((dev) => [dev.id, { on: dev.on, brightness: dev.brightness, kelvin: dev.kelvin }])
  );
  const haVersions = new Map(state.devices.map((dev) => [dev.id, getHaDeviceStateVersion(dev)]));
  const { sceneMode, def } = applySceneToDevices(targets, sceneId);
  const optimistic = new Map(
    state.devices
      .filter((dev) => dev.type === "light")
      .map((dev) => [dev.id, { on: dev.on, brightness: dev.brightness, kelvin: dev.kelvin }])
  );
  state.sceneMode = sceneMode;

  syncSceneButtons(sceneMode);

  if (!def) {
    setScenePending(null, false);
    refreshQuickStats();
    return;
  }

  setSceneLightCorrection(sceneMode);

  refreshDeviceViews({ save: true });
  if (!shouldExecuteHa || !connected) {
    setScenePending(null, false);
    toast(`本地预览：${def.name}${skipped ? `，${skipped} 个已绑定设备未更改` : ''}`, "success");
    return { mode: "local", local: true, succeeded: 0, failed: 0, skipped };
  }

  setScenePending(sceneId, true);
  try {
    const result = await executeSceneWrites(targets, sceneHooks.setLight);
    if (executionId !== sceneExecutionId) return { mode: "ha", stale: true };
    const failedEntities = new Set(result.failed.map(({ device }) => device.entityId));
    for (const device of targets) {
      if (!failedEntities.has(device.entityId)) continue;
      const expected = optimistic.get(device.id);
      const stillOptimistic = expected
        && device.on === expected.on
        && device.brightness === expected.brightness
        && device.kelvin === expected.kelvin;
      if (!stillOptimistic || getHaDeviceStateVersion(device) !== haVersions.get(device.id)) continue;
      Object.assign(device, previous.get(device.id));
    }
    refreshDeviceViews({ save: true });
    const failedNames = result.failed.map(({ device }) => device.name || device.entityId || device.id);
    const failedSuffix = failedNames.length ? `：${failedNames.slice(0, 3).join("、")}${failedNames.length > 3 ? " 等" : ""}` : "";
    toast(
      result.failed.length
        ? `${def.name}：${result.succeeded.length} 个成功，${result.failed.length} 个失败${failedSuffix}`
        : result.bound.length
          ? `${def.name}：已同步 ${result.succeeded.length} 个 HA 设备${result.local.length ? `，${result.local.length} 个本地预览` : ""}`
          : `本地预览：${def.name}`,
      result.failed.length ? "warn" : "success"
    );
    return {
      mode: result.bound.length ? "ha" : "local",
      local: !result.bound.length,
      localCount: result.local.length,
      succeeded: result.succeeded.length,
      failed: result.failed.length,
      failedDevices: failedNames,
      skipped,
    };
  } finally {
    if (executionId === sceneExecutionId) setScenePending(sceneId, false);
  }
}

export function clearSceneMode() {
  sceneExecutionId += 1;
  state.sceneMode = null;
  setScenePending(null, false);
  syncSceneButtons(null);
  setSceneLightCorrection(null);
}

function syncSceneButtons(sceneId) {
  if (typeof document === "undefined") return;
  document.querySelectorAll(".scene-item").forEach((btn) => {
    btn.classList.toggle("active", !!sceneId && btn.dataset.scene === sceneId);
  });
}

function setScenePending(sceneId, pending) {
  if (typeof document === "undefined") return;
  document.querySelectorAll(".scene-item").forEach((btn) => {
    btn.disabled = pending;
    btn.classList.toggle("pending", pending && btn.dataset.scene === sceneId);
    if (pending && btn.dataset.scene === sceneId) btn.setAttribute("aria-busy", "true");
    else btn.removeAttribute("aria-busy");
  });
}

export function refreshQuickStats() {
  const { lightsOn, deviceCount } = computeQuickStats(state.devices);
  if (typeof document === "undefined") return;
  const elOn = document.getElementById("stat-lights-on");
  const elDev = document.getElementById("stat-devices");
  if (elOn) elOn.textContent = String(lightsOn);
  if (elDev) elDev.textContent = String(deviceCount);
}
