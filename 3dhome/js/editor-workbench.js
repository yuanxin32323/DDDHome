import { state } from './state.js';
import { $, showPanel, hidePanel } from './utils.js';
import { registerEditorLayout, syncWorkspaceLayout } from './workspace-ui.js';
import { getEditorSelection } from './editor-selection.js';
import { getActiveFloorMeta, isFloorSceneReady, renameCurrentFloor } from './floors.js';
import { applyCurrentFloorHeight, floorHeightHelp } from './floor-height-ui.js';
import { defaultWallHeight } from './floor-height.js';
import { isUndoQuiet } from './undo.js';
import { syncEditorField, commitEditorField, showFieldError, clearFieldError } from './editor-drafts.js';
import { floorHeightEditHint, setCanvasFocus, compactCanvas } from './canvas-layers.js';
import { initPreviewPalette } from './preview-palette.js';
import { createFloorDevices } from './editor-floor-devices.js';
import { createFloorScenes } from './floor-scene-tags.js';

const libraries = ['editor-layout-tools', 'catalog-panel', 'device-catalog-panel', 'device-list-panel'];
const properties = ['edit-panel', 'control-panel', 'zone-panel', 'collection-panel', 'furniture-control-panel'];
const modals = ['settings-panel', 'new-floor-panel', 'shortcuts-panel'];
const propertyIds = { entity: 'edit-panel', device: 'control-panel', zone: 'zone-panel', collection: 'collection-panel' };
let library, modal, header, floorPanel, dock, initialized = false, wasEditing = false;
let collapsed = false, expanded = false, pendingFrame = 0, selectionKey = '', selectionValue = null;
let hooks = {}, lastModal = null, returnFocus = null;
let inspectedFloorId = null;

function changedClass(el, name, enabled) {
  if (el.classList.contains(name) !== !!enabled) el.classList.toggle(name, !!enabled);
}
const visible = el => el && !el.classList.contains('hidden');
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
function queueLayout() {
  if (pendingFrame) return;
  pendingFrame = requestAnimationFrame(() => { pendingFrame = 0; syncWorkspaceLayout(); });
}

export function closeEditorLibrary() {
  if (state.editMode && ['furniture', 'device'].includes(state.currentTool)) hooks.select?.();
  for (const id of libraries) if (visible($(id))) hidePanel(id);
  if (library) library.hidden = true;
  queueLayout();
}

export function revealEditorInspector() {
  collapsed = false;
  queueLayout();
}

function syncFloorName(meta) {
  inspectedFloorId = meta?.id;
  const name = $('editor-floor-name-input');
  const caption = $('editor-floor-caption');
  const title = state.showAllFloors ? '全楼层预览' : meta?.name || '—';
  // Keep drafts on layout changes, but respect a rename via the menu or undo.
  syncEditorField(name, meta?.name, inspectedFloorId, caption.textContent !== title);
  setText(caption, title);
  if (caption.title !== caption.textContent) caption.title = caption.textContent;
}

function refreshFloorProperties() {
  const meta = getActiveFloorMeta();
  const loaded = isFloorSceneReady();
  syncFloorName(meta);
  $('editor-floor-name-input').disabled = !loaded;
  $('editor-floor-name-apply').disabled = !loaded;
  const height = $('editor-floor-height');
  const reason = floorHeightEditHint();
  const ready = loaded && !reason;
  const hint = $('editor-height-hint');
  setText(hint, !loaded ? (state.showAllFloors ? '选择具体楼层后编辑' : '正在载入楼层…')
    : reason || floorHeightHelp);
  syncEditorField(height, defaultWallHeight(ready ? state : meta), state.activeFloorId);
  height.disabled = !ready;
  $('editor-floor-height-apply').disabled = !ready;
}

function syncProperties() {
  const selected = getEditorSelection();
  const key = `${state.activeFloorId}:${selected?.kind || ''}:${selected?.id || ''}`;
  const targetId = propertyIds[selected?.kind];
  if (key !== selectionKey || selected?.value !== selectionValue) {
    if (selected && !selectionValue && innerWidth < 960) collapsed = false;
    selectionKey = key; selectionValue = selected?.value;
    if (selected) hooks.properties?.(selected);
  }
  for (const id of properties) {
    const panel = $(id);
    if (!panel) continue;
    changedClass(panel, 'workspace-inactive', id !== targetId);
    changedClass(panel, 'workspace-empty', false);
    // Collapsing the entire inspector never hides the underlying selection panel.
    if (id === targetId && panel.classList.contains('hidden')) showPanel(id);
  }
  floorPanel.hidden = !!targetId;
  if (!targetId) refreshFloorProperties();
}

