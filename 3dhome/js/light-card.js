import { colorPayload, hueFromRgb, lightColorService, readLightColor, rgbFromHue } from './light-color.js';

const cards = new WeakMap();
const modeNames = { white: '白光', color: '彩光', mix: '混光' };
const palette = [
  [6, '珊瑚红'], [30, '橘黄'], [58, '柠檬黄'], [151, '薄荷绿'],
  [198, '天空蓝'], [238, '深蓝'], [273, '紫罗兰'], [330, '玫瑰粉'],
];
const channels = {
  r: ['R · 红色', '#ef8980'], g: ['G · 绿色', '#7adec0'], b: ['B · 蓝色', '#85b8f9'],
  w: ['白光', '#e8e8e8'], cw: ['冷白', '#a9dcfa'], ww: ['暖白', '#efc08f'],
};
const hueIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 12.7C24 2 9-2 3.8 6.8S6.4 23 13.6 21c5.4-1-3.5-6 3-6q4 0 5-2.3ZM7 10h.6m3-4h.6m4.5 1.1h.6M7.3 15h.6"/></svg>';
const dropIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c-3 5-7 9-7 13a7 7 0 1 0 14 0c0-4-4-8-7-13Zm-3 13q0 2 2 3"/></svg>';
const ticks = '<span class="light-ticks">' + '<i></i>'.repeat(21) + '</span>';

function range(key, text, max, { icon = '', suffix = '', tint = '', prefix = '' } = {}) {
  const id = 'light-' + prefix + key;
  return `<div class="light-field" data-color-field="${key}" style="--tint:${tint}">
    <label for="${id}">${icon}${text}</label>
    <span class="light-value"><output for="${id}"></output>${suffix}</span>
    <div class="light-track"><span class="light-strip" aria-hidden="true">${key === 'hue' ? ticks : ''}</span>
      <i aria-hidden="true"></i>
      <input id="${id}" type="range" min="0" max="${max}" step="1" data-channel="${key}" aria-label="${text}">
    </div>
  </div>`;
}

// Group controls use the same rails and palette, but not the raw channels of
// a single lamp. Prefix IDs so both cards can stay mounted in the dock.
export function installColorRails(column, root, prefix = '', whiteKeys = []) {
  column.innerHTML = range('hue', '色相', 360, { icon: hueIcon, suffix: '°', prefix });
  root.innerHTML = range('saturation', '饱和度', 100, { icon: dropIcon, suffix: '%', prefix }) +
    '<div class="light-swatches" role="group" aria-label="常用灯色">' +
    palette.map(([hue, name]) => `<button type="button" aria-label="${name}" data-hue="${hue}" style="--hue:${hue}"></button>`).join('') +
    '</div><div class="light-whites">' + whiteKeys.map(key =>
      range(key, channels[key][0], 255, { tint: channels[key][1], prefix: 'mix-' })).join('') + '</div>';
}

