import { state } from './state.js';
import { floorsInDisplayOrder } from './floor-data.js';

export function initFloorOrdering({ onChange }) {
  const root = document.getElementById('floor-switcher');
  let drag = null;
  let suppressClick = false;
  let scrollFrame = 0;
  let touchBlocked = false;
  const touches = new Set();
  const allowed = () => state.editMode && !state.showAllFloors && !state.viewTweening;
  const floorButton = target => {
    if (target?.closest?.('.floor-delete')) return null;
    const item = target?.closest?.('[data-floor-id], .floor-sort-row');
    const button = item?.matches('[data-floor-id]') ? item : item?.querySelector('[data-floor-id]');
    return button && root.contains(button) ? button : null;
  };
  const installHandles = () => {
    // A separate handle leaves the name button free for normal touch scrolling.
    for (const button of root.querySelectorAll('[data-floor-id]')) {
      if (button.closest('.floor-sort-row')) continue;
      const row = document.createElement('div'); row.className = 'floor-sort-row';
      const handle = document.createElement('button');
      handle.type = 'button'; handle.className = 'floor-sort-handle'; handle.textContent = '⠿';
      handle.setAttribute('aria-label', `调整 ${button.title || button.textContent.trim()} 的楼层顺序`);
      handle.title = '拖动排序；Alt + 方向键调整顺序';
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'floor-delete'; remove.textContent = '删除';
      remove.dataset.deleteFloorId = button.dataset.floorId;
      remove.setAttribute('aria-label', `删除楼层「${button.title}」`);
      remove.setAttribute('aria-haspopup', 'dialog');
      button.before(row); row.append(button, remove, handle);
    }
  };
  const clear = () => {
    cancelAnimationFrame(scrollFrame); scrollFrame = 0;
    const current = drag;
    drag = null;
    if (current?.capture.hasPointerCapture(current.pointerId)) current.capture.releasePointerCapture(current.pointerId);
    root.querySelectorAll('.floor-sort-source, .floor-sort-target').forEach(el => el.classList.remove('floor-sort-source', 'floor-sort-target'));
  };
  const move = (id, targetId, after) => {
    const order = floorsInDisplayOrder(state.floorsStore).map(floor => floor.id);
    const from = order.indexOf(id);
    if (from < 0 || id === targetId || !order.includes(targetId)) return;
    order.splice(from, 1);
    order.splice(order.indexOf(targetId) + Number(after), 0, id);
    onChange(order);
  };
  const updateTarget = () => {
    if (!drag) return;
    root.querySelectorAll('.floor-sort-target').forEach(el => el.classList.remove('floor-sort-target'));
    const target = floorButton(document.elementFromPoint(drag.clientX, drag.clientY));
    const box = target?.closest('.floor-sort-row')?.getBoundingClientRect() || target?.getBoundingClientRect();
    drag.target = target?.dataset.floorId || null;
    drag.after = !!box && drag.clientY > box.top + box.height / 2;
    if (drag.target !== drag.id) target?.classList.add('floor-sort-target');
  };
  const autoScroll = () => {
    if (!drag?.moved) { scrollFrame = 0; return; }
    if (!allowed()) { clear(); return; }
    const box = root.getBoundingClientRect();
    if (drag.clientX >= box.left && drag.clientX <= box.right) {
      const direction = drag.clientY < box.top + 28 ? -1 : drag.clientY > box.bottom - 28 ? 1 : 0;
      if (direction) { root.scrollTop += direction * 6; updateTarget(); }
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  };
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    if (!root.contains(event.target) && !touches.size) return;
    touches.add(event.pointerId);
    if (touches.size > 1) { touchBlocked = true; clear(); }
  }, true);
  const releaseTouch = event => {
    touches.delete(event.pointerId);
    if (!touches.size) touchBlocked = false;
  };
  window.addEventListener('pointerup', releaseTouch, true);
  window.addEventListener('pointercancel', event => {
    if (drag?.pointerId === event.pointerId || touches.has(event.pointerId)) clear();
    releaseTouch(event);
  }, true);
  root.addEventListener('pointerdown', event => {
    suppressClick = false;
    const button = floorButton(event.target);
    if (!button || event.button !== 0 || !allowed()) return;
    const handle = event.target.closest('.floor-sort-handle');
    if (event.pointerType !== 'mouse' && (!handle || !event.isPrimary || touchBlocked)) return;
    if (drag) return;
    const capture = handle || button;
    drag = { id: button.dataset.floorId, x: event.clientX, y: event.clientY, clientX: event.clientX, clientY: event.clientY,
      pointerId: event.pointerId, capture, moved: false };
    if (handle) event.preventDefault();
    capture.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!allowed()) { clear(); return; }
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.moved = true;
    drag.clientX = event.clientX; drag.clientY = event.clientY;
    event.preventDefault();
    root.querySelector(`[data-floor-id="${CSS.escape(drag.id)}"]`)?.classList.add('floor-sort-source');
    updateTarget();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
  });
  root.addEventListener('pointerup', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.clientX = event.clientX; drag.clientY = event.clientY; updateTarget();
    const current = drag;
    clear();
    if (!current.moved) return;
    suppressClick = true;
    if (allowed() && current.target) move(current.id, current.target, current.after);
  });
  root.addEventListener('click', event => {
    if (event.target.closest('.floor-sort-handle') || (suppressClick && event.detail !== 0)) {
      event.preventDefault(); event.stopImmediatePropagation(); suppressClick = false;
    }
  }, true);
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') { clear(); return; }
    const id = floorButton(event.target)?.dataset.floorId;
    if (!allowed() || !id || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const floors = floorsInDisplayOrder(state.floorsStore);
    const next = floors[floors.findIndex(floor => floor.id === id) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next) { move(id, next.id, event.key === 'ArrowDown'); root.querySelector(`[data-floor-id="${CSS.escape(id)}"]`)?.focus(); }
  });
  root.addEventListener('pointercancel', clear);
  root.addEventListener('lostpointercapture', event => { if (drag?.pointerId === event.pointerId) clear(); });
  window.addEventListener('blur', () => { clear(); touches.clear(); touchBlocked = false; });
  document.addEventListener('device-edit-mode-change', clear);
  document.addEventListener('floor-metadata-change', () => { clear(); installHandles(); });
  document.addEventListener('workspacelayoutchange', () => {
    if (!allowed() || root.closest('details:not([open])')) clear();
  });
  installHandles();
}