function relocate(edit) {
  for (const [ids, host, scope] of [[libraries, library, 'library'], [modals, modal, 'modal'], [properties, dock, 'properties']]) {
    for (const id of ids) {
      const panel = $(id);
      if (!panel) continue;
      const parent = edit ? host : dock;
      if (panel.parentElement !== parent) parent.append(panel);
      if (edit) {
        panel.dataset.panelScope = scope;
        panel.classList.remove('workspace-inactive', 'workspace-empty', 'sheet-collapsed', 'sheet-expanded');
      } else delete panel.dataset.panelScope;
    }
  }
  // Draw tools exist only in the editing library.
  if (!edit) hidePanel('editor-layout-tools');
}

function updateTaskFocus(openPanel) {
  const body = document.body;
  const selection = getEditorSelection();
  const workspace = body.dataset.editorWorkspace;
  const tool = state.currentTool;
  let task = '';
  if (innerWidth >= 768 && state.editMode && !state.showAllFloors &&
      $('editor-task-focus').getAttribute('aria-pressed') === 'true') {
    if (openPanel === 'catalog-panel') task = 'placement';
    else if (openPanel === 'device-catalog-panel') task = workspace;
    else if (!openPanel && !state.selectedZoneId && !state.selectedCollectionId &&
        !document.querySelector('#collection-pick-bar, #editor-floor-devices:not([hidden])')) {
      if (['wall','rect','door','window'].includes(tool)) task = 'drawing';
      else if (tool === 'furniture' || selection?.value.userData?.kind === 'furniture') task = 'placement';
      else if (selection?.kind === 'device') {
        const type = selection.value.type;
        if (type === 'light') task = 'lighting';
        if (type === 'sensor' || type === 'binary_sensor') task = 'sensors';
      }
    }
  }
  setCanvasFocus(task);
  if (body.dataset.editorFocus !== task) body.dataset.editorFocus = task;
  $('labels').inert = compactCanvas();
}

function layout({ edit, stage }) {
  if (edit !== wasEditing) {
    wasEditing = edit;
    if (edit) collapsed = innerWidth >= 768 && innerWidth < 960;
    relocate(edit);
    selectionKey = ''; selectionValue = null;
    if (!edit) {
      updateTaskFocus();
      dock.inert = false;
      for (const id of [...libraries, ...modals]) hidePanel(id);
      library.hidden = true; modal.hidden = true;
      $('editor-mini-preview').hidden = true;
      header.hidden = true; floorPanel.hidden = true;
      for (const cls of ['editor-inspector-collapsed', 'editor-inspector-expanded', 'editor-library-open']) document.body.classList.remove(cls);
      if (modal.open) modal.close();
    }
  }
  if (!edit) return false;
  syncProperties();
  const activeLibrary = libraries.map($).find(visible);
  updateTaskFocus(activeLibrary?.id);
  library.hidden = !activeLibrary;
  const sharedColumn = innerWidth >= 768 && !!activeLibrary && activeLibrary.id !== 'device-list-panel';
  dock.inert = sharedColumn;
  const activeModal = modals.map($).find(visible);
  modal.hidden = !activeModal;
  if (activeModal && !modal.open) {
    returnFocus = document.activeElement;
    modal.showModal();
    activeModal.querySelector('input, select, button')?.focus({ preventScroll: true });
  } else if (!activeModal && modal.open) {
    modal.close();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }
  if (modal.open) {
    const viewport = window.visualViewport;
    const height = viewport?.height || innerHeight, top = viewport?.offsetTop || 0;
    modal.style.top = `${top + Math.max(12, (height - modal.getBoundingClientRect().height) / 2)}px`;
    modal.style.bottom = 'auto'; modal.style.margin = '0 auto';
  }
  lastModal = activeModal;
  dock.hidden = false; header.hidden = false;
  changedClass(stage, 'workspace-has-dock', true);
  changedClass(stage, 'workspace-dock-collapsed', false);
  changedClass(stage, 'workspace-dock-expanded', false);
  changedClass(document.body, 'editor-inspector-collapsed', collapsed && !sharedColumn);
  changedClass(document.body, 'editor-inspector-expanded', expanded);
  changedClass(document.body, 'editor-library-open', !!activeLibrary);
  setText($('editor-inspector-toggle'), collapsed ? '展开' + header.querySelector('[aria-pressed=true]').textContent : '收起');
  $('editor-inspector-toggle').setAttribute('aria-expanded', String(!collapsed));
  setText($('editor-inspector-expand'), expanded ? '还原' : '展开');
  $('editor-inspector-expand').setAttribute('aria-expanded', String(expanded));
  const keyboard = innerHeight - (window.visualViewport?.height || innerHeight) > 160;
  $('editor-mini-preview').hidden = state.viewMode !== 'plan' || collapsed || sharedColumn || keyboard || state.showAllFloors;
  return true;
}

