import assert from 'node:assert/strict';
import { deviceCapabilities, canControlDevice, extraService, isDeviceBindingCompatible } from '../js/device-capabilities.js';
import { applyHaStateToDevice, applyHaEventToDevices } from '../js/ha-client.js';
import { parseFiniteInput, createEntityTransaction } from '../js/edit-history.js';

const dev = { id: 'light', entityId: 'light.demo', type: 'light', on: true, brightness: 70 };
assert.equal(deviceCapabilities(dev, { attributes: { supported_color_modes: ['onoff'] } }).brightness, false);
assert.equal(deviceCapabilities(dev, { attributes: { supported_color_modes: ['brightness'] } }).brightness, true);
assert.equal(deviceCapabilities(dev, { attributes: { supported_color_modes: ['color_temp'] } }).kelvin, true);
for (const type of ['sensor', 'binary_sensor']) assert.equal(deviceCapabilities({ type }).readOnly, true);
assert.equal(deviceCapabilities({ type: 'cover', entityId: 'cover.x' }, { attributes: { supported_features: 5 } }).stop, false);
assert.equal(deviceCapabilities({ type: 'cover' }).stop, true);
assert.equal(deviceCapabilities({ type: 'fan', entityId: 'fan.x' }, { attributes: {} }).speed, false);
assert.equal(deviceCapabilities({ type: 'fan' }).speed, true);

function fixture(type, state, supported_features, attributes = {}) {
  const device = { type, entityId: `${type}.fixture` };
  const entity = { entity_id: device.entityId, state, attributes: { supported_features, ...attributes } };
  return {
    device, entity, caps: deviceCapabilities(device, entity),
    send: (key, value) => extraService(device, entity, key, value),
  };
}

const climate = fixture('climate', 'cool', 1 | 2 | 4 | 8 | 16 | 32 | 128 | 256 | 512, {
  hvac_modes: ['off', 'cool', 'heat_cool', 'cool', null, ''], temperature: 23,
  min_temp: 16, max_temp: 29, target_temp_step: 0.5, min_humidity: 30, max_humidity: 80, target_humidity_step: 5,
  fan_modes: ['auto', 'silent'], preset_modes: ['away'], swing_modes: ['vertical'], swing_horizontal_modes: ['left'],
});
assert.deepEqual(climate.caps.hvacModes, ['off', 'cool', 'heat_cool']);
assert.equal(climate.caps.temperatureRange, false);
for (const [key, value, service, field] of [
  ['hvacMode', 'cool', 'set_hvac_mode', 'hvac_mode'],
  ['temperature', 23.5, 'set_temperature', 'temperature'],
  ['humidity', 45, 'set_humidity', 'humidity'],
  ['fanMode', 'silent', 'set_fan_mode', 'fan_mode'],
  ['presetMode', 'away', 'set_preset_mode', 'preset_mode'],
  ['swingMode', 'vertical', 'set_swing_mode', 'swing_mode'],
  ['swingHorizontalMode', 'left', 'set_swing_horizontal_mode', 'swing_horizontal_mode'],
]) {
  assert.deepEqual(climate.send(key, value), { domain: 'climate', service, data: { [field]: value } });
  assert.equal(climate.send(key, 'unsupported'), null);
}
for (const value of [15, 23.25, 30, NaN, null]) assert.equal(climate.send('temperature', value), null);
for (const value of [20, 42, 90]) assert.equal(climate.send('humidity', value), null);
assert.equal(climate.send('power', false).service, 'turn_off');
assert.equal(climate.send('temperatureRange', { low: 20, high: 25 }), null);
climate.entity.state = 'heat_cool';
assert.equal(climate.send('temperature', 22), null, 'switching to range mode invalidates a queued single target');
assert.deepEqual(climate.send('temperatureRange', { low: 19, high: 23.5 }), {
  domain: 'climate', service: 'set_temperature', data: { target_temp_low: 19, target_temp_high: 23.5 },
});
for (const low of [24, 17.1, undefined]) assert.equal(climate.send('temperatureRange', { low, high: 23 }), null);
const heater = fixture('climate', 'off', 1, { hvac_modes: ['off', 'heat'], temperature_unit: '°F', fan_modes: ['silent'] });
assert.equal(heater.caps.step, 1);
assert.deepEqual(heater.send('power', true), { domain: 'climate', service: 'set_hvac_mode', data: { hvac_mode: 'heat' } });
assert.equal(heater.send('fanMode', 'silent'), null, 'a stray option list does not imply the feature');
assert.equal(heater.send('hvacMode', 'cool'), null);
assert.equal(fixture('climate', 'off', 0).caps.power, false);
assert.equal(deviceCapabilities({ type: 'climate', kind: 'furniture' }).temperature, false, 'unbound wall AC requires HA');
assert.equal(deviceCapabilities({ type: 'climate' }).temperature, true);

