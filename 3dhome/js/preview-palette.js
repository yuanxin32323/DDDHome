import { state } from './state.js';
import { applyModelPalette } from './scene.js';
import { normalizeModelPalette } from './model-palette.js';
import { scheduleAutoSave } from './floors.js';
import { pushUndo } from './undo.js';

const $ = id => document.getElementById(id);

function bindFinish(name) {
  const picker = $('palette-' + name + '-color');
  const hex = $('palette-' + name + '-hex');
  const slider = $('palette-' + name + '-transparency');
  const output = slider.nextElementSibling;
  let editing = null;

  function update(input, changes) {
    const palette = state.modelPalette;
    const finish = palette[name];
    if (Object.entries(changes).every(([key, value]) => finish[key] === value)) return;
    // Keep all intermediate input events from one drag in one undo step.
    if (editing !== input) pushUndo({ type: 'modelPalette', value: palette });
    editing = input;
    applyModelPalette({ ...palette, [name]: { ...finish, ...changes } });
    scheduleAutoSave();
  }

  function sync() {
    const { color, transparency } = state.modelPalette[name];
    if (editing !== picker) picker.value = color;
    if (editing !== hex) hex.value = color;
    slider.value = transparency;
    output.value = transparency + '%';
    slider.setAttribute('aria-valuetext', output.value);
  }
  for (const input of [picker, hex, slider]) {
    const finish = () => { editing = null; sync(); };
    input.addEventListener('change', finish);
    input.addEventListener('blur', finish);
  }
  picker.addEventListener('input', () => update(picker, { color: picker.value.toUpperCase() }));
  hex.addEventListener('focus', () => hex.select());
  hex.addEventListener('input', () => {
    const value = hex.value.replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(value)) update(hex, { color: '#' + value.toUpperCase() });
  });
  hex.addEventListener('keydown', event => {
    if (event.key === 'Enter') hex.blur();
  });
  slider.addEventListener('input', () => update(slider, { transparency: slider.valueAsNumber }));
  document.addEventListener('model-palette-change', sync);
  sync();
}

export function initPreviewPalette() {
  bindFinish('wall');
  bindFinish('floor');
  $('palette-reset').addEventListener('click', () => {
    const defaults = normalizeModelPalette();
    if (JSON.stringify(state.modelPalette) === JSON.stringify(defaults)) return;
    pushUndo({ type: 'modelPalette', value: state.modelPalette });
    applyModelPalette(defaults);
    scheduleAutoSave();
  });
}
