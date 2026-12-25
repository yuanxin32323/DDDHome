/** Home Assistant mapping and WebSocket protocol tests (offline/hermetic). */
import {
  applySceneToDevices,
  coverOpennessFromHa,
  executeSceneWrites,
  fanRunningFromHa,
  fanSpeedRatioFromHa,
  isOccupancySensor,
  partitionSceneLightTargets,
} from "../js/home-logic.js";
import {
  HomeAssistantClient,
  applyHaEventToDevices,
  applyHaStateToDevice,
  deviceTypeFromEntity,
  getHaDeviceStateVersion,
  syncDevicesFromHa,
} from "../js/ha-client.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildFurnitureParts } from "../js/furniture-geometry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  PASS ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL ${msg}`);
  }
}

console.log("=== structural (shipped sources) ===");
{
  const furn = fs.readFileSync(path.join(root, "js", "furniture.js"), "utf8");
  const overlays = fs.readFileSync(path.join(root, "js", "overlays.js"), "utf8");
  assert(['fan', 'fanWhite'].every(type => buildFurnitureParts(type).getObjectByName('fanBlades')?.isGroup), "fan has named blade group");
  assert(furn.includes("curtainLeft") && furn.includes("setCurtainOpenness"), "curtain openness helper exists");
  assert(!/SphereGeometry\(0\.06/.test(overlays), "light bulb mesh removed from overlays");
  assert(overlays.includes("buildDeviceLabelItems"), "all layers use explicit collection label builder");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert(html.includes('data-tool="zone"'), "zone tool in editor chrome");
}

console.log("=== HA state mappers ===");
{
  const cover = { entity_id: "cover.study", state: "open", attributes: { current_position: 35 } };
  const fan = { entity_id: "fan.bedroom", state: "on", attributes: { percentage: 60 } };
  const motion = {
    entity_id: "binary_sensor.hall_motion",
    state: "on",
    attributes: { device_class: "motion", friendly_name: "Hall motion" },
  };
  assert(coverOpennessFromHa(cover) === 0.35, "cover openness maps current_position");
  assert(fanRunningFromHa(fan), "fan running maps on state");
  assert(fanSpeedRatioFromHa(fan) === 0.6, "fan speed maps percentage");
  const dev = { type: "binary_sensor", name: "x", on: false, stateText: "" };
  applyHaStateToDevice(dev, motion);
  assert(dev.on, "applyHaStateToDevice copies motion on");
  assert(dev.deviceClass === "motion", "applyHaStateToDevice copies device_class");
  assert(isOccupancySensor({ ...dev, entityId: motion.entity_id }), "mapped motion is occupancy");
  assert(deviceTypeFromEntity("input_boolean.guest") === "switch", "input_boolean maps to switch device");

  const sharedA = { id: "a", type: "light", entityId: "light.shared", on: false };
  const sharedB = { id: "b", type: "light", entityId: "light.shared", on: false };
  const unrelated = { id: "c", type: "light", entityId: "light.other", on: true };
  const updated = applyHaEventToDevices(
    [sharedA, sharedB, unrelated],
    "light.shared",
    { entity_id: "light.shared", state: "on", attributes: { brightness: 128 } }
  );
  assert(updated.length === 2 && sharedA.on && sharedB.on && unrelated.on, "HA event updates every device bound to an entity");
  assert(getHaDeviceStateVersion(sharedA) === 1 && getHaDeviceStateVersion(unrelated) === 0, "HA event versions only affected bindings");
  applyHaEventToDevices([sharedA, sharedB], "light.shared", null);
  assert(sharedA.haUnavailable && sharedB.haUnavailable && sharedA.on && getHaDeviceStateVersion(sharedA) === 2, "entity removal preserves last state and marks every binding unavailable");
  applyHaEventToDevices(
    [sharedA],
    "light.shared",
    { entity_id: "light.shared", state: "on", attributes: {} }
  );
  assert(sharedA.haUnavailable === false && sharedA.on === true, "later HA state clears the unavailable marker and synchronizes power");
}

console.log("=== scene execution ===");
{
  const client = new HomeAssistantClient();
  client.ready = true;
  client.states.set('light.loaded', { entity_id: 'light.loaded', state: 'on', attributes: { brightness: 204 } });
  const loaded = [{ id: 'loaded', entityId: 'light.loaded', on: false, brightness: 0 },
    { id: 'missing', entityId: 'light.missing', on: true }, { id: 'local', on: true, brightness: 37 }];
  syncDevicesFromHa(loaded, client);
  assert(loaded[0].on && loaded[0].brightness === 80, 'loaded floor refreshes stale device state from latest HA cache');
  assert(loaded[1].haUnavailable && loaded[1].on, 'loaded missing binding preserves last state and becomes unavailable');
  assert(loaded[2].brightness === 37 && loaded[2].on, 'floor sync preserves local simulation');
  client.ready = false;
  const notSynced = { entityId: 'light.not_seen', on: true };
  syncDevicesFromHa([notSynced], client);
  assert(!notSynced.haUnavailable && notSynced.on, 'incomplete HA cache is not mistaken for a deleted entity');
  const scene = { haUnavailable: true };
  applyHaStateToDevice(scene, { entity_id: 'scene.first', state: 'unknown', attributes: {} });
  assert(!scene.haUnavailable, 'never-run scene is available despite unknown timestamp');
  applyHaStateToDevice(scene, { entity_id: 'script.first', state: 'unknown', attributes: {} });
  assert(scene.haUnavailable, 'unknown script remains unavailable');
}
{
  const devices = [
    { id: "bound-ok", name: "书房灯", type: "light", entityId: "light.study", on: false, brightness: 0 },
    { id: "bound-fail", name: "客厅灯", type: "light", entityId: "light.living", on: false, brightness: 0 },
    { id: "local", name: "本地灯", type: "light", on: false, brightness: 0 },
    { id: "sensor", type: "sensor", entityId: "sensor.temp" },
  ];
  applySceneToDevices(devices, "away");
  const targets = partitionSceneLightTargets(devices);
  assert(targets.bound.length === 2 && targets.local.length === 1, "scene separates bound and local-preview lights");
  const called = [];
  const result = await executeSceneWrites(devices, (dev) => {
    called.push(dev.id);
    if (dev.id === "bound-fail") throw new Error("offline fixture failure");
    return Promise.resolve();
  });
  assert(called.join(",") === "bound-ok,bound-fail", "scene writes only bound lights");
  assert(result.succeeded[0]?.id === "bound-ok", "scene reports successful device identity");
  assert(result.failed[0]?.device.id === "bound-fail", "scene reports failed device identity");
  assert(result.local[0]?.id === "local", "unbound scene light remains a local preview target");
}

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  send(raw) {
    this.sent.push(JSON.parse(raw));
  }

  close() {
    this.readyState = 3;
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  message(data) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  closed() {
    this.readyState = 3;
    this.onclose?.();
  }
}

globalThis.WebSocket = FakeWebSocket;

console.log("=== HA bootstrap isolation ===");
{
  const client = new HomeAssistantClient();
  const start = () => {
    client.connect('https://ha.example.test', 'fixture');
    const socket = FakeWebSocket.instances.at(-1);
    socket.open();
    socket.message({ type: 'auth_ok' });
    return socket;
  };
  const reply = async (socket, result) => {
    socket.message({ type: 'result', id: socket.sent.at(-1).id, success: true, result });
    await Promise.resolve();
  };
  start();
  const socket = start();
  await Promise.resolve();
  assert(client.status !== 'error', 'replaced initialization cannot put the new connection in error');
  assert(socket.sent.at(-1).type === 'subscribe_events', 'subscribe before taking the state snapshot');
  await reply(socket, null);
  assert(socket.sent.at(-1).type === 'get_states', 'request snapshot after subscription acknowledgement');
  const event = (entity_id, new_state) => socket.message({
    type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state } },
  });
  event('light.desk', { entity_id: 'light.desk', state: 'on' });
  event('light.removed', null);
  await reply(socket, [{ entity_id: 'light.desk', state: 'off' }, { entity_id: 'light.removed', state: 'on' }]);
  assert(client.ready && client.status === 'connected', 'replacement initializes successfully');
  assert(client.getState('light.desk')?.state === 'on' && !client.getState('light.removed'),
    'state changes and removals during startup take precedence over an older snapshot');
  start();
  client.disconnect();
  await Promise.resolve();
  assert(client.status === 'disconnected' && client.pending.size === 0, 'manual disconnect cancels initialization');
}

console.log("=== HA WebSocket client ===");
{
  const client = new HomeAssistantClient();
  client.connect("https://ha.example.test/", "test-token");
  const first = FakeWebSocket.instances.at(-1);
  client.connect("https://ha-2.example.test", "new-token");
  const second = FakeWebSocket.instances.at(-1);
  first.closed();
  assert(client.ws === second, "stale socket close cannot clear replacement socket");
  assert(client.status === "connecting", "stale socket close cannot change connection status");
  first.message({ type: "auth_invalid", message: "stale auth failure" });
  assert(client.status === "connecting", "stale socket message cannot change replacement status");
  assert(second.url === "wss://ha-2.example.test/api/websocket", "HTTPS base URL maps to HA WebSocket URL");

  second.open();
  second.message({ type: "auth_required" });
  assert(second.sent.at(-1)?.access_token === "new-token", "auth uses current token");

  const changed = [];
  client.onState((...args) => changed.push(args));
  const oldState = { entity_id: "light.desk", state: "on", attributes: {} };
  client.states.set(oldState.entity_id, oldState);
  second.message({
    type: "event",
    event: { event_type: "state_changed", data: { entity_id: oldState.entity_id, old_state: oldState, new_state: null } },
  });
  assert(client.getState(oldState.entity_id) === null, "entity removal deletes cached state");
  assert(changed.at(-1)?.[0] === oldState.entity_id && changed.at(-1)?.[1] === null, "entity removal notifies listeners");

  second.readyState = FakeWebSocket.OPEN;
  const boolCall = client.setSwitch("input_boolean.guest", true);
  const boolMsg = second.sent.at(-1);
  assert(boolMsg.domain === "input_boolean" && boolMsg.service === "turn_on", "input_boolean uses its own service domain");
  second.message({ type: "result", id: boolMsg.id, success: true, result: null });
  await boolCall;
  assert(client.pending.size === 0, "successful request clears pending entry");

  const lightCall = client.setLight("light.desk", { on: true, kelvin: 3200 });
  const kelvinMsg = second.sent.at(-1);
  second.message({
    type: "result",
    id: kelvinMsg.id,
    success: false,
    error: { code: "invalid_format", message: "extra keys not allowed @ data['color_temp_kelvin']" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const miredMsg = second.sent.at(-1);
  assert(miredMsg.id !== kelvinMsg.id && miredMsg.service_data.color_temp === 313, "unsupported kelvin retries with mired");
  second.message({ type: "result", id: miredMsg.id, success: true, result: null });
  await lightCall;

  const failedCall = client.setLight("light.desk", { on: true, kelvin: 3200 });
  const failedMsg = second.sent.at(-1);
  second.message({ type: "result", id: failedMsg.id, success: false, error: { message: "connection lost" } });
  await failedCall.then(
    () => assert(false, "unrelated light errors are not retried"),
    () => assert(second.sent.at(-1).id === failedMsg.id, "unrelated light errors are not retried")
  );
  assert(client.pending.size === 0, "failed request clears pending entry");
  client.disconnect();
}

console.log("=== runtime service authorization ===");
{
  let serviceAllowed = true;
  const client = new HomeAssistantClient({ canCallService: () => serviceAllowed });
  client.connect('http://ha.guard.example.test', 'test-token');
  const socket = FakeWebSocket.instances.at(-1);
  socket.open();
  const request = client.setLight('light.fixture', { on: true, kelvin: 4000 });
  const initial = socket.sent.at(-1);
  const sentBeforeEdit = socket.sent.length;
  serviceAllowed = false;
  socket.message({ type: 'result', id: initial.id, success: false, error: { message: 'color_temp_kelvin not supported' } });
  await request.then(
    () => assert(false, 'mode switch rejects the unsent kelvin fallback'),
    () => assert(socket.sent.length === sentBeforeEdit, 'mode switch rejects the unsent kelvin fallback')
  );
  await client.callService('fan', 'turn_on', {}, { entity_id: 'fan.fixture' }).then(
    () => assert(false, 'blocked service calls never reach the socket'),
    () => assert(socket.sent.length === sentBeforeEdit, 'blocked service calls never reach the socket')
  );
  const read = client.send({ type: 'get_states' });
  const readMessage = socket.sent.at(-1);
  assert(readMessage.type === 'get_states', 'service guard does not block state discovery');
  socket.message({ type: 'result', id: readMessage.id, success: true, result: [] });
  await read;
  serviceAllowed = true;
  const resumed = client.setSwitch('input_boolean.fixture', true);
  const resumedMessage = socket.sent.at(-1);
  assert(resumedMessage.type === 'call_service' && resumedMessage.domain === 'input_boolean', 'preview restoration allows compatible commands again');
  socket.message({ type: 'result', id: resumedMessage.id, success: true, result: null });
  await resumed;
  assert(client.pending.size === 0, 'blocked retry leaves no pending protocol messages');
  client.disconnect();
}

console.log(`\nHA bind: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
