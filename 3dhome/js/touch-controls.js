// Activate touch controls on release even when a preceding drag suppresses the
// browser's compatibility click. Mouse and keyboard keep the native click path.
export function initTouchControls() {
  const pointers = new Map();
  let blocked = false, pendingClicks = [], mouseClicks = [], mousePress = null;
  const prune = records => records.filter(record => performance.now() - record.time <= 900).slice(-32);
  const clickRecord = event => ({ id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() });
  const match = (records, event, usePointerId = true) => records.findIndex(record =>
    (!usePointerId || !Number.isFinite(event.pointerId) || event.pointerId <= 0 || record.id === event.pointerId)
      && Math.hypot(event.clientX - record.x, event.clientY - record.y) <= 12);
  const clear = () => {
    const canceled = [...pointers.values()].filter(current => current.control).map(current => ({
      id: current.id, x: current.lastX, y: current.lastY, time: performance.now(),
    }));
    pendingClicks = prune([...pendingClicks, ...canceled]);
    pointers.clear(); blocked = false; mouseClicks = []; mousePress = null;
  };
  const resolveControl = current => {
    const control = current.control.isConnected ? current.control : current.controlId ? document.getElementById(current.controlId) : null;
    if (!control?.isConnected || control.disabled || control.tagName !== current.tagName || control.checkVisibility?.() === false) return null;
    if (current.rowId && control.closest('.floor-scene-row')?.dataset.id !== current.rowId) return null;
    return control;
  };
  window.addEventListener('pointerdown', event => {
    pendingClicks = prune(pendingClicks);
    mouseClicks = prune(mouseClicks);
    if (event.pointerType === 'mouse') { mousePress = clickRecord(event); return; }
    if (!['touch', 'pen'].includes(event.pointerType)) return;
    // A marker forwards the same press to the canvas. The editor now owns
    // the tap, but retain the button so its delayed native click is consumed.
    const original = pointers.get(event.pointerId);
    if (event.overlayTap && original?.control) {
      original.forwarded = true;
      return;
    }
    const control = event.target.closest?.('button, summary');
    pointers.set(event.pointerId, { id: event.pointerId, control: control && !control.disabled ? control : null,
      controlId: control?.id, tagName: control?.tagName, rowId: control?.closest('.floor-scene-row')?.dataset.id,
      x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, primary: event.isPrimary });
    if (pointers.size > 1) blocked = true;
  }, true);
  window.addEventListener('pointermove', event => {
    const current = pointers.get(event.pointerId);
    if (current) {
      current.lastX = event.clientX; current.lastY = event.clientY;
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8) current.moved = true;
    }
  }, true);
  window.addEventListener('pointerup', event => {
    if (event.pointerType === 'mouse') {
      if (mousePress?.id === event.pointerId) mouseClicks = prune([...mouseClicks, clickRecord(event)]);
      mousePress = null;
      return;
    }
    const current = pointers.get(event.pointerId);
    pointers.delete(event.pointerId);
    const canceled = blocked;
    if (!pointers.size) blocked = false;
    if (!current?.control) return;
    pendingClicks = prune([...pendingClicks, clickRecord(event)]);
    // Canceled control gestures must also reject a stray compatibility click.
    if (canceled || current.forwarded || current.moved || !current.primary) return;
    let control = resolveControl(current);
    if (!control) return;
    const bounds = control.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) return;
    event.preventDefault();
    control.focus({ preventScroll: true });
    // Blur can commit an input and replace the surrounding form. Resolve the
    // same ID again so the release never invokes a detached closure.
    control = resolveControl(current);
    control?.click();
  }, true);
  window.addEventListener('pointercancel', event => {
    const current = pointers.get(event.pointerId);
    if (current?.control) pendingClicks = prune([...pendingClicks, clickRecord(event)]);
    pointers.delete(event.pointerId);
    if (event.pointerType === 'mouse') mousePress = null;
    if (!pointers.size) blocked = false;
  }, true);
  document.addEventListener('click', event => {
    // Programmatic release clicks have detail=0. Swallow only the subsequent
    // native click, including retargeting after a dialog/control is removed.
    if (!event.isTrusted || event.detail === 0) return;
    pendingClicks = prune(pendingClicks);
    mouseClicks = prune(mouseClicks);
    const fromTouch = event.sourceCapabilities?.firesTouchEvents === true;
    const touchPointer = ['touch', 'pen'].includes(event.pointerType);
    if (!touchPointer && ((event.pointerType === 'mouse' && !fromTouch) || event.sourceCapabilities?.firesTouchEvents === false)) {
      const mouseIndex = match(mouseClicks, event, false);
      if (mouseIndex >= 0) mouseClicks.splice(mouseIndex, 1);
      return;
    }
    // Older engines expose a MouseEvent for both mouse and touch clicks. A real
    // mouse pointer sequence takes priority unless touch provenance is explicit.
    if (!fromTouch && !touchPointer) {
      const mouseIndex = match(mouseClicks, event, false);
      if (mouseIndex >= 0) { mouseClicks.splice(mouseIndex, 1); return; }
    }
    const index = match(pendingClicks, event);
    if (index < 0) return;
    pendingClicks.splice(index, 1);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
}
