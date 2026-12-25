/**
 * Gating tests: drive shipped pure logic in js/home-logic.js
 * (not a reimplementation of scene engine).
 *
 * Run: node scripts/test-home-logic.mjs
 */
import {
  applySceneToDevices,
  isDeviceVisibleForMode,
  computeQuickStats,
  SCENE_DEFS,
  SCENE_LABELS,
  MODE_TAB_LABELS,
  groupLightsByRegion,
  buildLightingLabelItems,
  toggleLightRegion,
  coverOpennessFromHa,
  fanRunningFromHa,
  fanSpeedRatioFromHa,
  isOccupancySensor,
  zoneOccupied,
  pointInZone,
} from "../js/home-logic.js";

let passed = 0;
let failed = 0;
const lines = [];

function log(msg) {
  lines.push(msg);
  console.log(msg);
}

function assert(cond, msg) {
  if (cond) {
    passed++;
    log(`  PASS ${msg}`);
  } else {
    failed++;
    log(`  FAIL ${msg}`);
  }
}

function fixtureDevices() {
  return [
    { id: "office", type: "light", name: "办公灯", room: "办公区", on: false, brightness: 0, kelvin: 4000 },
    { id: "office-ct", type: "light", name: "办公色温", room: "办公区", on: false, brightness: 0, kelvin: 3850 },
    { id: "bed-side", type: "light", name: "床头灯", room: "主卧", on: false, brightness: 0, kelvin: 3000 },
    { id: "bed-main", type: "light", name: "主卧灯", room: "主卧", on: true, brightness: 100, kelvin: 3500 },
    { id: "lr-tv", type: "light", name: "影音灯", room: "影音区", on: false, brightness: 0, kelvin: 4000 },
    { id: "lr-main", type: "light", name: "客厅主灯", room: "客厅", on: true, brightness: 80, kelvin: 4000 },
    { id: "gym", type: "light", name: "健身灯", room: "健身区", on: true, brightness: 46, kelvin: 4500 },
    { id: "door", type: "binary_sensor", name: "入户门", room: "玄关", on: false },
    { id: "sw", type: "switch", name: "走廊开关", room: "走廊", on: true },
    { id: "temp", type: "sensor", name: "客厅温度", room: "客厅", stateText: "23", unit: "℃" },
  ];
}

function lightOn(d) {
  return d.type === "light" && d.on && (d.brightness ?? 0) > 0;
}

log("=== scene modes (shipped applySceneToDevices) ===");

// reading
{
  const devices = fixtureDevices();
  const { sceneMode, def } = applySceneToDevices(devices, "reading");
  assert(sceneMode === "reading", "reading returns sceneMode reading");
  assert(def && def.name === "阅读模式", "reading def name is 阅读模式");
  assert(SCENE_DEFS.reading.name === "阅读模式", "SCENE_DEFS.reading label");
  const on = devices.filter(lightOn);
  assert(on.length > 0, "reading leaves matching lights on");
  assert(
    on.every((d) => (d.brightness ?? 0) > 0),
    "reading on-lights have non-zero brightness"
  );
  assert(
    devices.find((d) => d.id === "office").on && devices.find((d) => d.id === "office").brightness > 0,
    "reading turns on 办公灯"
  );
  assert(
    !lightOn(devices.find((d) => d.id === "gym")),
    "reading turns off non-matching 健身灯"
  );
}

// entertainment
{
  const devices = fixtureDevices();
  applySceneToDevices(devices, "entertainment");
  assert(SCENE_DEFS.entertainment.name === "娱乐模式", "entertainment label");
  const tv = devices.find((d) => d.id === "lr-tv");
  const lr = devices.find((d) => d.id === "lr-main");
  assert(lightOn(tv) && tv.brightness > 0, "entertainment turns on 影音灯");
  assert(lightOn(lr) && lr.brightness > 0, "entertainment turns on 客厅主灯");
  assert(!lightOn(devices.find((d) => d.id === "office")), "entertainment offs office");
}

// away
{
  const devices = fixtureDevices();
  applySceneToDevices(devices, "away");
  assert(SCENE_DEFS.away.name === "离家模式", "away label");
  const lights = devices.filter((d) => d.type === "light");
  assert(
    lights.every((d) => !d.on && (d.brightness ?? 0) === 0),
    "away turns all lights off"
  );
}

