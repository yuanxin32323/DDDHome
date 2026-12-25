import { state } from './state.js';

/** Cross-canvas touches cancel editing until every finger is released. */
export function initEditorSurfaces() {
  const touches = new Map();
  let blocked = false;
  window.addEventListener('pointerdown', event => {
    if (!state.editMode || event.pointerType !== 'touch') return;
    const surface = event.target.closest?.('#editor-mini-preview') ? 'preview'
      : event.target.closest?.('#canvas-wrap, #gizmo-bubble') ? 'main' : 'ui';
    touches.set(event.pointerId, surface);
    const active = new Set(touches.values());
    if (active.has('preview') && active.has('main')) {
      blocked = true;
      document.dispatchEvent(new Event('editor-gesture-cancel'));
      document.dispatchEvent(new Event('editor-cross-canvas-gesture'));
    }
    if (blocked) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, { capture: true, passive: false });
  window.addEventListener('pointermove', event => {
    if (blocked && touches.has(event.pointerId)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, { capture: true, passive: false });
  const release = event => {
    touches.delete(event.pointerId);
    if (blocked && !touches.size) { blocked = false; document.dispatchEvent(new Event('editor-cross-canvas-release')); }
  };
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  const clear = () => { touches.clear(); blocked = false; document.dispatchEvent(new Event('editor-cross-canvas-release')); };
  window.addEventListener('blur', clear);
  document.addEventListener('device-edit-mode-change', clear);
}
