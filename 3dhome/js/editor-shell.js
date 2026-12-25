import { state } from './state.js';
import { onHistoryChange } from './undo.js';
import { hasFrozenLayers } from './canvas-layers.js';
import { initCanvasLayerUi } from './canvas-layer-ui.js';
import { showConfirm, toast } from './utils.js';
import { clearCurrentFloor, deleteFloor, duplicateFloor, renameCurrentFloor, isFloorSceneReady, getActiveFloorMeta, switchToFloor } from './floors.js';
import { floorsInDisplayOrder } from './floor-data.js';

const $ = id => document.getElementById(id);
const homes = new Map();
let bar;
let clearing = false;
let deleting = false;
let compactNavigation;
let shortcuts, shortcutKey = '';

function syncFloorShortcuts() {
  shortcuts.hidden = !state.editMode || innerWidth < 768 || state.floorsStore.length < 2;
  if (shortcuts.hidden) { shortcutKey = ''; return; }
  // The management list reads from the roof down. The strip reads from the ground up.
  const floors = floorsInDisplayOrder(state.floorsStore).reverse();
  const key = JSON.stringify(floors.map(({ id, name }) => [id, name]));
  const rebuild = key !== shortcutKey;
  if (rebuild) {
    shortcutKey = key;
    shortcuts.replaceChildren(...floors.map(({ id, name }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = button.title = name;
      button.dataset.floorId = id;
      button.addEventListener('click', () => {
        if (state.editMode && (id !== state.activeFloorId || state.showAllFloors)) switchToFloor(id);
      });
      return button;
    }));
  }
  for (const button of shortcuts.children) {
    const current = !state.showAllFloors && button.dataset.floorId === state.activeFloorId;
    if (current && (rebuild || !button.hasAttribute('aria-current'))) {
      button.setAttribute('aria-current', 'true');
      requestAnimationFrame(() => button.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    } else if (!current) button.removeAttribute('aria-current');
    button.disabled = deleting || clearing || !isFloorSceneReady() && !state.showAllFloors;
  }
}

// Keep the same live controls and their listeners when switching between layouts.
function arrangeNavigation() {
  const compact = innerWidth < 768;
  if (compact === compactNavigation) return;
  compactNavigation = compact;
  const more = $('editor-more-menu');
  const footer = document.querySelector('.edit-toolbar-footer');
  more.open = false;
  $('editor-freeze-menu').open = false;
  const items = more.querySelector('.editor-more-items');
  const help = $('btn-editor-help');
  const transfer = $('editor-transfer-menu');
  const files = $('editor-transfer-items');
  const copy = $('btn-copy-floor');
  const floorActions = [$('btn-clear-floor'), $('btn-delete-floor')];
  if (compact) {
    transfer.append(files);
    items.prepend(copy);
    $('editor-left-actions').append(...floorActions, $('editor-freeze-menu'));
    $('editor-right-actions').prepend($('editor-view'));
    items.append(help);
    footer.append(more);
  } else {
    items.prepend(files);
    $('editor-floor-popup').append(copy);
    $('editor-center-actions').append($('editor-freeze-menu'), $('editor-view'));
    items.append(...floorActions);
    transfer.after(more);
    footer.append(help);
  }
  transfer.hidden = !compact;
}

function initFloorRename() {
  const dialog = $('floor-rename-dialog');
  const input = $('floor-rename-name');
  const error = $('floor-rename-error');
  let floorId;
  $('btn-rename-floor').addEventListener('click', () => {
    const floor = getActiveFloorMeta();
    if (!state.editMode || !floor || !isFloorSceneReady()) return;
    floorId = floor.id;
    $('editor-floor-menu').open = false;
    $('editor-floor-menu').querySelector('summary').focus({ preventScroll: true });
    input.value = floor.name;
    error.textContent = '';
    dialog.showModal();
    input.select();
  });
  input.addEventListener('input', () => { error.textContent = ''; });
  $('floor-rename-cancel').addEventListener('click', () => dialog.close());
  dialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const message = renameCurrentFloor(input.value, floorId);
    if (message) {
      error.textContent = message;
      input.focus();
    } else dialog.close();
  });
}

function move(node, parent) {
  if (!node || !parent || node.parentElement === parent) return;
  if (!homes.has(node)) {
    const marker = document.createComment('editor control home');
    node.before(marker); homes.set(node, marker);
  }
  parent.append(node);
}