// sleep
{
  const devices = fixtureDevices();
  applySceneToDevices(devices, "sleep");
  assert(SCENE_DEFS.sleep.name === "睡眠模式", "sleep label");
  const on = devices.filter(lightOn);
  assert(on.length > 0, "sleep leaves some bedroom lights on");
  assert(
    on.every((d) => /床头|夜灯|主卧/.test(`${d.name || ""}${d.room || ""}`)),
    "sleep on-lights are bedroom/night style only"
  );
  assert(
    on.every((d) => d.brightness > 0 && d.brightness <= 40),
    "sleep brightness is dim (<=40)"
  );
  assert(!lightOn(devices.find((d) => d.id === "lr-main")), "sleep offs living room");
  assert(!lightOn(devices.find((d) => d.id === "gym")), "sleep offs gym");
}

// clear / null
{
  const devices = fixtureDevices();
  applySceneToDevices(devices, "away");
  const r = applySceneToDevices(devices, null);
  assert(r.sceneMode === null && r.def === null, "null scene clears mode without requiring reapply");
}

// official scene labels
{
  const names = Object.values(SCENE_DEFS).map((d) => d.name);
  for (const label of SCENE_LABELS) {
    assert(names.includes(label), `SCENE_DEFS includes ${label}`);
  }
}

log("=== label filter (shipped isDeviceVisibleForMode) ===");
{
  const light = { type: "light", layerId: "lighting" };
  const sw = { type: "switch", layerId: "devices" };
  const bin = { type: "binary_sensor", layerId: "security" };
  const sensor = { type: "sensor", layerId: "env" };

  assert(isDeviceVisibleForMode(light, "lighting"), "lighting shows light");
  assert(!isDeviceVisibleForMode(sensor, "lighting"), "lighting hides sensor");
  assert(!isDeviceVisibleForMode(bin, "lighting"), "lighting hides binary_sensor");

  assert(isDeviceVisibleForMode(bin, "security"), "security shows binary_sensor");
  assert(!isDeviceVisibleForMode(sw, "security"), "security excludes devices-layer switch");
  assert(!isDeviceVisibleForMode(light, "security"), "security hides light");
  assert(!isDeviceVisibleForMode(sensor, "security"), "security hides sensor");

  assert(!isDeviceVisibleForMode(light, "devices"), "devices is not an all-device view");
  assert(isDeviceVisibleForMode(sw, "devices"), "devices shows switch");
  assert(isDeviceVisibleForMode({ type: 'cover' }, 'devices'), 'devices includes covers without an explicit category');
  assert(isDeviceVisibleForMode({ type: 'light', layerId: 'curtains' }, 'devices'), 'devices includes the entire saved curtains category');
  assert(!isDeviceVisibleForMode({ type: 'cover', layerId: 'lighting' }, 'devices'), 'manually assigned covers keep their category');
  assert(!isDeviceVisibleForMode(bin, "devices"), "devices excludes security-layer sensor");
  assert(!isDeviceVisibleForMode(sensor, "devices"), "devices hides plain sensor");

  assert(isDeviceVisibleForMode(sensor, "env"), "env shows sensor");
  assert(!isDeviceVisibleForMode(bin, "env"), "environment excludes security-layer sensor");
  assert(!isDeviceVisibleForMode(light, "env"), "env hides light");

  // not every label at once under lighting
  const mixed = [light, sw, bin, sensor, { type: 'cover', layerId: 'lighting' }];
  const visibleLighting = mixed.filter((d) => isDeviceVisibleForMode(d, "lighting"));
  assert(
    visibleLighting.length === 2 && visibleLighting.some((d) => d.type === "cover"),
    "lighting allows different HA types with the same layer"
  );
  const visibleSec = mixed.filter((d) => isDeviceVisibleForMode(d, "security"));
  assert(
    visibleSec.length === 1 && visibleSec.every((d) => d.layerId === 'security'),
    "security filters by explicit layer"
  );
}

log("=== stats + tab labels ===");
{
  const devices = fixtureDevices();
  applySceneToDevices(devices, "away");
  const s = computeQuickStats(devices);
  assert(s.lightsOn === 0, "away => lightsOn 0");
  assert(s.deviceCount === devices.length, "deviceCount matches list");
  assert(MODE_TAB_LABELS.join(',') === '照明,设备,环境,安防,场景', 'preview tab order before edit');
}

