import { clearUndo, historyState, performRedo, performUndo, pushUndo, setUndoApplier } from "../js/undo.js";

let value = 0;
let passed = 0;
function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed++;
}
setUndoApplier((action) => {
  value += action.delta;
  return { delta: -action.delta };
});

clearUndo();
value = 3;
pushUndo({ delta: -3 });
performUndo();
assert(value === 0 && historyState().redo === 1, "undo must apply and populate redo");
performRedo();
assert(value === 3 && historyState().undo === 1, "redo must restore and populate undo");
performUndo();
pushUndo({ delta: 5 });
assert(historyState().redo === 0, "a new edit must clear redo history");

clearUndo();
pushUndo({ delta: 1 });
setUndoApplier(() => null);
performUndo();
assert(historyState().undo === 1, "an unapplied action must remain in its source stack");

clearUndo();
assert(historyState().undo === 0 && historyState().redo === 0, "clear must empty both stacks");

console.log(`Undo history: ${passed} passed, 0 failed`);
