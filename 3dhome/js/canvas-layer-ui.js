import { state } from './state.js';
import { canvasLayers, FREEZE_GROUPS, isKindVisible, setCanvasLayer, setKindFrozen, setKindVisible } from './canvas-layers.js';
import { getActiveFloorMeta, isFloorSceneReady } from './floors.js';
import { syncFreezeControls, unfreezeAll } from './freeze-layers.js';
import { DEVICE_LAYERS } from './device-organization.js';

const categories = { ...FREEZE_GROUPS, labels: '标签' };

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function createLabelToggle() {
  const captions = document.createElement('button');
  captions.id = 'editor-label-toggle';
  captions.type = 'button';
  captions.innerHTML = '辅助标注<span>精简</span>';
  captions.setAttribute('aria-label', '完整显示辅助标注');
  captions.setAttribute('aria-pressed', 'false');
  captions.title = '切换精简或完整标注，不改变标签的显示和冻结';
  document.body.classList.add('quiet-labels');
  captions.addEventListener('click', () => {
    const quiet = document.body.classList.toggle('quiet-labels');
    captions.setAttribute('aria-pressed', String(!quiet));
    captions.querySelector('span').textContent = quiet ? '精简' : '完整';
    document.dispatchEvent(new Event('workspacelayoutchange'));
  });
  return captions;
}

function createLayerRow(kind, name) {
  const row = document.createElement('div');
  row.className = 'canvas-layer-row';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', name);
  row.innerHTML = `
    <strong>${name}</strong>
    <label><input type="checkbox" data-layer="${kind}" data-setting="visible" aria-label="显示${name}">显示</label>
    <label><input type="checkbox" data-freeze="${kind}" aria-label="冻结${name}">冻结</label>`;
  if (kind === 'labels') Object.assign(row.querySelector('[data-freeze]').dataset, { layer: kind, setting: 'locked' });
  return row;
}

export function initCanvasLayerUi(before) {
  const menu = document.createElement('details');
  menu.id = 'editor-freeze-menu';
  menu.innerHTML = `
    <summary id="editor-layers-toggle" aria-controls="editor-layer-menu">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/></svg>
      图层<b hidden></b>
    </summary>
    <section id="editor-layer-menu" aria-label="编辑画布图层" class="thin-scroll">
      <div class="canvas-layer-heading">
        <strong></strong><span>仅编辑时生效</span>
        <button type="button" aria-label="关闭图层">关闭</button>
      </div>
      <div class="canvas-layer-footer">
        <div aria-live="polite"><strong></strong><p></p></div>
        <button type="button" id="editor-unfreeze-all">全部解冻</button>
      </div>
    </section>`;
  const trigger = menu.querySelector('summary');
  const count = trigger.querySelector('b');
  const panel = menu.querySelector('#editor-layer-menu');
  const heading = panel.querySelector('.canvas-layer-heading');
  const footer = panel.querySelector('.canvas-layer-footer');
  const reset = footer.querySelector('button');
  for (const [kind, name] of Object.entries(categories)) footer.before(createLayerRow(kind, name));
  const filter=document.createElement('select');
  filter.id='editor-device-filter';
  filter.setAttribute('aria-label','编辑画布设备类别');
  filter.add(new Option('显示全部设备',''));
  for (const layer of DEVICE_LAYERS) filter.add(new Option('只显示 · '+layer.name,layer.id));
  filter.onchange=()=>{ if (isFloorSceneReady()) setCanvasLayer('models',{filter:filter.value}); };
  const focus = document.createElement('button');
  focus.id = 'editor-task-focus';
  focus.type = 'button';
  focus.title = '根据编辑任务精简标注，不更改图层显示和冻结设置';
  function setFocus(enabled) {
    focus.setAttribute('aria-pressed', String(enabled));
    focus.textContent = enabled ? '自动精简' : '按原图层显示';
  }
  setFocus(true);
  focus.onclick = () => {
    setFocus(focus.getAttribute('aria-pressed') !== 'true');
    document.dispatchEvent(new Event('editor-focus-change'));
  };
  document.addEventListener('device-edit-mode-change', () => { if (!state.editMode) setFocus(true); });
  footer.before(filter, createLabelToggle(), focus);
  const switches = panel.querySelectorAll('[data-setting="visible"]');
  before.before(menu);

  function positionPanel() {
    if (!menu.open) return;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0;
    const width = viewport?.width || innerWidth;
    const rect = trigger.getBoundingClientRect();
    panel.style.maxWidth = `${width - 16}px`;
    const x = rect.left + (rect.width - panel.offsetWidth) / 2;
    panel.style.left = `${Math.max(left + 8, Math.min(x, left + width - panel.offsetWidth - 8))}px`;
  }

  function sync() {
    const ready = state.editMode && isFloorSceneReady();
    if (!ready) menu.open = false;
    trigger.inert = !ready;
    trigger.setAttribute('aria-disabled', String(!ready));
    trigger.setAttribute('aria-expanded', String(menu.open));

    const total = syncFreezeControls(panel);
    reset.disabled = !total;
    count.hidden = !total;
    setText(count, String(total));
    const summary = total ? `已冻结 ${total} 类` : '未冻结任何类别';
    trigger.title = total ? '图层 · ' + summary : '图层 · 显示与冻结';
    trigger.setAttribute('aria-label', total ? '图层，' + summary : '图层');
    if (!ready) return;

    const layers = canvasLayers();
    filter.value=layers.models.filter || '';
    trigger.classList.toggle('filtered',!!filter.value);
    for (const field of switches) field.checked = isKindVisible(field.dataset.layer);
    setText(heading.querySelector('strong'), '图层 · ' + (getActiveFloorMeta()?.name || '当前楼层'));
    setText(footer.querySelector('strong'), summary);
    setText(footer.querySelector('p'), '冻结的对象不可选。仅冻结标签仍可点选设备。');
    positionPanel();
  }

  panel.addEventListener('change', ({ target }) => {
    if (target.type !== 'checkbox') return;
    if (!isFloorSceneReady()) return sync();
    if (target.dataset.freeze) setKindFrozen(target.dataset.freeze, target.checked);
    else setKindVisible(target.dataset.layer, target.checked);
  });
  reset.addEventListener('click', unfreezeAll);
  heading.querySelector('button').addEventListener('click', () => {
    menu.open = false;
    trigger.focus({ preventScroll: true });
  });
  menu.addEventListener('toggle', sync);
  // Native summary / button activation must not also finish a wall with Enter.
  menu.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.stopPropagation();
  });
  function closeOutside(event) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
  document.addEventListener('pointerdown', closeOutside);
  document.addEventListener('focusin', closeOutside);
  document.addEventListener('floor-edit-boundary', () => { menu.open = false; });
  document.addEventListener('device-edit-mode-change', () => { menu.open = false; });
  for (const name of ['canvas-layers-change', 'floor-metadata-change', 'floor-scene-ready', 'workspacelayoutchange']) {
    document.addEventListener(name, sync);
  }
  window.addEventListener('resize', positionPanel);
  window.visualViewport?.addEventListener('resize', positionPanel);
  window.visualViewport?.addEventListener('scroll', positionPanel);
  sync();
}
