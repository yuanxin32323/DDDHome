import { state } from './state.js';

const byId = id => document.getElementById(id);
const cards = {
  'control-panel': ['panel-title', 'device-availability', 'panel-close'],
  'collection-control-panel': ['collection-card-title', 'collection-availability', 'collection-card-close'],
  'furniture-control-panel': ['furniture-control-title', 'furniture-control-status', 'furniture-control-close'],
};

// Keep the real bound controls in the workspace. A non-modal dialog replaces
// the deck visually without changing the saved sidebar or the camera frame.
export function createCardHost(dock) {
  const dialog = document.createElement('dialog');
  dialog.id = 'device-card-dialog';
  dock.before(dialog);
  const deckDialog = byId('room-deck-dialog');
  const deck = byId('room-deck');
  let active = null, pointerTarget = null, statusHome, origin, outside;
  // Toggling optional controls can resize the rail without changing any
  // workspace classes. Refresh label avoidance against its new bounds.
  new ResizeObserver(() => {
    if (dialog.open) document.dispatchEvent(new Event('workspacelayoutchange'));
  }).observe(dialog);
  const dismiss = () => { if (active) byId(cards[active.id][2]).click(); };
  function restoreDeck(previous) {
    const handle = byId('room-deck-handle');
    if (!previous || !handle || handle.hidden || state.editMode || state.showAllFloors || state.viewMode !== '3d' ||
        state.currentMode !== previous.mode || state.activeFloorId !== previous.floor || document.querySelector('dialog:modal')) return;
    // Only restore a compact modal if that's where this card came from. Never
    // toggle the user's desktop sidebar on a viewport/orientation change.
    if (previous.compact && handle.hasAttribute('aria-haspopup')) {
      handle.focus({ preventScroll: true });
      handle.click();
    }
    requestAnimationFrame(() => {
      if (active || deck.hidden) return;
      deck.scrollTop = previous.scroll;
      previous.focus?.focus({ preventScroll: true });
    });
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  document.addEventListener('keydown', event => {
    if (active && event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog:modal')) {
      event.preventDefault();
      dismiss();
    }
  });

  // Picking another model on pointerup can open a new card before the click.
  // A camera drag, multi-touch gesture or opening press isn't a dismissal.
  window.addEventListener('pointerdown', event => {
    // The canvas handles collection dismissal together with the expanded
    // labels on pointerup, after ruling out camera gestures and model picks.
    outside = active && active.id !== 'collection-control-panel' && event.isPrimary && !event.button && event.target.id === 'scene' ? event : null;
  }, true);
  window.addEventListener('pointermove', event => {
    if (outside && Math.hypot(event.clientX - outside.clientX, event.clientY - outside.clientY) > 8) outside = null;
  }, true);
  window.addEventListener('pointercancel', () => { outside = null; }, true);
  document.addEventListener('panel-shown', () => { outside = null; });
  document.addEventListener('click', event => {
    if (active && ((outside && event.target.id === 'scene') || event.target.closest?.('#mode-tabs, #floor-rail, #view-switcher'))) {
      origin = null;
      dismiss();
    }
    outside = null;
  }, true);

  dialog.addEventListener('pointerdown', event => { pointerTarget = event.target; }, true);
  // A held touch may release over a newly displayed slider. A range changes
  // on synthetic mousedown, before normal click deduplication.
  dialog.addEventListener('mousedown', event => {
    if (event.target.matches('input[type="range"]') && pointerTarget !== event.target) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  dialog.addEventListener('click', () => { pointerTarget = null; });

  return panel => {
    const next = panel && cards[panel.id] ? panel : null;
    if (next === active) return !!active;
    pointerTarget = outside = null;
    if (active) {
      statusHome.replaceWith(byId(cards[active.id][1]));
      if (!next) {
        dialog.close();
        dialog.after(dock);
        dock.classList.remove('device-card-open');
        if (!panel) restoreDeck(origin);
        origin = null;
      }
    }
    active = next;
    if (!next) return false;
    const [title, status, close] = cards[next.id];
    dialog.setAttribute('aria-labelledby', title);
    statusHome = document.createComment('connection status');
    byId(status).before(statusHome);
    byId(close).before(byId(status));
    next.scrollTop = 0;
    next.querySelector('.panel-body').scrollTop = 0;
    dock.hidden = false;
    dock.classList.add('device-card-open');
    if (!dialog.open) {
      origin = {
        mode: state.currentMode, floor: state.activeFloorId, compact: deckDialog.open,
        scroll: deck.scrollTop, focus: deck.contains(document.activeElement) ? document.activeElement : null,
      };
      if (deckDialog.open) deckDialog.close();
      dialog.append(dock);
      dialog.show();
    }
    byId(close).focus({ preventScroll: true });
    return true;
  };
}
