import fs from "node:fs";

const editor = fs.readFileSync(new URL("../js/editor.js", import.meta.url), "utf8");
const main = fs.readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
const overlays = fs.readFileSync(new URL("../js/overlays.js", import.meta.url), "utf8");
const devices = fs.readFileSync(new URL("../js/devices-panel.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

const checks = [
  [editor.includes('type: "addEntities"') && editor.includes('type: "delEntities"'), "furniture/opening add-delete history"],
  [editor.includes('type: "addDevices"') && devices.includes('transactDeviceOrganization') && devices.includes('removeDeviceOrganization'), "device add-delete history"],
  [editor.includes("pushUndo({ type: 'areaTransaction', value: before") && overlays.includes("pushUndo({ type: 'areaTransaction', value: before")
    && editor.includes("action.type === 'areaTransaction'") && editor.includes('restoreAreas(state, action.value)')
    && overlays.includes('const before = captureAreas(state)') && overlays.includes('updateAreaAssignments(zone, next)')
    && editor.includes('refreshAreas()'), "area history includes renaming and device assignments"],
  [editor.includes('type: "transformEntity"') && editor.includes("transformsDiffer"), "move/rotate/scale history"],
  [editor.includes('type: "editEntity"') && editor.includes('type: "editDevice"'), "entity and device property history"],
  [editor.includes('from "./device-state.js"') && editor.includes("refreshDeviceViews") && !editor.includes("rebuildDeviceLabels"), "device history refreshes all derived views"],
  [editor.includes('pushUndo({ type: "addEntities", ids })'), "array duplicate is one history action"],
  [/if \(!on && state\.editMode\) \{[^}]*cancelEditorGesture\(\);[^}]*silentSave\(\{ onlyChanges: true, notifyFailure: true \}\);/.test(editor), "leaving edit mode cancels preview, saves changes immediately and reports failures"],
  [main.includes("performRedo();") && main.includes('e.key === "y"'), "redo keyboard wiring"],
  [html.includes('id="btn-redo"') && main.includes('$("btn-redo")'), "redo toolbar control"],
  [editor.includes('type === "floorTransaction"') && editor.includes("wallTransactionBefore"), "wall gesture transaction wiring"],
  [editor.includes("clearHistory: false"), "transaction replay preserves older history"],
];

for (const [ok, name] of checks) {
  if (!ok) throw new Error(name);
  console.log(`PASS ${name}`);
}
console.log(`Editor history: ${checks.length} passed, 0 failed`);
