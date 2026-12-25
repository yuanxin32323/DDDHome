/**
 * Central mutable app state.
 * Modules import and mutate this object — single source of truth.
 */
import { normalizeModelPalette } from "./model-palette.js";

export const state = {
  linkWallEnds: false,
  controlOnly: false,
  familyMode: false,
  // ids
  idSeq: 1,

  // scene content (active floor)
  devices: [],
  deviceCollections: [],
  selectedCollectionId: null,
  expandedCollectionId: null,
  zones: [],
  selectedZoneId: null,
  floorBounds: null,
  floorHeight: undefined,
  sceneTags: [],
  showDims: true,

  // multi-floor
  modelPalette: normalizeModelPalette(),
  floorsStore: [],
  activeFloorId: null,
  showAllFloors: false,

  // editor
  editMode: false,
  currentTool: "select",
  /** @type {null | "translate" | "rotate" | "scale"} */
  gizmoMode: null,
  selected: null,
  selectionSource: null,
  snapEnabled: true,
  wallDrawStart: null,
  rectDrawStart: null,
  pendingFurnitureType: null,
  transformDragging: false,

  // view
  viewMode: "3d", // "3d" | "plan"
  viewTweening: false,
  orthoHalfHeight: 8,
  currentMode: "lighting", // bottom tabs: lighting | devices | security | env
  lastPreviewMode: "lighting",
  /** @type {null|'reading'|'entertainment'|'away'|'sleep'} */
  sceneMode: null, // 情景模式 (DDDHome)
  selectedDeviceId: null,
  suppressHaWrite: false,
};

export function nextId(prefix) {
  return `${prefix}-${state.idSeq++}`;
}

export function nextFloorId() {
  return `floor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function defaultFloorName() {
  return `${state.floorsStore.length + 1}F`;
}

export function bumpIdSeqFromLists(...lists) {
  let maxN = state.idSeq;
  for (const list of lists) {
    for (const item of list) {
      const id = typeof item === "string" ? item : item?.id;
      const m = String(id || "").match(/(\d+)$/);
      if (m) maxN = Math.max(maxN, Number(m[1]) + 1);
    }
  }
  state.idSeq = maxN;
}