function createControls(ctx) {
  const { modes, column, root, details, caps, channelKeys } = ctx;
  const options = caps.color ? ['color'] : [];
  if (caps.color && (caps.kelvin || caps.white)) options.unshift('white');
  if (caps.rgbw || caps.rgbww) options.push('mix');
  modes.hidden = options.length < 2;
  modes.innerHTML = options.map(mode => `<button type="button" data-light-mode="${mode}">${modeNames[mode]}</button>`).join('');
  if (caps.color) installColorRails(column, root, '', channelKeys.slice(3));
  if (channelKeys.length) {
    details.innerHTML = '<div class="light-sample"><i></i>RGB 色值<strong></strong></div>' +
      channelKeys.map(key => range(key, channels[key][0], 255, { tint: channels[key][1] })).join('');
  }
  if (caps.effects.length) {
    const label = document.createElement('label');
    label.textContent = '灯效';
    label.className = 'light-effects';
    const select = document.createElement('select');
    select.id = 'light-effect';
    select.setAttribute('aria-label', '灯效');
    select.append(new Option('选择灯效', ''), ...caps.effects.map(name => new Option(name, name)));
    select.options[0].disabled = true;
    label.append(select);
    details.append(label);
  }
  details.hidden = !details.childElementCount;

  // The containers live in different parts of the panel. Bind once per
  // entity/feature set rather than on every HA refresh or brightness input.
  for (const part of [modes, column, root, details]) {
    for (const input of part.querySelectorAll('input')) {
      input.addEventListener('input', () => {
        ctx.draft = input;
        edit(ctx, input);
      });
      input.addEventListener('change', () => {
        ctx.draft = null;
        edit(ctx, input);
        commit(ctx, colorPayload(ctx.model));
      });
      input.addEventListener('blur', () => { if (ctx.draft === input) ctx.draft = null; });
    }
  }
  for (const button of modes.querySelectorAll('button')) {
    button.addEventListener('click', () => selectTab(ctx, button.dataset.lightMode));
  }
  for (const button of root.querySelectorAll('[data-hue]')) {
    button.addEventListener('click', () => {
      const color = ctx.model;
      color.hue = Number(button.dataset.hue);
      color.saturation = Math.max(color.saturation, 65);
      color.rgb = rgbFromHue(color.hue, color.saturation);
      commit(ctx, colorPayload(color));
    });
  }
  const effect = details.querySelector('#light-effect');
  effect?.addEventListener('change', () => {
    ctx.model.effect = effect.value;
    commit(ctx, { effect: effect.value });
  });
}

function paint(ctx) {
  if (cards.get(ctx.root) !== ctx) return;
  const { modes, root, column, details, model, channelKeys, enabled } = ctx;
  const active = ctx.caps.color && model.tab !== 'white';
  root.closest('.panel-body')?.classList.toggle('light-color-active', active);
  root.hidden = column.hidden = !active;
  if (active) {
    root.style.setProperty('--selected-hue', model.hue);
    root.querySelector('.light-whites').hidden = model.tab !== 'mix';
  }
  const values = [...model.rgb, ...model.whites];
  if (channelKeys.length) {
    const hex = '#' + model.rgb.map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
    details.querySelector('.light-sample i').style.backgroundColor = hex;
    details.querySelector('.light-sample strong').textContent = hex;
  }
  for (const part of [modes, column, root, details]) {
    for (const control of part.querySelectorAll('input, select, button')) control.disabled = !enabled;
    for (const input of part.querySelectorAll('input')) {
      const key = input.dataset.channel;
      const n = model[key] ?? values[channelKeys.indexOf(key)] ?? 0;
      if (input.valueAsNumber !== n) input.value = n;
      const field = input.closest('.light-field');
      field.querySelector('output').textContent = n;
      field.style.setProperty('--ratio', n / Number(input.max));
    }
  }
  for (const button of modes.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.lightMode === model.tab));
  }
  for (const button of root.querySelectorAll('[data-hue]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.hue) === model.hue && model.saturation > 0));
  }
  const effect = details.querySelector('select');
  if (effect) {
    const supported = ctx.caps.effects.includes(model.effect);
    effect.options[0].textContent = (!supported && model.effect) || '选择灯效';
    effect.value = supported ? model.effect : '';
  }
}

function edit(ctx, input) {
  if (!ctx.enabled || cards.get(ctx.root) !== ctx) return;
  const { model, channelKeys } = ctx;
  const key = input.dataset.channel, value = input.valueAsNumber;
  if (key === 'hue' || key === 'saturation') {
    if (model.tab === 'white') model.tab = 'color';
    model[key] = value;
    if (key === 'hue' && !model.saturation) model.saturation = 100;
    model.rgb = rgbFromHue(model.hue, model.saturation, Math.max(...model.rgb) || 255);
  } else {
    const index = channelKeys.indexOf(key);
    model.format = ctx.rawFormat;
    if (index < 3) {
      model.rgb[index] = value;
      [model.hue, model.saturation] = hueFromRgb(model.rgb, model.hue);
      if (model.tab === 'white') model.tab = 'color';
    } else {
      model.whites[index - 3] = value;
      model.tab = 'mix';
    }
  }
  paint(ctx);
}

