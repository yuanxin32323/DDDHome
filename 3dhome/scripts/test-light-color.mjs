import assert from 'node:assert/strict';
import test from 'node:test';
import {
  colorPayload, hueFromRgb, lightCapabilities, lightColorService, readLightColor, rgbFromHue,
} from '../js/light-color.js';

const modes = (...supported_color_modes) => ({ supported_color_modes });

test('light modes are advertised capabilities, not HA-converted state attributes', () => {
  const caps = lightCapabilities({ ...modes('onoff', 'onoff', 'unknown'), supported_features: 19,
    brightness: 255, hs_color: [30, 50], rgb_color: [255, 191, 127], color_temp_kelvin: 4000 });
  assert.deepEqual(caps.colorModes, ['onoff']);
  assert.equal(caps.color || caps.brightness || caps.kelvin, false);
  assert.deepEqual(lightCapabilities({ supported_features: 19 }).colorModes, ['brightness', 'color_temp', 'hs']);
  assert.deepEqual(lightCapabilities({ supported_features: -1 }).colorModes, []);
  for (const mode of ['hs', 'xy', 'rgb', 'rgbw', 'rgbww', 'color_temp', 'brightness', 'white']) {
    const caps = lightCapabilities(modes(mode));
    assert.equal(caps.brightness, true);
    assert.equal(caps.color, !['color_temp', 'brightness', 'white'].includes(mode));
    assert.equal(caps.kelvin, mode === 'color_temp');
    assert.equal(caps.white, mode === 'white');
  }
});

test('effect controls require both feature and valid options', () => {
  const attrs = { ...modes('rgb'), effect_list: ['', '  ', 12, 'Rainbow', 'Rainbow', 'Pulse'] };
  assert.deepEqual(lightCapabilities(attrs).effects, []);
  attrs.supported_features = 4;
  assert.deepEqual(lightCapabilities(attrs).effects, ['Rainbow', 'Pulse']);
  assert.deepEqual(lightColorService(attrs, { effect: 'Pulse' }), { effect: 'Pulse' });
  assert.equal(lightColorService(attrs, { effect: 'Unknown' }), null);
});

test('dispatch rejects unsupported modes, malformed values and mixed service fields', () => {
  const all = modes('rgb', 'hs', 'xy', 'rgbw', 'rgbww', 'white', 'color_temp');
  assert.equal(lightColorService(undefined, { color_temp_kelvin: 4000 }), null);
  for (const payload of [
    null, {}, { entity_id: 'light.other' }, { brightness: 50 }, { color_name: 'green' },
    { white: 255, rgb_color: [255, 0, 0] }, { white: 255.2 }, { white: -2 },
    { hs_color: [361, 50] }, { hs_color: [300, NaN] }, { hs_color: [300, 101] },
    { xy_color: [-0.1, 0.5] }, { xy_color: [0.8, 0.8] },
    { rgb_color: [256, 0, 0] }, { rgb_color: [255, '12', 0] }, { rgb_color: [255, 1.5, 0] },
    { rgbw_color: [255, 24, 10] }, { rgbww_color: [1, 2, 3, 4] }, { rgbww_color: [1, 2, 3, 4, -1] },
    { color_temp_kelvin: 1999 }, { color_temp_kelvin: 6501 },
  ]) assert.equal(lightColorService(all, payload), null);
  for (const payload of [
    { hs_color: [360, 100] }, { xy_color: [.3, .32] }, { rgb_color: [255, 128, 0] },
    { rgbw_color: [0, 0, 0, 255] }, { rgbww_color: [0, 0, 0, 255, 50] },
    { color_temp_kelvin: 6500 }, { white: 255 },
  ]) {
    assert.deepEqual(lightColorService(all, payload), payload);
    assert.equal(lightColorService(modes('brightness'), payload), null);
  }
  for (const limits of [{ min_color_temp_kelvin: 2500, max_color_temp_kelvin: 5000 }, { min_mireds: 200, max_mireds: 400 }]) {
    for (const k of [2499, 2500, 5000, 5001]) {
      const data = { color_temp_kelvin: k };
      assert.deepEqual(lightColorService({ ...all, ...limits }, data), k >= 2500 && k <= 5000 ? data : null);
    }
  }
});

test('RGB, RGBW and RGBWW preserve native channels without applying overall brightness twice', () => {
  for (const format of ['rgb', 'rgbw', 'rgbww']) {
    const values = [20, 80, 180, 36, 149].slice(0, format.length);
    const data = { [format + '_color']: [...values] };
    const attrs = { ...modes(format, 'color_temp'), color_mode: format, hs_color: [0, 0], brightness: 2, ...data };
    const model = readLightColor(attrs);
    assert.deepEqual(model.whites, values.slice(3));
    assert.equal(model.tab, format === 'rgb' ? 'color' : 'mix');
    assert.deepEqual(colorPayload(model), data);
    model.rgb[0] = 33;
    assert.deepEqual(colorPayload(model), { [format + '_color']: [33, ...values.slice(1)] });
    assert.deepEqual(colorPayload({ ...model, tab: 'color' }),
      { [format + '_color']: [33, 80, 180, 0, 0].slice(0, format.length) });
    assert.deepEqual(data[format + '_color'], values);
    const white = readLightColor({ ...attrs, color_mode: 'color_temp' });
    assert.equal(white.tab, 'white');
    assert.deepEqual(white.whites, []);
  }
});

test('HS and XY stay in their declared format, including color wheel endpoints', () => {
  const hs = readLightColor({ ...modes('hs'), color_mode: 'hs', hs_color: [151.4, 83.9] });
  assert.deepEqual(colorPayload(hs), { hs_color: [151, 84] });
  assert.deepEqual(rgbFromHue(360, 100), [255, 0, 0]);
  assert.deepEqual(hueFromRgb([100, 100, 100], 218), [218, 0]);
  for (const hue of [0, 60, 120, 180, 240, 300]) {
    const rgb = rgbFromHue(hue, 100);
    assert.deepEqual(hueFromRgb(rgb), [hue, 100]);
    const xy = colorPayload({ format: 'xy', rgb });
    assert.deepEqual(lightColorService(modes('xy'), xy), xy);
    const back = readLightColor({ ...modes('xy'), color_mode: 'xy', ...xy });
    assert.ok(back.rgb.every((channel, i) => Math.abs(channel - rgb[i]) <= 1));
  }
});