const fan = fixture('fan', 'on', 1 | 2 | 4 | 8 | 16 | 32, { percentage_step: 100 / 3, preset_modes: ['breeze'] });
assert.equal(fan.caps.sliderStep, 33.333333, 'three native range increments must fit within 100%');
assert.equal(fan.send('speed', fan.caps.sliderStep * 3).data.percentage, 100);
for (const [value, percentage] of [[0, 0], [33, 33], [66.67, 66], [100, 100]]) {
  assert.deepEqual(fan.send('speed', value), { domain: 'fan', service: 'set_percentage', data: { percentage } });
}
assert.deepEqual(fan.send('oscillate', false), { domain: 'fan', service: 'oscillate', data: { oscillating: false } });
assert.deepEqual(fan.send('direction', 'reverse'), { domain: 'fan', service: 'set_direction', data: { direction: 'reverse' } });
assert.deepEqual(fan.send('presetMode', 'breeze'), { domain: 'fan', service: 'set_preset_mode', data: { preset_mode: 'breeze' } });
for (const [key, value] of [['speed', -1], ['speed', 101], ['oscillate', 'yes'], ['direction', 'left'], ['presetMode', 'away']]) {
  assert.equal(fan.send(key, value), null);
}
fan.entity.state = 'off';
assert.deepEqual(fan.send('speed', 70), { domain: 'fan', service: 'turn_on', data: { percentage: 66 } });
fan.entity.attributes.supported_features = 16;
assert.equal(fan.send('speed', 70), null, 'stale slider writes are rejected when features change');
assert.equal(fan.send('power', true), null);
assert.equal(fan.send('power', false).service, 'turn_off');
assert.equal(fixture('fan', 'on', 16).caps.power, false, 'one-way services do not enable a two-way switch');
assert.equal(fixture('fan', 'on', 1, { preset_modes: ['quiet'] }).send('presetMode', 'quiet').service, 'set_preset_mode');

const cover = fixture('cover', 'open', 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256, { supported_speeds: ['fast', 'slow'] });
assert.deepEqual(cover.send('open', { speed: 'fast' }), { domain: 'cover', service: 'open_cover', data: { speed: 'fast' } });
assert.deepEqual(cover.send('close'), { domain: 'cover', service: 'close_cover', data: {} });
assert.deepEqual(cover.send('position', { position: 0, speed: 'slow' }), {
  domain: 'cover', service: 'set_cover_position', data: { position: 0, speed: 'slow' },
});
assert.equal(cover.send('position', { position: 0, speed: 'invalid' }), null);
assert.equal(cover.send('speed', 'fast'), null, 'speed is a movement option, not its own cover command');
assert.deepEqual(cover.send('stop', { speed: 'fast' }).data, {});
for (const [key, service] of [['tiltOpen', 'open_cover_tilt'], ['tiltClose', 'close_cover_tilt'], ['tiltStop', 'stop_cover_tilt']]) {
  assert.deepEqual(cover.send(key), { domain: 'cover', service, data: {} });
}
assert.deepEqual(cover.send('tiltPosition', 50), { domain: 'cover', service: 'set_cover_tilt_position', data: { tilt_position: 50 } });
assert.equal(cover.send('tiltPosition', 101), null);
cover.entity.attributes.supported_features = 4;
assert.equal(cover.send('position', { position: 50, speed: 'fast' }), null);
assert.equal(cover.send('position', 50).data.position, 50);
assert.equal(cover.send('tiltPosition', 50), null);
for (const entity of [null, { ...cover.entity, state: 'unknown' }, { ...cover.entity, state: 'unavailable' },
  { ...cover.entity, entity_id: 'cover.different' }]) {
  assert.equal(extraService(cover.device, entity, 'position', 50), null);
}
assert.equal(extraService({ type: 'cover' }, cover.entity, 'position', 50), null);

