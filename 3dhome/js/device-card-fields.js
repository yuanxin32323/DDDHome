import { HVAC_MODE_NAMES } from './device-presentation.js';

const paths = {
  temperature: 'M9 14V5a3 3 0 1 1 6 0v9a5 5 0 1 1-6 0M12 8v10m5-12h2m-2 4h2',
  brightness: 'M7 12a5 5 0 1 1 10 0 5 5 0 1 1-10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  humidity: 'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13ZM8 15q0 3 3 3',
  fan: 'M2 8h10a3 3 0 1 0-3-3M4 12h15a2.5 2.5 0 1 0-2.5-2.5M7 16h7a3 3 0 1 1-3 3',
  cover: 'M2 3h20M4 3v18h5l-2-8q3-4 3-10m10 0v18h-5l2-8q-3-4-3-10M4 13h3m10 0h3',
  tiltPosition: 'M3 4h18M3 9h18M3 14h18M3 19h18M6 2v19M18 2v19',
  heat: 'M3 18h18M5 21h14M7 14c-4-4 4-7 0-12m5 12c-4-4 4-7 0-12m5 12c-4-4 4-7 0-12',
  cool: 'M12 1v22M9 3l3 3 3-3M9 21l3-3 3 3M2 6l20 12M2 18 22 6M2 10l4-2-1-4m14 16-1-4 4-2M2 14l4 2-1 4m14-16-1 4 4 2',
  auto: 'M3 10a9 9 0 0 1 16-3l2 2V3m0 6h-6m6 5a9 9 0 0 1-16 3l-2-2v6m0-6h6',
  home: 'M2 11 12 2l10 9v10H2ZM9 21v-7h6v7',
  sleep: 'M20 15A9 9 0 0 1 9 4 9 9 0 1 0 20 15Z',
  settings: 'M2 5h4m4 0h12M2 12h12m4 0h4M2 19h6m4 0h10M6 3h4v4H6Zm8 7h4v4h-4Zm-6 7h4v4H8Z',
  off: 'M12 2v9M7 5a9 9 0 1 0 10 0',
};
export function icon(key) {
  const path = paths[({ dry: 'humidity', fan_only: 'fan', heat_cool: 'auto' })[key] || key] || paths.settings;
  return `<svg class="card-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}

// Use the browser's native range for pointer, touch, keyboard and accessibility.
// The marker is decorative; its travel follows the thumb's actual axis.
export function wrapRail(input) {
  const gauge = document.createElement('div');
  gauge.className = 'card-gauge';
  gauge.innerHTML = '<span class="card-ticks" aria-hidden="true">' + '<i></i>'.repeat(21) + '</span><i aria-hidden="true"></i>';
  input.before(gauge);
  gauge.append(input);
  input.addEventListener('input', () => paintRail(input));
  return gauge;
}

function paintRail(input) {
  const gauge = input.parentElement;
  const ratio = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
  gauge.style.setProperty('--ratio', String(ratio || 0));
}

const choiceNames = {
  ...HVAC_MODE_NAMES, forward: '正转', reverse: '反转', on: '开启', low: '低速', medium: '中速', high: '高速',
  quiet: '静音', turbo: '强劲', boost: '强劲', eco: '节能', comfort: '舒适', sleep: '睡眠', normal: '标准',
  away: '离家', home: '居家', none: '无', vertical: '上下', horizontal: '左右', both: '全向',
};
const choiceName = value => Object.hasOwn(choiceNames, value) ? choiceNames[value] : value;
const actionNames = { heating: '加热中', cooling: '制冷中', idle: '待机', off: '已关闭', fan: '送风中',
  drying: '除湿中', preheating: '预热中', defrosting: '除霜中' };

function field(parent, label, tag = 'label') {
  const row = document.createElement(tag);
  row.className = 'card-field';
  const title = document.createElement('span');
  title.textContent = label;
  row.append(title);
  parent.append(row);
  return row;
}

function select(parent, key, label, items, placeholder = '请选择') {
  const row = field(parent, label);
  const input = document.createElement('select');
  input.dataset.cardField = key;
  input.setAttribute('aria-label', label);
  input.append(new Option(placeholder, ''), ...items.map(name => new Option(choiceName(name), name)));
  input.options[0].disabled = key !== 'coverSpeed';
  row.append(input);
  return input;
}

export function slider(parent, key, label, min, max, step, unit, vertical = false, choices) {
  const row = field(parent, label, 'div');
  row.classList.add(vertical ? 'card-column' : 'card-linear');
  const glyph = { brightness: 'brightness', position: 'cover', speed: 'fan' }[key];
  row.firstChild.insertAdjacentHTML('afterbegin', icon(glyph || (choices ? 'fan' : vertical ? 'temperature' : key)));
  const value = document.createElement('output');
  value.className = 'card-number';
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min, max, step });
  input.dataset.cardField = key;
  input.setAttribute('aria-label', label);
  row.append(value, input);
  wrapRail(input);
  input.paint = current => {
    paintRail(input);
    const text = current == null ? '—' : choices ? choiceName(current) : String(current);
    value.textContent = text;
    const suffix = document.createElement('small');
    suffix.textContent = unit;
    value.append(suffix);
    input.setAttribute('aria-valuetext', text + unit);
  };
  input.addEventListener('input', () => input.paint(choices ? choices[input.valueAsNumber] : input.valueAsNumber));
  return input;
}

// Rebuild only for a new entity or a different set of capabilities. In
// particular, unrelated HA updates must not detach an active thumb or select.
function build(ctx) {
  const { caps, panel, dev, rails, main, extras, mode, choices, power } = ctx;
  // Reuse the original numeric input as the target rail's readout. Return
  // it before rebuilding so a feature change never discards its listeners.
  const stepper = panel.querySelector('.card-stepper');
  const temperatureRow = stepper.parentElement;
  const climate = panel.querySelector('#device-climate-controls, #furniture-climate-controls');
  if (rails.contains(temperatureRow)) climate.append(temperatureRow);
  for (const root of [rails, main, extras, choices]) root.replaceChildren();
  const isClimate = dev.type === 'climate';
  const needsPower = !caps.power || isClimate && panel.id === 'furniture-control-panel';
  ctx.hidePower = !needsPower || !(caps.turnOn || caps.turnOff);
  power.onclick = () => commit(ctx, 'power', !ctx.dev.on);
  if (isClimate) {
    const target = (key, name) => slider(rails, key, name, caps.min, caps.max, caps.step, caps.unit, true);
    if (caps.temperatureRange) {
      target('low', '温度下限');
      target('high', '温度上限');
    } else if (caps.temperature) {
      const rail = target('temperature', '设定温度');
      const column = rail.closest('.card-column');
      column.firstElementChild.append(' · ' + caps.unit);
      column.querySelector('output').replaceWith(temperatureRow);
      rail.addEventListener('input', () => { stepper.querySelector('input').value = rail.value; });
    }
    if (caps.temperature && caps.fanModes.length > 1 && caps.fanModes.every(option => choiceName(option).length <= 6)) {
      slider(rails, 'fanMode', '风速', 0, caps.fanModes.length - 1, 1, '', true, caps.fanModes);
    } else {
      if (caps.temperature) {
        const info = document.createElement('div');
        info.className = 'card-ambient';
        rails.append(info);
      }
      if (caps.fanModes.length) select(main, 'fanMode', '风速', caps.fanModes);
    }
    if (caps.humidity) slider(caps.temperature || caps.temperatureRange ? extras : main,
      'humidity', '目标湿度', caps.minHumidity, caps.maxHumidity, caps.humidityStep, '%');
    const modes = caps.hvacModes.filter(value => !caps.power || value !== 'off');
    if (modes.length > 1 && modes.length <= 6) {
      for (const name of modes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.hvacMode = name;
        button.innerHTML = icon(name);
        button.append(choiceName(name));
        button.addEventListener('click', () => {
          if (mode.disabled || !mode.isConnected) return;
          mode.value = name;
          mode.dispatchEvent(new Event('change', { bubbles: true }));
        });
        choices.append(button);
      }
    }
    if (caps.swingModes.length) select(extras, 'swingMode', '上下扫风', caps.swingModes);
    if (caps.swingHorizontalModes.length) select(extras, 'swingHorizontalMode', '左右扫风', caps.swingHorizontalModes);
  }
  // Media players expose mute beside the shared volume rail. Volume itself is
  // the panel's brightness slider, so it needs no extra field here.
  if (caps.mute) {
    const row = field(main, '静音');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.cardField = 'muted';
    input.setAttribute('aria-label', '静音');
    row.append(input);
  }
  if (caps.presetModes?.length) select(main, 'presetMode', '预设模式', caps.presetModes);
  if (caps.oscillate) {
    const row = field(main, '摇头');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.cardField = 'oscillate';
    input.setAttribute('aria-label', '摇头');
    row.append(input);
  }
  if (caps.direction) select(extras, 'direction', '旋转方向', ['forward', 'reverse']);
  if (caps.tiltPosition) slider(main, 'tiltPosition', '叶片开度', 0, 100, 1, '%');
  if (caps.tiltOpen || caps.tiltClose || caps.tiltStop) {
    const row = field(main, '叶片', 'div');
    for (const [key, label] of [['tiltOpen', '全开'], ['tiltStop', '停止'], ['tiltClose', '全关']]) {
      if (!caps[key]) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tilt = key;
      button.textContent = label;
      button.setAttribute('aria-label', '叶片' + label);
      button.addEventListener('click', () => commit(ctx, key));
      row.append(button);
    }
  }
  if (caps.coverSpeeds?.length && (caps.open || caps.close || caps.position)) {
    select(extras, 'coverSpeed', '开合速度', caps.coverSpeeds, '设备默认');
  }
  for (const input of panel.querySelectorAll('[data-card-field]')) {
    const key = input.dataset.cardField;
    ctx.fields[key] = input;
    if (input.type === 'range') {
      input.addEventListener('input', () => { ctx.dragging = key; });
      input.addEventListener('pointercancel', () => { ctx.dragging = null; syncFields(ctx); });
    }
    if (key !== 'coverSpeed') input.addEventListener('change', () => {
      ctx.dragging = null;
      change(ctx, key, input);
    });
  }
}

function change(ctx, key, input) {
  if (input.disabled || !input.isConnected || contexts.get(ctx.panel) !== ctx) return;
  if (key === 'temperature') {
    const target = ctx.panel.querySelector('.card-stepper input');
    if (target.disabled) return;
    target.value = input.value;
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (key === 'low' || key === 'high') {
    const { low, high } = ctx.fields;
    // When the integration omits one target, the slider's browser default
    // isn't an HA setpoint. Wait until both bounds are known before writing.
    const otherKey = key === 'low' ? 'high' : 'low';
    if (ctx.values[otherKey] == null) {
      ctx.values[key] = input.valueAsNumber;
      return;
    }
    // Adjust both bounds together if the user crosses the other thumb.
    if (low.valueAsNumber > high.valueAsNumber) {
      const other = ctx.fields[otherKey];
      other.value = input.value;
      other.paint(other.valueAsNumber);
    }
    return commit(ctx, 'temperatureRange', { low: low.valueAsNumber, high: high.valueAsNumber });
  }
  const value = input.type === 'checkbox' ? input.checked : input.type !== 'range' ? input.value
    : key === 'fanMode' ? ctx.caps.fanModes[input.valueAsNumber] : input.valueAsNumber;
  commit(ctx, key, value);
}

async function commit(ctx, key, value) {
  if (contexts.get(ctx.panel) !== ctx || !ctx.enabled) return;
  const version = (ctx.versions[key] || 0) + 1;
  ctx.versions[key] = version;
  const ok = await ctx.submit(key, value);
  if (contexts.get(ctx.panel) !== ctx || ctx.versions[key] !== version) return;
  if (!ok) return syncFields(ctx);
  // Retain the last acknowledged change across unrelated UI updates, but
  // always prefer a newer HA state event, including a device-side correction.
  if (key === 'temperatureRange') Object.assign(ctx.values, value);
  else ctx.values[key] = value;
}

function syncFields(ctx) {
  const { fields, values, caps, dev, enabled, power } = ctx;
  for (const [key, input] of Object.entries(fields)) {
    input.disabled = !enabled;
    if (key === 'coverSpeed' || enabled && ctx.dragging === key) continue;
    const value = values[key];
    if (input.type === 'range') {
      const n = key === 'fanMode' ? caps.fanModes.indexOf(value) : value;
      const unknown = !Number.isFinite(n) || n < Number(input.min) || n > Number(input.max);
      input.value = unknown ? input.min : n;
      input.paint(unknown ? null : value);
    } else if (input.type === 'checkbox') {
      input.checked = value === true;
      input.indeterminate = value == null;
    } else input.value = value ?? '';
  }
  power.textContent = dev.on ? '关闭' : '开启';
  power.disabled = !enabled || !(dev.on ? caps.turnOff : caps.turnOn);
  power.hidden = ctx.hidePower || !(dev.on ? caps.turnOff : caps.turnOn);
  for (const button of ctx.panel.querySelectorAll('[data-tilt],[data-hvac-mode]')) {
    button.disabled = !enabled;
    if (button.dataset.hvacMode) button.setAttribute('aria-pressed', String(button.dataset.hvacMode === dev.hvacMode));
  }
}

function ambient(ctx, attrs) {
  const { readouts, rails, caps, dev } = ctx;
  const side = rails.querySelector('.card-ambient');
  const parent = side || readouts;
  readouts.replaceChildren();
  if (side) side.replaceChildren();
  const reading = (glyph, title, value, unit) => {
    if (!Number.isFinite(value)) return;
    const item = document.createElement('div');
    item.innerHTML = icon(glyph);
    const number = document.createElement('strong');
    number.textContent = value + unit;
    item.append(title, number);
    parent.append(item);
  };
  reading('temperature', '室温', attrs.current_temperature, caps.unit);
  reading('humidity', '湿度', attrs.current_humidity, '%');
  const action = dev.on ? attrs.hvac_action : 'off';
  if (action || side) {
    const status = document.createElement('span');
    const text = actionNames[action] || action || choiceName(dev.hvacMode) || '';
    if (side) status.innerHTML = icon(action === 'heating' ? 'heat' : dev.hvacMode);
    status.append(text);
    parent.append(status);
  }
}

const contexts = new WeakMap();
export function renderCardFields(panel, dev, caps, attrs, enabled, submit) {
  let ctx = contexts.get(panel);
  const signature = JSON.stringify([dev.id, dev.entityId, dev.type, caps]);
  if (ctx?.signature !== signature) {
    const el = name => panel.querySelector(name);
    ctx = { panel, signature, dev, caps, fields: {}, versions: {}, rails: el('.card-climate-tracks'),
      main: el('.card-main-fields'), extras: el('.card-extra-fields'), choices: el('.card-hvac-choices'),
      readouts: el('.card-readouts'), power: el('.card-power-action'),
      mode: el('#device-climate-mode, #furniture-climate-mode') };
    contexts.set(panel, ctx);
    build(ctx);
  }
  if (ctx.attrs !== attrs || ctx.enabled !== enabled) {
    ctx.values = { low: attrs.target_temp_low, high: attrs.target_temp_high, fanMode: attrs.fan_mode,
      presetMode: attrs.preset_mode, swingMode: attrs.swing_mode, swingHorizontalMode: attrs.swing_horizontal_mode,
      humidity: attrs.humidity, direction: attrs.direction, oscillate: attrs.oscillating, tiltPosition: attrs.current_tilt_position,
      // HA media_player attributes are the source of truth for mute state.
      muted: attrs.is_volume_muted ?? null };
    for (const key of Object.keys(ctx.versions)) ctx.versions[key]++;
  }
  Object.assign(ctx, { enabled, attrs, dev, submit });
  if (!enabled) ctx.dragging = null;
  ctx.values.temperature = dev.temperature;
  if (dev.type === 'climate') ambient(ctx, attrs);
  else ctx.readouts.replaceChildren();
  syncFields(ctx);
}