function initInspectorTabs(preview) {
  const palette = $('preview-palette');
  const devices = createFloorDevices({
    select: hooks.selectListRecord,
    showProperties: () => show(null),
    closeLibrary: closeEditorLibrary,
  });
  const scenes = createFloorScenes({ ha: hooks.ha });
  dock.prepend(header, preview, devices.panel, scenes.panel, palette, floorPanel);
  initPreviewPalette();
  const tabs = [
    [$('editor-properties-toggle'), null],
    [$('editor-floor-devices-toggle'), devices.panel],
    [$('btn-floor-scenes'), scenes.panel],
    [$('preview-palette-toggle'), palette],
  ];
  let active = null;
  let listedSelection = null;
  const selectionId = selected => selected && state.activeFloorId + ':' + selected.kind + ':' + selected.id;
  function show(next) {
    if (active === next) return;
    const previous = active;
    queueLayout();
    const restoreFocus = previous?.contains(document.activeElement);
    active = next;
    for (const [button, panel] of tabs) {
      button.setAttribute('aria-pressed', String(panel === active));
      if (panel) panel.hidden = panel !== active;
    }
    if (previous === scenes.panel) scenes.clearSort();
    if (active === devices.panel || active === scenes.panel) {
      listedSelection = selectionId(getEditorSelection());
      if (active === scenes.panel) scenes.refresh();
      else devices.refresh();
    }
    if (previous === palette || active === palette) document.dispatchEvent(new Event('model-palette-visibility'));
    if (restoreFocus) header.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  }
  for (const [button, panel] of tabs) button.addEventListener('click', () => show(panel));
  $('palette-close').addEventListener('click', () => show(null));
  document.addEventListener('device-edit-mode-change', () => show(null));
  document.addEventListener('editor-object-placed', () => { show(null); revealEditorInspector(); });
  document.addEventListener('editor-selection-change', ({ detail }) => {
    // Undo can replace the selected record without selecting a different object.
    if (active === palette) show(null);
    if (active !== devices.panel && active !== scenes.panel) return;
    const next = selectionId(detail);
    if (next && next !== listedSelection) show(null);
    listedSelection = next;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !active || !library.hidden || event.isComposing || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation();
    show(null);
  });
}