function selectTab(ctx, tab) {
  const { model, attrs, caps, dev } = ctx;
  if (tab === model.tab) return;
  model.tab = tab;
  if (tab === 'white') {
    const kelvin = attrs.color_temp_kelvin || (attrs.color_temp && 1e6 / attrs.color_temp) || dev.kelvin || 4000;
    const value = Math.max(caps.minKelvin, Math.min(caps.maxKelvin, Math.round(kelvin)));
    commit(ctx, caps.kelvin ? { color_temp_kelvin: value } : { white: attrs.brightness || 255 });
  } else {
    if (tab === 'color') model.whites.fill(0);
    if (tab === 'mix') {
      model.format = ctx.rawFormat;
      // Opening the mixer with all white channels at zero does not change
      // the lamp; wait for the user to choose the desired white intensity.
      if (!model.whites.some(Boolean)) return paint(ctx);
    }
    commit(ctx, colorPayload(model));
  }
}

async function commit(ctx, payload) {
  if (cards.get(ctx.root) !== ctx || !ctx.enabled) return;
  const data = lightColorService(ctx.attrs, payload);
  const token = ++ctx.sequence;
  const next = structuredClone(ctx.model);
  paint(ctx);
  let ok = false;
  try { ok = data && await ctx.submit(data); }
  catch { /* Restore the last confirmed color when dispatch fails. */ }
  if (cards.get(ctx.root) !== ctx || ctx.sequence !== token) return;
  if (ok) ctx.confirmed = next;
  else {
    ctx.model = structuredClone(ctx.confirmed);
    paint(ctx);
  }
}

export function clearLightCard(root) {
  const ctx = cards.get(root);
  if (!ctx) return;
  for (const part of [ctx.root, ctx.column, ctx.details, ctx.modes]) {
    part.replaceChildren();
    part.hidden = true;
  }
  root.closest('.panel-body')?.classList.remove('light-color-active');
  cards.delete(root);
}

export function renderLightCard(options) {
  const { root, dev, caps, enabled } = options;
  const attrs = options.attrs || {};
  const key = JSON.stringify([dev.id, dev.entityId, caps.colorModes, caps.effects]);
  let ctx = cards.get(root);
  if (ctx?.key !== key) {
    clearLightCard(root);
    const rawFormat = caps.rgbww ? 'rgbww' : caps.rgbw ? 'rgbw' : caps.colorModes.includes('rgb') ? 'rgb' : '';
    const channelKeys = rawFormat ? ['r', 'g', 'b'] : [];
    if (caps.rgbww) channelKeys.push('cw', 'ww');
    else if (caps.rgbw) channelKeys.push('w');
    ctx = { ...options, key, rawFormat, channelKeys, sequence: 0 };
    cards.set(root, ctx);
    createControls(ctx);
  }
  const signature = JSON.stringify([enabled, attrs.color_mode, attrs.hs_color, attrs.xy_color, attrs.rgb_color,
    attrs.rgbw_color, attrs.rgbww_color, attrs.effect]);
  Object.assign(ctx, options, { attrs });
  if (ctx.signature !== signature) {
    const next = readLightColor(attrs, caps);
    // HA may omit the inactive color while showing a white temperature.
    // Keep the last palette for this entity only.
    if (ctx.model && next.tab === 'white') {
      Object.assign(next, { rgb: ctx.model.rgb, whites: ctx.model.whites, hue: ctx.model.hue, saturation: ctx.model.saturation });
    }
    if (ctx.channelKeys.length > 3 && !next.whites.length) next.whites = Array(ctx.channelKeys.length - 3).fill(0);
    // Keep the mixer open when HA confirms both white channels at zero.
    if (ctx.model?.tab === 'mix' && next.tab === 'color' && next.format === ctx.rawFormat) next.tab = 'mix';
    ctx.sequence++;
    ctx.signature = signature;
    ctx.confirmed = structuredClone(next);
    ctx.model = next;
    // During a drag, merge the draft channel into the newest HA values.
    // A later rejection will still restore the actual remote state.
    if (!enabled) ctx.draft = null;
    if (ctx.draft) return edit(ctx, ctx.draft);
  }
  paint(ctx);
}