export function syncEditorShell() {
  if (!bar) return;
  const edit = state.editMode;
  bar.hidden = !edit;
  syncFloorShortcuts();
  $('btn-edit-toggle').classList.toggle('tab-item', !edit);
  if (edit) {
    arrangeNavigation();
    for (const id of ['btn-undo', 'btn-redo']) move($(id), $('editor-history'));
    move($('view-switcher'), $('editor-view'));
    move($('autosave-indicator'), $('editor-save-status'));
    move($('btn-save'), $('editor-save-status'));
    for (const id of ['btn-layout-import', 'btn-layout-export', 'btn-layout-restore','btn-versions']) move($(id), $('editor-transfer-items'));
    const transferField = $('layout-file').closest('.field');
    if (!transferField.classList.contains('editor-transfer-moved')) transferField.classList.add('editor-transfer-moved');
    move($('btn-edit-toggle'), $('editor-global-actions'));
    const frozen = hasFrozenLayers();
    const busy = clearing || deleting || !isFloorSceneReady();
    $('btn-rename-floor').disabled = busy;
    $('btn-copy-floor').disabled = busy;
    const floorActionsDisabled = busy || frozen;
    $('btn-clear-floor').disabled = floorActionsDisabled;
    $('btn-clear-floor').title = frozen ? '请先解除本层冻结' : '清空本层内容，可撤销';
    for (const button of [$('btn-delete-floor'), ...$('floor-switcher').querySelectorAll('.floor-delete')]) {
      const protectedFloor = hasFrozenLayers(button.dataset.deleteFloorId);
      button.disabled = busy || protectedFloor || state.floorsStore.length <= 1;
      button.title = protectedFloor ? '请先解除该楼层的冻结' : state.floorsStore.length <= 1
        ? '至少保留一个楼层，可使用清空移除本层内容' : '删除该楼层及全部内容（无法撤销）';
    }
  } else {
    for (const [node, marker] of homes) if (marker.parentNode && node.parentNode !== marker.parentNode) marker.after(node);
    $('editor-floor-menu').open = false;
    $('editor-transfer-menu').open = false;
    $('editor-more-menu').open = false;
    if ($('floor-rename-dialog').open) $('floor-rename-dialog').close();
    const transferField = $('layout-file').closest('.field');
    if (transferField.classList.contains('editor-transfer-moved')) transferField.classList.remove('editor-transfer-moved');
  }
  const name = state.showAllFloors ? '全楼层预览' : state.floorsStore.find(floor => floor.id === state.activeFloorId)?.name || '楼层';
  if ($('editor-floor-name').textContent !== name) $('editor-floor-name').textContent = name;
  const trigger = $('editor-floor-menu').querySelector('summary');
  trigger.title = name;
  const all = $('floor-switcher').querySelector('.all-btn .text');
  const allText = edit ? '全部楼层' : 'All';
  if (all && all.textContent !== allText) all.textContent = allText;
  $('editor-floor-popup').querySelector('p').hidden = state.floorsStore.length < 2;
  const viewport = window.visualViewport;
  const height = viewport?.height || innerHeight;
  document.documentElement.style.setProperty('--sheet-default-height', `${Math.round(height * .4)}px`);
  document.documentElement.style.setProperty('--sheet-expanded-height', `${Math.round(height * .75)}px`);
  document.documentElement.style.setProperty('--viewport-top', `${viewport?.offsetTop || 0}px`);
  document.documentElement.style.setProperty('--viewport-bottom-inset', `${Math.max(0, innerHeight - height - (viewport?.offsetTop || 0))}px`);
}

function enhancePanel(panel) {
  const header = panel.querySelector('.panel-header');
  if (!header || header.querySelector('.panel-size-toggle')) return;
  if (!header.querySelector('.panel-sheet-toggle')) {
    const fold = document.createElement('button');
    fold.type = 'button'; fold.className = 'panel-sheet-toggle'; fold.innerHTML = '<span aria-hidden="true"></span>';
    fold.setAttribute('aria-label', '收起面板'); fold.setAttribute('aria-expanded', 'true');
    fold.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('sheet-collapsed');
      fold.setAttribute('aria-expanded', String(!collapsed)); fold.setAttribute('aria-label', collapsed ? '展开面板' : '收起面板');
    });
    header.insertBefore(fold, header.querySelector('.icon-btn'));
  }
  const size = document.createElement('button');
  size.type = 'button'; size.className = 'panel-size-toggle'; size.textContent = '展开'; size.setAttribute('aria-expanded', 'false');
  size.addEventListener('click', () => {
    const expanded = panel.classList.toggle('sheet-expanded');
    panel.classList.remove('sheet-collapsed');
    const fold = header.querySelector('.panel-sheet-toggle');
    fold?.setAttribute('aria-expanded', 'true'); fold?.setAttribute('aria-label', '收起面板');
    size.textContent = expanded ? '还原' : '展开'; size.setAttribute('aria-expanded', String(expanded));
  });
  header.insertBefore(size, header.querySelector('.panel-sheet-toggle'));
  new MutationObserver(() => {
    if (panel.classList.contains('hidden') && panel.classList.contains('sheet-expanded')) {
      panel.classList.remove('sheet-expanded'); size.textContent = '展开'; size.setAttribute('aria-expanded', 'false');
    }
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });
}

