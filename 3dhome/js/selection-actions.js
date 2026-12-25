import { state } from './state.js';
import { visibleEditingRect } from './placement-space.js';
import { getEditorSelection } from './editor-selection.js';
import { canEditKind } from './canvas-layers.js';
import { collectOpeningsForWall } from './entities.js';
import { centeredWallOpening } from './wall-openings.js';
import { placeOpening, setSnapEnabled } from './editor.js';
import { toast } from './utils.js';

let bar, hooks = {}, lastKey = '', lastLayout = 0;
let layoutTimer;
let expanded = false;
const secondary = new Set(['properties', 'bind', 'duplicate-shared', 'collection', 'delete']);

function setExpanded(next) {
  expanded = next;
  const toggle = bar.querySelector('[data-action=more]');
  toggle.setAttribute('aria-expanded', String(next));
  toggle.textContent = next ? '返回' : '更多';
  bar.scrollLeft = 0;
}

function selection() {
  const selected = getEditorSelection();
  return ['entity', 'device', 'zone'].includes(selected?.kind) ? selected : null;
}

function addOpening(selected, kind) {
  const wall = selected.value;
  if (state.currentTool !== 'select' || state.selected !== wall || wall.userData.kind !== 'wall'
    || !canEditKind('wall') || !canEditKind(kind) || state.transformDragging) return;
  const snap = centeredWallOpening(wall, collectOpeningsForWall(wall), kind);
  if (!snap) {
    toast(kind === 'window' ? '这面墙没有足够空间添加窗户' : '这面墙没有足够空间添加门', 'warn');
    return;
  }
  placeOpening(kind, snap);
}

export function initSelectionActions(options) {
  hooks = { ...options, snap: () => setSnapEnabled(!state.snapEnabled),
    'add-door': selected => addOpening(selected, 'door'), 'add-window': selected => addOpening(selected, 'window') };
  bar = document.createElement('div');
  bar.id = 'selection-actions';
  bar.className = 'selection-actions';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '选中对象操作');
  bar.hidden = true;
  for (const [action, text] of [
    ['move', '移动'], ['snap', '吸附'], ['rotate-mode', '旋转'], ['rotate', '转 90°'], ['add-door', '加门'], ['add-window', '加窗'],
    ['duplicate', '复制'], ['properties', '属性'], ['bind', '绑定'], ['duplicate-shared', '复制并共享绑定'],
    ['collection', '加入合集'], ['delete', '删除'], ['add', '继续添加'], ['more', '更多'],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `selection-action-${action}`;
    button.dataset.action = action;
    button.textContent = text;
    if (action === 'snap') button.setAttribute('aria-keyshortcuts', 'N');
    if (action === 'duplicate') {
      button.title = '复制选中对象，不复制 HA 绑定 (Ctrl+D)';
      button.setAttribute('aria-keyshortcuts', 'Control+D Meta+D');
    }
    if (action === 'move' || action === 'rotate-mode') button.setAttribute('aria-pressed', 'false');
    if (action === 'rotate-mode') button.title = '左右拖动选中框内部旋转 (R)';
    if (action === 'collection') button.title = '加入已有合集或新建，也可按住 Shift 点选另一台设备';
    const activate = () => {
      const selected = selection();
      if (!selected) return;
      if (action === 'more') setExpanded(!expanded);
      else {
        if (expanded) setExpanded(false);
        hooks[action]?.(selected);
      }
      syncSelectionActions(true);
    };
    button.addEventListener('click', activate);
    bar.append(button);
  }
  bar.addEventListener('pointerdown', event => event.stopPropagation());
  bar.addEventListener('keydown', event => {
    if (expanded && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      setExpanded(false); syncSelectionActions(true);
      bar.querySelector('[data-action=more]').focus();
    }
  });
  document.body.append(bar);
  // Dialogs and queued toasts can change independently of a scene draw.
  const observer = new MutationObserver(() => syncSelectionActions(true));
  observer.observe(document.getElementById('toast-container'), { childList: true });
  for (const dialog of document.querySelectorAll('dialog')) {
    observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  }
}

