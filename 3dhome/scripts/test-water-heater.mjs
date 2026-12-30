import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceCapabilities, extraService, isDeviceBindingCompatible } from '../js/device-capabilities.js';
import { applyHaStateToDevice } from '../js/ha-client.js';
import { deviceBindingDomains } from '../js/device-presentation.js';

const id = 'water_heater.tank';
const entity = { entity_id: id, state: 'eco', attributes: { temperature_unit: '°C', temperature: 48,
  target_temp_step: .5, min_temp: 35, max_temp: 65, current_temperature: 40, supported_features: 9 } };

test('heater controls use only live water_heater capabilities, never modes or switch metadata', () => {
  for (const modelId of ['gas-water-heater-white', 'electric-water-heater-white', 'vertical-water-heater-white']) {
    const dev = { type: 'switch', modelId, entityId: id };
    assert.deepEqual(deviceBindingDomains(dev), ['water_heater','switch','input_boolean']);
    applyHaStateToDevice(dev, entity);
    assert.equal(dev.on, true);
    assert.equal(dev.temperature, 48);
    const call = (key, value, attrs = {}) => extraService(dev,
      { ...entity, attributes: { ...entity.attributes, ...attrs } }, key, value);
    assert.deepEqual(call('temperature', 48.5), { domain: 'water_heater', service: 'set_temperature', data: { temperature: 48.5 } });
    for (const n of [34, 65.5, 48.1, NaN, Infinity, '48']) assert.equal(call('temperature', n), null);
    for (const on of [true, false]) {
      assert.deepEqual(call('power', on), { domain: 'water_heater', service: on ? 'turn_on' : 'turn_off', data: {} });
      assert.equal(call('power', on, { supported_features: 1 }), null);
    }
    assert.equal(call('temperature', 48, { supported_features: 8 }), null);
    assert.equal(call('temperature', 48, { min_temp: undefined }), null);
    assert.equal(call('hvacMode', 'gas'), null);
    assert.equal(extraService(dev, { ...entity, state: 'unavailable' }, 'temperature', 48), null);
    assert.equal(extraService(dev, { ...entity, entity_id: 'water_heater.other' }, 'power', true), null);
    assert.equal(isDeviceBindingCompatible({ ...dev, modelId: 'smart-plug-white' }), false);
    for (const entityId of ['switch.relay', 'input_boolean.relay']) {
      assert.equal(deviceCapabilities({ ...dev, entityId }, { ...entity, entity_id: entityId }).temperature, false);
    }
  }
});
