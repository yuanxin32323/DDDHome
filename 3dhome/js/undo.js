/**
 * Lightweight undo stack. apply handlers registered from main to avoid cycles.
 */
import { toast } from "./utils.js";

const UNDO_MAX = 40;
let stack = [];
let redoStack = [];
const histories = new Map();
let currentFloor;
export function forgetFloorHistory(id) {
  histories.delete(id);
  if (currentFloor === id) {
    currentFloor = null;
    clearUndo();
  }
}
export function useFloorHistory(id, { reset = false } = {}) {
  if (reset) histories.clear();
  else if (currentFloor === id) return;
  else if (currentFloor) histories.set(currentFloor, {stack,redoStack});
  currentFloor = id;
  const past = histories.get(id);
  histories.delete(id);
  stack = past?.stack || [];
  redoStack = past?.redoStack || [];
  notifyHistory();
}
let quiet = false;
const listeners = new Set();
export function onHistoryChange(listener) {
  listeners.add(listener);
  listener(historyState());
  return () => listeners.delete(listener);
}
function notifyHistory() {
  for (const listener of listeners) listener(historyState());
}
/** @type {null | ((action: object) => void)} */
let applyHandler = null;

export function setUndoApplier(fn) {
  applyHandler = fn;
}

export function pushUndo(action) {
  if (quiet || !action) return;
  stack.push(action);
  if (stack.length > UNDO_MAX) stack.shift();
  redoStack.length = 0;
  notifyHistory();
  if (typeof document !== 'undefined') document.dispatchEvent(new Event('layout-edited'));
}

export function clearUndo() {
  stack.length = 0;
  redoStack.length = 0;
  notifyHistory();
}

function perform(source, destination, emptyMessage) {
  const action = source[source.length - 1];
  if (!action) {
    toast(emptyMessage);
    return;
  }
  if (!applyHandler) {
    toast("撤销系统未就绪");
    return;
  }
  quiet = true;
  try {
    const inverse = applyHandler(action);
    if (inverse) {
      source.pop();
      destination.push(inverse);
      if (destination.length > UNDO_MAX) destination.shift();
    }
  } catch {
    toast("操作失败，历史记录已保留");
  } finally {
    quiet = false;
    notifyHistory();
  }
}

export function performUndo() {
  perform(stack, redoStack, "没有可撤销的操作");
}

export function performRedo() {
  perform(redoStack, stack, "没有可重做的操作");
}

export function historyState() {
  return { undo: stack.length, redo: redoStack.length };
}

export function isUndoQuiet() {
  return quiet;
}