const client = { status: 'connected', ready: false, getState: () => ({ state: 'on' }) };
assert.equal(canControlDevice(dev, client), false);
client.ready = true;
assert.equal(canControlDevice(dev, client), true);
assert.equal(isDeviceBindingCompatible({ type: 'switch', entityId: 'input_boolean.fixture' }), true);
assert.equal(isDeviceBindingCompatible({ type: 'switch', entityId: 'switch.fixture' }), true);
assert.equal(isDeviceBindingCompatible({ type: 'fan', entityId: 'light.fixture' }), false);
assert.equal(canControlDevice({ type: 'fan', entityId: 'light.fixture' }, client), false, 'old incompatible bindings cannot send commands');
assert.equal(canControlDevice({ type: 'switch', entityId: 'input_boolean.fixture' }, client), true);
for (const type of ['light', 'switch', 'sensor', 'binary_sensor', 'cover', 'fan', 'scene']) {
  assert.equal(isDeviceBindingCompatible({ type, entityId: `${type}.fixture` }), true);
  assert.equal(isDeviceBindingCompatible({ type }), true, 'unbound model type changes remain available');
}
client.getState = () => ({ state: 'unavailable' });
assert.equal(canControlDevice(dev, client), false);
assert.equal(canControlDevice({ type: 'light' }, client), true);
const scene = { type: 'scene', entityId: 'scene.first_run' };
assert.equal(canControlDevice(scene, client), false, 'unavailable scene remains disabled');
client.getState = () => ({ state: 'unknown' });
assert.equal(canControlDevice(scene, client), true, 'never-run scene can execute');
assert.equal(canControlDevice(dev, client), false, 'unknown light remains disabled');
assert.equal(canControlDevice({ ...scene, entityId: 'script.first_run' }, client), false, 'unknown script is not a never-run scene');
client.ready = false;
assert.equal(canControlDevice(scene, client), false, 'never-run scene waits for full sync');
client.ready = true;
client.status = 'disconnected';
assert.equal(canControlDevice(scene, client), false, 'never-run scene cannot bypass offline guard');
client.status = 'connected';
applyHaStateToDevice(dev, { entity_id: 'light.demo', state: 'unavailable' });
assert.equal(dev.on, true);
assert.equal(dev.brightness, 70);
assert.equal(dev.haUnavailable, true);
applyHaEventToDevices([dev], dev.entityId, null);
assert.equal(dev.on, true);
assert.equal(parseFiniteInput('0'), 0);
for (const value of ['', 'not-a-number', 'Infinity']) assert.equal(parseFiniteInput(value), null);
assert.equal(createEntityTransaction({ id: 'x', x: 1 }, { id: 'x', x: 1 + 1e-8 }), null);
assert.equal(createEntityTransaction({ id: 'x', x: 1 }, { id: 'x', x: 0 }).value.x, 1);
console.log('HA capabilities, validated climate/fan/cover services, offline last-state retention and precise transaction input passed');
