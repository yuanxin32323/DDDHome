import { labelSettings } from './device-presentation.js';
import { syncEditorField, commitEditorField, showFieldError } from './editor-drafts.js';

export function createLabelFields(prefix, { getValue, change, enabled }) {
  const group = document.createElement('fieldset'); group.className = 'device-label-fields';
  group.innerHTML = '<legend>标签设置</legend>';
  let currentOwner;
  for (const [key, title] of [['visible', '显示标签'], ['showName', '显示名称'], ['showState', '显示状态'], ['useModelHeight', '自定义高度']]) {
    const label = document.createElement('label'); label.className = 'device-label-setting';
    const input = document.createElement('input'); input.type = 'checkbox'; input.id = `${prefix}-${key}`;
    input.dataset.labelKey = key; label.append(input, document.createTextNode(title)); group.append(label);
    input.addEventListener('change', () => {
      if (!enabled()) return;
      change(labelSettings({ ...getValue(), [key]: input.checked }));
      // Furniture edits keep the current panel alive without a full refresh.
      if (key === 'useModelHeight') sync(currentOwner, true);
    });
  }
  const field = document.createElement('div');
  field.innerHTML = `<div class="field"><label for="${prefix}-offset">顶部上方间距（米）</label><input id="${prefix}-offset" type="number" min="0" max="5" step="0.05">
    <p class="field-hint">从模型顶部起算，无模型时从安装高度起算。</p></div>`;
  group.append(field);
  const offset = field.querySelector('input');
  offset.addEventListener('change', () => {
    if (!enabled() || !getValue()?.useModelHeight) return;
    const value = offset.value.trim() ? Number(offset.value) : NaN;
    if (!Number.isFinite(value) || value < 0 || value > 5) { showFieldError(offset, '请输入 0～5 米的间距'); return; }
    change({ ...labelSettings(getValue()), offsetY: value }); commitEditorField(offset);
  });
  function sync(owner, reset = false) {
    currentOwner = owner;
    const label = labelSettings(getValue());
    for (const input of group.querySelectorAll('[data-label-key]')) input.checked = !!label[input.dataset.labelKey];
    field.hidden = !label.useModelHeight;
    syncEditorField(offset, label.offsetY, owner, reset); group.disabled = !enabled();
  }
  return { element: group, sync };
}
