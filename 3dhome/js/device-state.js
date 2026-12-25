/** Central device mutations and their visual/persistence side effects. */
import { state } from "./state.js";
import { rebuildDeviceLabels, updateAllLabels } from "./overlays.js";
import { rebuildZoneMeshes } from "./zones.js";
import { computeQuickStats } from "./home-logic.js";
import { DEVICE_TYPE_NAMES } from "./device-presentation.js";
import { scheduleAutoSave } from "./floors.js";

export function refreshDeviceViews({ rebuildLabels = false, save = false } = {}) {
  if (rebuildLabels) rebuildDeviceLabels();
  else updateAllLabels();
  rebuildZoneMeshes();

  const { lightsOn, deviceCount } = computeQuickStats(state.devices);
  const lightsEl = typeof document !== "undefined" ? document.getElementById("stat-lights-on") : null;
  const devicesEl = typeof document !== "undefined" ? document.getElementById("stat-devices") : null;
  if (lightsEl) lightsEl.textContent = String(lightsOn);
  if (devicesEl) devicesEl.textContent = String(deviceCount);
  if (typeof document !== "undefined") document.dispatchEvent(new Event("deviceviewschange"));
  if (save) scheduleAutoSave();
}

export function updateDevice(deviceOrId, patch, { save = true, rebuildLabels = false } = {}) {
  const dev = typeof deviceOrId === "string"
    ? state.devices.find((item) => item.id === deviceOrId)
    : deviceOrId;
  if (!dev) return null;
  if (typeof patch === "function") patch(dev);
  else if (patch && typeof patch === "object") Object.assign(dev, patch);
  refreshDeviceViews({ rebuildLabels, save });
  return dev;
}

export function removeDevice(id, { save = true } = {}) {
  const index = state.devices.findIndex((dev) => dev.id === id);
  if (index < 0) return null;
  const [removed] = state.devices.splice(index, 1);
  if (state.selectedDeviceId === id) state.selectedDeviceId = null;
  refreshDeviceViews({ rebuildLabels: true, save });
  return removed;
}

export function nextDeviceName(type = "light") {
  const base = DEVICE_TYPE_NAMES[type] || "设备";
  const used = new Set(state.devices.map((dev) => String(dev.name || "").trim()));
  let index = 1;
  while (used.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}
