/**
 * Pure floor-store helpers (no Three.js).
 * Commit a live snapshot into the store without touching other floors.
 */
import { zoneEnvironmentFields } from './zone-bindings.js';
import { WALL_T } from './constants.js';

export function cloneZoneSnapshot({ points, environment, ...zone }) {
  return {
    ...zone,
    ...zoneEnvironmentFields(environment),
    points: Array.isArray(points) ? points.map(p => ({ ...p })) : [],
  };
}

export function cloneFloorSnapshot(f = {}) {
  return {
    id: f.id,
    name: f.name,
    ...(Number.isFinite(f.displayOrder) ? { displayOrder: f.displayOrder } : {}),
    ...(Number.isFinite(f.floorHeight) ? { floorHeight: f.floorHeight } : {}),
    sceneTags: (f.sceneTags || []).map(tag => ({ ...tag })),
    walls: (f.walls || []).map((w) => ({ ...w, thickness: WALL_T })),
    furniture: (f.furniture || []).map((x) => ({
      ...x,
      scale: x.scale && typeof x.scale === "object" ? { ...x.scale } : x.scale,
      ...(x.label ? { label: { ...x.label } } : {}),
    })),
    doors: (f.doors || []).map((d) => ({ ...d })),
    windows: (f.windows || []).map((w) => ({ ...w })),
    devices: (f.devices || []).map((d) => ({ ...d, ...(d.scale ? { scale: { ...d.scale } } : {}), ...(d.label ? { label: { ...d.label } } : {}) })),
    deviceCollections: (f.deviceCollections || []).map((c) => ({ ...c })),
    zones: (f.zones || []).map(cloneZoneSnapshot),
    floorBounds: f.floorBounds ? { ...f.floorBounds } : null,
  };
}

export function snapshotHasContent(s) {
  return !!(
    s &&
    ((s.walls && s.walls.length) ||
      (s.furniture && s.furniture.length) ||
      (s.doors && s.doors.length) ||
      (s.windows && s.windows.length) ||
      (s.devices && s.devices.length) ||
      (s.zones && s.zones.length))
  );
}

/** Skip commits that would wipe a floor while the live scene is not the source of truth. */
export function shouldCommitSnapshot(prev, snap, flags = {}) {
  if (flags.showAll || flags.tweening || flags.authoritative === false) return false;
  if (snapshotHasContent(prev) && !snapshotHasContent(snap) && !flags.editMode) return false;
  return true;
}

/** Write snapshot into `activeId` only; other floors stay intact. */
export function commitFloorIntoStore(store, activeId, snapshot) {
  if (!Array.isArray(store) || !activeId) return store || [];
  const idx = store.findIndex((f) => f.id === activeId);
  if (idx < 0) return store;
  const next = store.slice();
  next[idx] = cloneFloorSnapshot({
    ...snapshot,
    id: store[idx].id,
    name: store[idx].name,
    displayOrder: store[idx].displayOrder,
  });
  return next;
}

export function floorsInDisplayOrder(floors) {
  return [...floors].reverse().sort((a, b) => (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity));
}