log("=== lighting region clusters (shipped buildLightingLabelItems) ===");
{
  const devices = fixtureDevices();
  const groups = groupLightsByRegion(devices);
  assert(groups.get("办公区")?.length === 2, "办公区 has two lights");
  assert(groups.get("客厅")?.length >= 1, "客厅 has lights");
  const collapsed = buildLightingLabelItems(devices, []);
  const officeCluster = collapsed.find((i) => i.kind === "cluster" && i.region === "办公区");
  assert(!!officeCluster, "collapsed view has 办公区 cluster");
  assert(officeCluster.count === 2, "cluster count is 2");
  assert(!collapsed.some((i) => i.kind === "light" && i.region === "办公区"), "office lights hidden until expand");
  const expanded = buildLightingLabelItems(devices, toggleLightRegion([], "办公区"));
  assert(
    expanded.filter((i) => i.kind === "light" && i.region === "办公区").length === 2,
    "expand splits into two sub-labels"
  );
  assert(expanded.some((i) => i.kind === "cluster" && i.value === "收起"), "expanded cluster shows 收起");
  assert(expanded.every((i) => i.region === "办公区"), "expanded cluster hides every other region");
  assert(
    JSON.stringify(toggleLightRegion(["办公区"], "客厅")) === JSON.stringify(["客厅"]),
    "opening another cluster focuses only that region"
  );
  assert(toggleLightRegion(["办公区"], "办公区").length === 0, "clicking the expanded cluster collapses it");
}

log("=== HA cover / fan mapping (shipped) ===");
{
  assert(coverOpennessFromHa({ state: "closed", attributes: { current_position: 0 } }) === 0, "closed cover = 0");
  assert(coverOpennessFromHa({ state: "open", attributes: { current_position: 100 } }) === 1, "open cover = 1");
  const mid = coverOpennessFromHa({ state: "open", attributes: { current_position: 47 } });
  assert(Math.abs(mid - 0.47) < 1e-9, "position 47 → 0.47 openness");
  assert(coverOpennessFromHa({ state: "open" }) === 1, "open without position = 1");
  assert(fanRunningFromHa({ state: "on", attributes: {} }) === true, "fan on");
  assert(fanRunningFromHa({ state: "off", attributes: { percentage: 75 } }) === false, "fan off even with %");
  assert(fanSpeedRatioFromHa({ state: "on", attributes: { percentage: 50 } }) === 0.5, "fan 50% → 0.5");
}

log("=== security zones (shipped zoneOccupied) ===");
{
  const square = [
    { x: 0, z: 0 },
    { x: 2, z: 0 },
    { x: 2, z: 2 },
    { x: 0, z: 2 },
  ];
  assert(pointInZone(1, 1, square), "point inside zone");
  assert(!pointInZone(3, 3, square), "point outside zone");
  const motion = {
    type: "binary_sensor",
    name: "客厅人体",
    entityId: "binary_sensor.living_motion",
    deviceClass: "motion",
    on: true,
    x: 1,
    z: 1,
  };
  assert(isOccupancySensor(motion), "人体 sensor is occupancy");
  assert(
    zoneOccupied({ points: square, entityId: motion.entityId }, [motion]),
    "bound motion on → occupied"
  );
  assert(
    !zoneOccupied({ points: square, entityId: motion.entityId }, [{ ...motion, on: false, stateText: "off" }]),
    "bound motion off → empty"
  );
  assert(
    zoneOccupied({ points: square }, [motion]),
    "unbound zone uses in-polygon occupancy sensor"
  );
  assert(zoneOccupied({ entityId: 'switch.security' }, [], { state: 'on' }), 'bound HA switch works without a placed device');
  assert(!zoneOccupied({ entityId: 'switch.security', points: square }, [motion], { state: 'off' }), 'bound switch off does not fall back to nearby sensors');
  assert(!zoneOccupied({ entityId: 'switch.missing', points: square }, [motion]), 'missing explicit binding does not use automatic occupancy');
  assert(!zoneOccupied({ entityId: 'switch.security' }, [], { state: 'unavailable' }), 'unavailable switch does not activate the zone');
}

log("");
log(`Result: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