export function syncSelectionActions(force = false) {
  if (!bar) return;
  const now = performance.now();
  let layoutDue = force || now - lastLayout >= 100;
  if (layoutDue) {
    clearTimeout(layoutTimer);
    layoutTimer = null;
    lastLayout = now;
    const toast = document.getElementById('toast-container');
    if (state.editMode && toast.childElementCount) {
      const area = visibleEditingRect();
      if (area) {
        const pickBar = document.getElementById('collection-pick-bar');
        const bottom = pickBar ? pickBar.getBoundingClientRect().top : area.bottom;
        toast.style.bottom = `${Math.max(12, innerHeight - bottom + 12)}px`;
        toast.style.left = `${(area.left + area.right) / 2}px`;
        toast.style.maxWidth = `${Math.max(100, Math.min(380, area.right - area.left - 16))}px`;
      }
    } else if (!state.editMode && toast.hasAttribute('style')) toast.removeAttribute('style');
  }
  const selected = selection();
  const key = state.editMode && !state.showAllFloors && state.currentTool === 'select' && selected
    ? `${state.activeFloorId}:${selected.kind}:${selected.id}:${innerWidth >= 768}` : '';
  if (key !== lastKey) {
    setExpanded(false);
    lastKey = key;
    force = true;
    layoutDue = true;
  }
  const kind = selected?.kind === 'entity' ? selected.value.userData.kind : selected?.kind;
  const nearby = innerWidth >= 768;
  const frame = (kind === 'wall' || nearby && ['furniture', 'device'].includes(kind)) && document.getElementById('selection-frame');
  const dragging = state.transformDragging || document.body.classList.contains('device-dragging');
  const hidden = !key || !canEditKind(kind) || !!document.querySelector('dialog[open], #modal-overlay:not(.hidden)')
    || nearby && dragging || kind === 'wall' && !!frame && (frame.hidden || frame.dataset.entityId !== selected.id);
  if (bar.hidden !== hidden) { bar.hidden = hidden; layoutDue = true; }
  if (hidden) return;
  const furniture = selected.kind === 'entity' && selected.value.userData.kind === 'furniture';
  const object = state.selected?.userData.id === selected.id ? state.selected : null;
  const rotatable = !!object && !object.userData.modelHidden && ['furniture', 'device', 'wall'].includes(object.userData.kind);
  const visible = {
    move: selected.kind !== 'zone', snap: kind === 'wall' || furniture, 'rotate-mode': rotatable,
    rotate: rotatable && object.userData.kind !== 'wall',
    duplicate: furniture || kind === 'wall' || selected.kind === 'device',
    'duplicate-shared': nearby && !!(selected.kind === 'device' ? selected.value : selected.device)?.entityId,
    'add-door': kind === 'wall', 'add-window': kind === 'wall',
    properties: true, bind: selected.kind === 'device' || (furniture && hooks.canBind?.(selected.value)),
    collection: selected.kind === 'device', delete: true, add: furniture || selected.kind === 'device',
    more: nearby,
  };
  for (const button of bar.children) {
    const action = button.dataset.action;
    const show = !!visible[action] && (!nearby || action === 'more' || secondary.has(action) === expanded);
    if (button.hidden === show) button.hidden = !show;
    if (action === 'duplicate' && button.disabled !== !!state.transformDragging) button.disabled = !!state.transformDragging;
    if (action === 'add-door' || action === 'add-window') {
      const disabled = !canEditKind('opening') || state.transformDragging;
      if (button.disabled !== disabled) button.disabled = disabled;
    }
    if (action === 'snap' && force) button.title = furniture
      ? '拖动时贴墙或对齐附近家具边缘 (N)' : '延伸墙体时吸附到墙端和交点 (N)';
    if (action === 'move' || action === 'rotate-mode' || action === 'snap') {
      const active = action === 'snap' ? state.snapEnabled : action === 'rotate-mode' ? rotatable && state.gizmoMode === 'rotate'
        : selected.kind !== 'zone' && state.gizmoMode !== 'rotate';
      button.classList.toggle('active', active);
      if (button.getAttribute('aria-pressed') !== String(active)) button.setAttribute('aria-pressed', String(active));
    }
  }
  // Preserve the existing 10 Hz layout budget while navigating, including
  // the last position when the render loop sleeps before the next deadline.
  if (!layoutDue) {
    layoutTimer ??= setTimeout(() => syncSelectionActions(true), 100 - (now - lastLayout));
    return;
  }
  lastLayout = now;
  const rect = visibleEditingRect();
  if (!rect) { bar.hidden = true; return; }
  bar.style.maxWidth = `${Math.max(44, rect.right - rect.left - 16)}px`;
  let left = (rect.left + rect.right) / 2, top = rect.top + 8;
  const anchor = frame && !frame.hidden && frame.dataset.entityId === selected.id
    ? frame.querySelector('.selection-frame-box')
    : nearby && kind === 'device' && document.querySelector(`.device-placeholder[data-id="${CSS.escape(selected.id)}"]`);
  if (anchor && anchor.getClientRects().length) {
    const box = anchor.getBoundingClientRect();
    // Leave the 44px resize handles straddling the selection edge reachable.
    const gap = 26, half = bar.offsetWidth / 2, height = bar.offsetHeight;
    left = Math.max(rect.left + 8 + half, Math.min(rect.right - 8 - half, (box.left + box.right) / 2));
    if (box.top - gap - height >= top) top = box.top - gap - height;
    else if (box.bottom + gap + height <= rect.bottom - 8) top = box.bottom + gap;
    else if (box.right + gap + half * 2 <= rect.right - 8 || box.left - gap - half * 2 >= rect.left + 8) {
      left = box.right + gap + half * 2 <= rect.right - 8 ? box.right + gap + half : box.left - gap - half;
      top = Math.max(top, Math.min(rect.bottom - 8 - height, (box.top + box.bottom - height) / 2));
    }
  }
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
}