export function initEditorWorkbench(options) {
  if (initialized) return;
  initialized = true; hooks = options;
  dock = $('panel-dock');
  document.body.classList.add('editor-workbench-ready');
  library = document.createElement('aside'); library.id = 'editor-library'; library.hidden = true;
  library.setAttribute('aria-label', '编辑目录');
  modal = document.createElement('dialog'); modal.id = 'editor-settings-dialog'; modal.hidden = true;
  modal.setAttribute('aria-label', '设置与操作');
  document.body.append(library, modal);
  header = document.createElement('div'); header.id = 'editor-inspector-header'; header.hidden = true;
  header.innerHTML = `
    <button type="button" id="editor-properties-toggle" aria-pressed="true">属性</button>
    <button type="button" id="editor-floor-devices-toggle" aria-pressed="false" aria-controls="editor-floor-devices">本层设备</button>
    <button type="button" id="btn-floor-scenes" aria-pressed="false" aria-controls="floor-scene-manager">本层场景</button>
    <button type="button" id="preview-palette-toggle" aria-pressed="false" aria-controls="preview-palette">全屋调色</button>
    <button type="button" id="editor-inspector-expand" aria-expanded="false">展开</button>
    <button type="button" id="editor-inspector-toggle" aria-expanded="true">收起</button>`;
  const preview = document.createElement('section'); preview.id = 'editor-mini-preview'; preview.hidden = true;
  preview.innerHTML = `
    <div class="editor-preview-heading">
      <button type="button" id="editor-preview-toggle" aria-controls="editor-preview-viewport" aria-expanded="false">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m2 5 8-4 8 4v10l-8 4-8-4ZM2 5l8 4 8-4M10 9v10"/></svg>3D 预览
      </button>
      <button type="button" id="editor-preview-reset" hidden>重置视角</button>
    </div>
    <div id="editor-preview-viewport" hidden>
      <canvas id="editor-preview-canvas" aria-label="3D 预览，拖动旋转，双指缩放"></canvas>
      <span id="editor-preview-marker" hidden></span>
      <div id="editor-preview-error" hidden><span>预览暂不可用</span><button type="button" id="editor-preview-retry">重试</button></div>
    </div>`;
  floorPanel = document.createElement('section'); floorPanel.id = 'editor-floor-properties'; floorPanel.hidden = true;
  floorPanel.innerHTML = `
    <div class="panel-header"><h3>楼层属性</h3><span id="editor-floor-caption"></span></div>
    <div class="panel-body thin-scroll">
      <form class="field" novalidate>
        <label for="editor-floor-name-input">楼层名称</label>
        <div class="editor-floor-row">
          <input id="editor-floor-name-input" type="text" autocomplete="off" required>
          <button type="submit" id="editor-floor-name-apply" class="btn">应用名称</button>
        </div>
      </form>
      <div class="field">
        <label for="editor-floor-height">层高（米）</label>
        <div class="editor-floor-row">
          <input id="editor-floor-height" type="number" min="1" max="10" step="0.1" aria-describedby="editor-height-hint">
          <button type="button" id="editor-floor-height-apply" class="btn">应用层高</button>
        </div>
        <p id="editor-height-hint" class="field-hint"></p>
      </div>
      <p class="field-hint">选中画布中的对象可编辑其属性。</p>
    </div>`;
  initInspectorTabs(preview);
  $('editor-inspector-toggle').addEventListener('click', () => { collapsed = !collapsed; queueLayout(); });
  $('editor-inspector-expand').addEventListener('click', () => { expanded = !expanded; collapsed = false; queueLayout(); });
  const floorName = $('editor-floor-name-input');
  floorName.addEventListener('input', () => clearFieldError(floorName));
  floorName.form.addEventListener('submit', event => {
    event.preventDefault();
    const error = renameCurrentFloor(floorName.value, inspectedFloorId);
    if (error) {
      showFieldError(floorName, error);
      floorName.focus();
      return;
    }
    floorName.value = floorName.value.trim();
    commitEditorField(floorName);
  });
  $('editor-floor-height-apply').addEventListener('click', () => {
    const input = $('editor-floor-height');
    const result = applyCurrentFloorHeight(input.value.trim() ? Number(input.value) : NaN);
    if (result.error) showFieldError(input, result.error);
    else { commitEditorField(input); queueLayout(); }
  });
  modal.addEventListener('cancel', event => { event.preventDefault(); if (lastModal) hidePanel(lastModal.id); queueLayout(); });
  modal.addEventListener('click', event => { if (event.target === modal && lastModal) { hidePanel(lastModal.id); queueLayout(); } });
  document.addEventListener('editor-library-close', closeEditorLibrary);
  document.addEventListener('panel-shown', event => {
    if (!state.editMode) return;
    const panel = $(event.detail.id), scope = panel?.dataset.panelScope;
    const peers = scope === 'library' ? libraries : scope === 'modal' ? modals : [];
    for (const id of peers) if (id !== panel.id && visible($(id))) hidePanel(id);
    if (scope === 'modal') closeEditorLibrary();
    queueLayout();
  });
  document.addEventListener('pointerdown', event => {
    if (!state.editMode || library.hidden || event.target.closest('#editor-library, #edit-toolbar, #editor-freeze-menu, .entity-picker-dialog')) return;
    closeEditorLibrary();
  });
  document.addEventListener('keydown', event => {
    if (state.editMode && event.key === 'Escape' && !event.defaultPrevented && !modal.open) closeEditorLibrary();
  });
  document.addEventListener('floor-metadata-change', () => {
    // Finish a menu rename or history replay before new input can arrive.
    if (state.editMode) syncFloorName(getActiveFloorMeta());
    queueLayout();
  });
  for (const event of ['editor-selection-change', 'editor-workspace-change', 'editor-tool-updated', 'editor-focus-change', 'floor-scene-ready', 'canvas-layers-change']) document.addEventListener(event, queueLayout);
  document.addEventListener('floor-scene-ready', () => {
    if (isUndoQuiet()) syncEditorField($('editor-floor-height'), defaultWallHeight(state), state.activeFloorId, true);
  });
  for (const host of [library, modal]) new MutationObserver(queueLayout).observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  window.visualViewport?.addEventListener('resize', queueLayout);
  window.visualViewport?.addEventListener('scroll', queueLayout);
  registerEditorLayout(layout);
}