export function initEditorShell({ setTool, deselect, showGuide }) {
  onHistoryChange(({ undo, redo }) => {
    $('btn-undo').disabled = !undo;
    $('btn-redo').disabled = !redo;
  });
  bar = document.createElement('header'); bar.id = 'editor-topbar'; bar.hidden = true;
  bar.innerHTML = `
    <div id="editor-left-actions">
      <details id="editor-floor-menu">
        <summary aria-label="选择楼层"><span id="editor-floor-name">楼层</span></summary>
        <div id="editor-floor-popup">
          <div class="floor-menu-heading">
            <strong>楼层</strong>
            <button type="button" id="btn-rename-floor" aria-haspopup="dialog">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 4 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1Z"/></svg>重命名本层
            </button>
          </div>
          <p>拖动右侧手柄调整楼层顺序</p>
        </div>
      </details>
      <div id="editor-history" role="toolbar" aria-label="撤销与重做"></div>
      <button type="button" id="btn-clear-floor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 11-12 6 6-10 11H9l-5-5Zm3-3 7 7m-4 1h11"/></svg>清空本层</button>
      <button type="button" id="btn-delete-floor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>删除本层</button>
    </div>
    <div id="editor-center-actions"><div id="editor-view"></div></div>
    <div id="editor-right-actions">
      <details id="editor-transfer-menu">
        <summary aria-label="导入/导出" title="导入/导出与恢复备份">
          <span>导入/导出</span>
        </summary>
        <div id="editor-transfer-items"></div>
      </details>
      <div id="editor-save-status"></div>
      <div id="editor-global-actions"></div>
    </div>`;
  document.body.append(bar);
  shortcuts = document.createElement('nav');
  shortcuts.id = 'editor-floor-shortcuts';
  shortcuts.setAttribute('aria-label', '快速切换楼层');
  shortcuts.addEventListener('wheel', event => {
    if (event.ctrlKey || event.deltaX || shortcuts.scrollWidth <= shortcuts.clientWidth) return;
    event.preventDefault();
    shortcuts.scrollLeft += event.deltaY;
  }, { passive: false });
  document.body.append(shortcuts);
  initCanvasLayerUi($('editor-view'));
  initFloorRename();
  $('btn-clear-floor').addEventListener('click', async () => {
    if (clearing || deleting || !state.editMode || !isFloorSceneReady()) return;
    clearing = true; syncEditorShell();
    const id = state.activeFloorId;
    try {
      const ok = await showConfirm(`清空「${getActiveFloorMeta()?.name || '当前楼层'}」的墙体、门窗、家具电器、设备、合集、区域及本层场景？保留楼层和层高，可通过撤销恢复。`, { title: '清空当前楼层', confirmText: '清空', danger: true });
      if (ok && clearCurrentFloor(id)) toast('当前楼层已清空，可撤销', 'success');
    } finally { clearing = false; syncEditorShell(); }
  });
  async function confirmDeleteFloor(id) {
    if (clearing || deleting || !state.editMode || !isFloorSceneReady() || state.floorsStore.length <= 1 || hasFrozenLayers(id)) return;
    const floor = state.floorsStore.find(item => item.id === id);
    if (!floor) return;
    const name = floor.name, activeId = state.activeFloorId;
    const title = id === activeId ? '删除本层' : '删除楼层';
    $('editor-floor-menu').open = false;
    deleting = true; syncEditorShell();
    try {
      const ok = await showConfirm(`删除楼层「${name}」及其全部内容？其他楼层和 HomeAssistant 设置不受影响。此操作无法撤销。`, { title, confirmText: title, danger: true });
      if (!ok) return;
      if (state.floorsStore.find(item => item.id === id)?.name !== name || !deleteFloor(id, activeId)) {
        return toast('楼层状态已变化，请重新选择要删除的楼层', 'warn');
      }
      const switched = id === activeId ? `，已切换到 ${getActiveFloorMeta()?.name || '相邻楼层'}` : '';
      toast(`已删除「${name}」${switched}`, 'success');
    } finally { deleting = false; syncEditorShell(); }
  }
  $('btn-delete-floor').addEventListener('click', () => confirmDeleteFloor(state.activeFloorId));
  $('editor-transfer-items').addEventListener('click', event => {
    if (event.target.closest('button')) $('editor-transfer-menu').open = false;
  });
  $('floor-switcher').addEventListener('click', event => {
    const remove = event.target.closest('.floor-delete');
    if (remove) return confirmDeleteFloor(remove.dataset.deleteFloorId);
    if (event.target.closest('.floor-btn')) $('editor-floor-menu').open = false;
  });
  $('btn-new-floor').addEventListener('click', () => { $('editor-floor-menu').open = false; });
  document.addEventListener('pointerdown', event => {
    const menu = $('editor-floor-menu');
    if (menu.open && !menu.contains(event.target)) menu.open = false;
    const more = $('editor-more-menu');
    if (more?.open && !more.contains(event.target)) more.open = false;
    const transfer = $('editor-transfer-menu');
    if (transfer.open && !transfer.contains(event.target)) transfer.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !state.editMode || document.querySelector('dialog[open]')) return;
    const menu = bar.querySelector('details[open]');
    if (!menu) return;
    event.stopPropagation();
    event.preventDefault();
    menu.open = false;
    menu.querySelector('summary').focus({ preventScroll: true });
  });
  const more = document.createElement('details'); more.id = 'editor-more-menu';
  more.innerHTML = '<summary aria-label="更多" title="更多操作"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg><span>更多</span></summary><div class="editor-more-items"></div>';
  const items = more.lastElementChild;
  const copy = document.createElement('button');
  copy.type = 'button'; copy.id = 'btn-copy-floor';
  const copyIcon = $('btn-duplicate').querySelector('svg').cloneNode(true);
  copyIcon.setAttribute('aria-hidden', 'true');
  copy.append(copyIcon, '复制本层');
  copy.title='复制本层及设备布置，不复制 HA 绑定';
  copy.onclick = () => { $('editor-floor-menu').open = false; duplicateFloor(); };
  items.append(copy);
  const help = document.createElement('button');
  help.id = 'btn-editor-help'; help.type = 'button'; help.className = 'tool-btn'; help.title = '打开首次使用引导';
  help.setAttribute('aria-haspopup', 'dialog');
  help.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/></svg><span>引导</span>';
  help.addEventListener('click', showGuide);
  const fit = $('btn-fit-view');
  fit.querySelector('span').textContent = '适应画布';
  fit.title = '显示完整户型 (F)';
  const linkWalls = document.createElement('button');
  linkWalls.type = 'button';
  linkWalls.id = 'btn-link-walls';
  linkWalls.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 15.5l7-7M10 7l2.5-2.5a5 5 0 0 1 7 7L17 14M14 17l-2.5 2.5a5 5 0 0 1-7-7L7 10"/></svg><span></span>';
  const linkLabel = linkWalls.querySelector('span');
  function syncWallLink() {
    linkLabel.textContent = '端点联动 · ' + (state.linkWallEnds ? '开' : '关');
    linkWalls.setAttribute('aria-pressed', String(state.linkWallEnds));
  }
  syncWallLink();
  linkWalls.onclick = () => {
    if (!state.editMode || state.aiApplying || !isFloorSceneReady()) return;
    setTool('select');
    deselect();
    state.linkWallEnds = !state.linkWallEnds;
    syncWallLink();
    toast(state.linkWallEnds ? '同步调整共用端点的相邻墙和区域' : '仅调整选中的墙');
  };
  items.append(fit, linkWalls, help);
  items.addEventListener('click', event => { if (event.target.closest('button')) more.open = false; });
  const legacyActions = document.querySelector('[data-group="actions"]');
  for (const id of ['btn-delete', 'btn-duplicate', 'btn-reset']) legacyActions.querySelector('.tool-group-items').append($(id));
  const footer = document.querySelector('.edit-toolbar-footer');
  footer.append(more);
  $('btn-reset').querySelector('span').textContent = '恢复演示布局';
  $('btn-reset').title = '恢复演示布局（替换全部楼层）';
  legacyActions.hidden = true;
  document.querySelector('.edit-toolbar-scroll > .tool-sep')?.remove();
  for (const [id, selector] of [['settings-panel', '#btn-ha-save'], ['new-floor-panel', '#new-floor-create']]) {
    const panel = $(id), footer = panel.querySelector(selector).closest('.btn-row');
    footer.classList.add('panel-footer'); panel.append(footer);
    if (id === 'settings-panel') footer.before($('ha-save-feedback'));
  }
  const enhance = () => document.querySelectorAll('.panel').forEach(enhancePanel);
  enhance();
  new MutationObserver(enhance).observe($('panel-dock'), { childList: true });
  document.addEventListener('floor-metadata-change', syncEditorShell);
  document.addEventListener('floor-scene-ready', syncEditorShell);
  document.addEventListener('canvas-layers-change', syncEditorShell);
  document.addEventListener('workspacelayoutchange', syncEditorShell);
  window.addEventListener('resize', syncEditorShell);
  window.visualViewport?.addEventListener('resize', () => {
    syncEditorShell();
    if ($('panel-dock')?.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
  });
  window.visualViewport?.addEventListener('scroll', syncEditorShell);
  syncEditorShell();
}
