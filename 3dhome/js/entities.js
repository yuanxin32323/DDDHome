/**
 * Walls, furniture, floor plates — scene entity CRUD.
 */
import * as THREE from "three";
import { animatedFurniture, buildFurnitureParts, setCurtainOpenness } from "./furniture.js";
import { FURNITURE_DEVICE_DOMAINS, furnitureName, supportsPowerFeedback } from "./defaults.js";
import { WALL_H, WALL_T } from "./constants.js";
import { state, nextId } from "./state.js";
import {
  floorsGroup,
  wallsGroup,
  furnitureGroup,
  entities,
  matFloor,
  matWall,
  matWallEdge,
  matOpeningFrame,
  matOpeningPlan,
  PLAN_EDGE_LAYER,
  PERSPECTIVE_EDGE_LAYER,
  requestRender,
} from "./scene.js";
import { pushUndo } from "./undo.js";
import { nodeKey, projectPointToSegment } from "./draw-geom.js";
import { openingCutsForWall, floorShapeGeometry, joinedWallBoxes } from './floor-geometry.js';
import { finishFloor } from './floor-finish.js';
import { openingTrim } from './opening-trim.js';

const JOIN_EPS = 0.12;
const wallJoinIndex = new Map();
let openingRebuildQueued = false;

const wallGeoCache = new Map();

function qn(n) {
  return Math.round(n * 1000) / 1000;
}

function disposeMeshGeo(obj) {
  obj.traverse?.((c) => {
    const g = c.geometry;
    if (!g || g.userData?.shared) return;
    g.dispose?.();
  });
  const g = obj.geometry;
  if (g && !g.userData?.shared) g.dispose?.();
}

function joinKeys(x, z) {
  return [nodeKey(x, z, 0.05), nodeKey(x, z, 0.1)];
}

function indexAdd(wall) {
  const ep = wallEndpoints(wall);
  const keys = [];
  for (const [x, z] of [
    [ep.x1, ep.z1],
    [ep.x2, ep.z2],
  ]) {
    for (const k of joinKeys(x, z)) {
      let set = wallJoinIndex.get(k);
      if (!set) {
        set = new Set();
        wallJoinIndex.set(k, set);
      }
      set.add(wall);
      keys.push(k);
    }
  }
  wall.userData.joinKeys = keys;
}

function indexRemove(wall) {
  const keys = wall.userData?.joinKeys;
  if (!keys) {
    for (const set of wallJoinIndex.values()) set.delete(wall);
    return;
  }
  for (const k of keys) {
    const set = wallJoinIndex.get(k);
    if (!set) continue;
    set.delete(wall);
    if (!set.size) wallJoinIndex.delete(k);
  }
  wall.userData.joinKeys = null;
}

export function reindexWall(wall) {
  if (!wall || wall.userData?.kind !== "wall") return;
  indexRemove(wall);
  indexAdd(wall);
}

function wallsNearPoint(x, z) {
  const out = new Set();
  for (const k of joinKeys(x, z)) {
    const set = wallJoinIndex.get(k);
    if (set) for (const w of set) out.add(w);
  }
  return out;
}

function neighborsOf(wall) {
  const ep = wallEndpoints(wall);
  const out = new Set();
  for (const w of wallsNearPoint(ep.x1, ep.z1)) if (w !== wall) out.add(w);
  for (const w of wallsNearPoint(ep.x2, ep.z2)) if (w !== wall) out.add(w);
  return out;
}

export function meshBox(w, h, d, mat, x = 0, y = 0, z = 0) {
  const key = `b:${qn(w)}:${qn(h)}:${qn(d)}`;
  let geo = wallGeoCache.get(key);
  if (!geo) {
    geo = new THREE.BoxGeometry(w, h, d);
    geo.userData.shared = true;
    wallGeoCache.set(key, geo);
  }
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Box without the -Y cap so wall bottoms do not z-fight the floor plate. */
function wallBoxGeometry(w, h, d) {
  const key = `w:${qn(w)}:${qn(h)}:${qn(d)}`;
  let g = wallGeoCache.get(key);
  if (g) return g;
  g = new THREE.BoxGeometry(w, h, d);
  const idx = g.index;
  if (idx) {
    const bottom = g.groups.find((gr) => gr.materialIndex === 3);
    if (bottom) {
      const src = Array.from(idx.array);
      src.splice(bottom.start, bottom.count);
      g.setIndex(src);
      g.clearGroups();
    }
  }
  g.userData.shared = true;
  wallGeoCache.set(key, g);
  return g;
}

function meshWallBox(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(wallBoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}

function addWallEdges(group, length, height, thickness, padS, padE, openings) {
  // Match the silver cap's end allowances to its width, while the solid
  // wall and its pick proxy retain their full dimensions in both modes.
  const ratio = .55;
  const width = length + (padS + padE + .012) * ratio;
  const offset = (padE - padS) * ratio / 2;
  const trim = openings.length && openingTrim(length, height, thickness, openings);
  const cap = meshBox(width, .0102, thickness * ratio, matWallEdge, offset, height + .005, 0);
  cap.castShadow = cap.receiveShadow = false;
  cap.userData.wallEdge = true;
  group.add(cap);
  if (!trim) return;

  // Keep the continuous top profile in perspective. In plan, break the
  // silver line at each opening so the symbols read even on opaque walls.
  cap.layers.set(PERSPECTIVE_EDGE_LAYER);
  function addDetail(mesh, layer, openingDetail = false) {
    mesh.layers.set(layer);
    mesh.userData.wallEdge = true; // decorative, never a light blocker
    mesh.userData.openingDetail = openingDetail;
    mesh.raycast = () => {};
    group.add(mesh);
  }
  let cursor = offset - width / 2;
  function spanTo(end) {
    if (end - cursor < .001) return;
    const strip = new THREE.Mesh(cap.geometry, matWallEdge);
    strip.position.set((cursor + end) / 2, cap.position.y, 0);
    strip.scale.x = (end - cursor) / width;
    addDetail(strip, PLAN_EDGE_LAYER);
  }
  for (const gap of trim.gaps) {
    spanTo(gap.left);
    cursor = Math.max(cursor, gap.right);
  }
  spanTo(offset + width / 2);
  addDetail(new THREE.Mesh(trim.frame, matOpeningFrame), PERSPECTIVE_EDGE_LAYER, true);
  addDetail(new THREE.Mesh(trim.plan, matOpeningPlan), PLAN_EDGE_LAYER, true);
}

// Invisible but raycastable slab so plan-view wall picks are not hairline-thin.
const matWallPick = new THREE.MeshBasicMaterial({ visible: false });

function addWallPickProxy(group, meshLen, thickness, shift = 0) {
  const pickDepth = Number(thickness) || WALL_T;
  const m = meshBox(meshLen, 0.12, pickDepth, matWallPick, shift, 0.06, 0);
  m.castShadow = false;
  m.receiveShadow = false;
  m.userData.wallPickProxy = true;
  group.add(m);
}

export function markSelectable(root) {
  root.traverse((c) => {
    if (c.isMesh) c.userData.entityRoot = root;
  });
}

export function wallEndpoints(obj) {
  const u = obj.userData;
  const half = u.length / 2;
  const dirX = Math.cos(obj.rotation.y);
  const dirZ = -Math.sin(obj.rotation.y);
  return {
    x1: obj.position.x - dirX * half,
    z1: obj.position.z - dirZ * half,
    x2: obj.position.x + dirX * half,
    z2: obj.position.z + dirZ * half,
  };
}

export function createWall(x1, z1, x2, z2, opts = {}) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let length = Math.hypot(dx, dz);
  // Loading a short imported segment must not move its saved endpoints.
  if (length < 0.15 && !(opts.preserveLength && length > 0)) length = 0.15;
  const height = opts.height ?? state.floorHeight ?? WALL_H;
  const thickness = WALL_T;
  const cx = (x1 + x2) / 2;
  const cz = (z1 + z2) / 2;
  const rotY = -Math.atan2(dz, dx);

  const group = new THREE.Group();
  group.position.set(cx, 0, cz);
  group.rotation.y = rotY;

  const id = opts.id || nextId("wall");
  group.userData = {
    kind: "wall",
    id,
    name: opts.name || "墙体",
    length,
    height,
    thickness,
    editable: true,
  };
  fillWallMeshes(group, length, height, thickness, opts.openings || []);
  markSelectable(group);
  wallsGroup.add(group);
  entities.set(id, group);
  indexAdd(group);
  if (opts.skipJoin !== true) {
    for (const other of neighborsOf(group)) rebuildWallGeometry(other);
  }
  if (opts.recordUndo !== false) pushUndo({ type: "addWalls", ids: [id] });
  requestRender();
  return group;
}

export function collectOpeningsForWall(wall) {
  const ep = wallEndpoints(wall);
  const list = [];
  for (const [, obj] of entities) {
    const k = obj.userData?.kind;
    if (k !== "door" && k !== "window") continue;
    list.push({ ...obj.userData, x: obj.position.x, z: obj.position.z });
  }
  return openingCutsForWall({ ...wall.userData, ...ep }, list);
}

function endJoinPad(group, which) {
  const ep = wallEndpoints(group);
  const px = which === "start" ? ep.x1 : ep.x2;
  const pz = which === "start" ? ep.z1 : ep.z2;
  const thick = group.userData.thickness || WALL_T;
  for (const other of wallsNearPoint(px, pz)) {
    if (other === group) continue;
    const o = wallEndpoints(other);
    const d1 = Math.hypot(px - o.x1, pz - o.z1);
    const d2 = Math.hypot(px - o.x2, pz - o.z2);
    if (Math.min(d1, d2) > JOIN_EPS) continue;
    const ot = other.userData.thickness || WALL_T;
    return Math.max(thick, ot) * 0.5;
  }
  return 0;
}

function fillWallMeshes(group, length, height, thickness, openings) {
  const padS = endJoinPad(group, "start");
  const padE = endJoinPad(group, "end");
  const meshLen = length + padS + padE;
  const shift = (padE - padS) / 2;
  for (const b of joinedWallBoxes(length, height, thickness, openings, padS, padE)) {
    group.add(meshWallBox(b.w, b.h, b.d, matWall, b.x, b.y, b.z));
  }
  addWallEdges(group, length, height, thickness, padS, padE, openings);
  addWallPickProxy(group, meshLen, thickness, shift);
}

export function rebuildWallGeometry(group) {
  const { length, height, thickness } = group.userData;
  while (group.children.length) {
    const c = group.children[0];
    group.remove(c);
    disposeMeshGeo(c);
  }
  fillWallMeshes(group, length, height, thickness, collectOpeningsForWall(group));
  markSelectable(group);
  requestRender();
}

export function rebuildAllWallOpenings() {
  for (const [, obj] of entities) {
    if (obj.userData?.kind === "wall") rebuildWallGeometry(obj);
  }
}

export function rebuildOpeningsFor(obj) {
  if (!obj) {
    rebuildAllWallOpenings();
    return;
  }
  const k = obj.userData?.kind;
  if (k === "wall") {
    rebuildWallGeometry(obj);
    for (const other of neighborsOf(obj)) rebuildWallGeometry(other);
    return;
  }
  if (k !== "door" && k !== "window") return;
  const px = obj.position.x;
  const pz = obj.position.z;
  const width = obj.userData.width || (k === "door" ? 0.85 : 1.2);
  for (const [, wall] of entities) {
    if (wall.userData?.kind !== "wall") continue;
    const ep = wallEndpoints(wall);
    const proj = projectPointToSegment(px, pz, ep.x1, ep.z1, ep.x2, ep.z2);
    const maxDist = Math.max(0.35, (wall.userData.thickness || WALL_T) * 0.9 + width * 0.5);
    if (proj.dist <= maxDist) rebuildWallGeometry(wall);
  }
}

export function queueOpeningRebuild() {
  if (openingRebuildQueued) return;
  openingRebuildQueued = true;
  queueMicrotask(() => {
    openingRebuildQueued = false;
    const sel = state.selected;
    if (sel?.userData?.kind === "door" || sel?.userData?.kind === "window") {
      rebuildOpeningsFor(sel);
    } else {
      rebuildAllWallOpenings();
    }
  });
}

export function syncOpeningMarkers() {
  const show = !!state.editMode;
  for (const [, obj] of entities) {
    const k = obj.userData?.kind;
    if (k !== "door" && k !== "window") continue;
    obj.visible = show;
  }
}

export function refreshOpeningMarker(obj) {
  if (!obj) return;
  const u = obj.userData;
  if (u.kind !== "door" && u.kind !== "window") return;
  const isWindow = u.kind === "window";
  const sill = isWindow ? u.sillHeight ?? .9 : 0;
  const width = u.width || (isWindow ? 1.2 : .85);
  const height = isWindow
    ? Math.min(u.height ?? 1, Math.max(.2, (entities.get(u.wallId)?.userData.height ?? state.floorHeight ?? WALL_H) - sill))
    : u.height || WALL_H;
  // Moving the sill doesn't resize the pick box. Keep its selection material
  // and move the existing mesh instead of allocating a new one on each frame.
  const current = obj.children[0];
  const size = current?.geometry?.parameters;
  if (size && qn(size.width) === qn(width) && qn(size.height) === qn(height)) {
    current.position.y = sill + height / 2;
    return;
  }
  while (obj.children.length) {
    const c = obj.children[0];
    obj.remove(c);
    disposeMeshGeo(c);
  }
  const marker = meshBox(width, height, WALL_T + 0.02, matOpening, 0, sill + height / 2, 0);
  marker.castShadow = false;
  obj.add(marker);
  markSelectable(obj);
}

export function setWallLength(group, newLen, anchor = "center") {
  newLen = Math.max(0.2, Number(newLen) || 0.2);
  const ep = wallEndpoints(group);
  let dx = ep.x2 - ep.x1;
  let dz = ep.z2 - ep.z1;
  let oldLen = Math.hypot(dx, dz) || group.userData.length || 0.2;
  let ux = dx / oldLen;
  let uz = dz / oldLen;
  if (!Number.isFinite(ux) || !Number.isFinite(uz) || oldLen < 1e-6) {
    ux = Math.cos(group.rotation.y);
    uz = -Math.sin(group.rotation.y);
  }

  let x1, z1, x2, z2;
  if (anchor === "start") {
    x1 = ep.x1;
    z1 = ep.z1;
    x2 = x1 + ux * newLen;
    z2 = z1 + uz * newLen;
  } else if (anchor === "end") {
    x2 = ep.x2;
    z2 = ep.z2;
    x1 = x2 - ux * newLen;
    z1 = z2 - uz * newLen;
  } else {
    const cx = group.position.x;
    const cz = group.position.z;
    x1 = cx - (ux * newLen) / 2;
    z1 = cz - (uz * newLen) / 2;
    x2 = cx + (ux * newLen) / 2;
    z2 = cz + (uz * newLen) / 2;
  }

  group.position.set((x1 + x2) / 2, 0, (z1 + z2) / 2);
  group.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  group.userData.length = newLen;
  group.userData._baseLength = newLen;
  group.scale.set(1, 1, 1);
  indexRemove(group);
  rebuildWallGeometry(group);
  indexAdd(group);
  for (const other of neighborsOf(group)) rebuildWallGeometry(other);
  return group;
}

/** Split a wall at an interior point so T-junctions can form closed regions. */
export function splitWallAtPoint(wall, x, z) {
  if (!wall || wall.userData?.kind !== "wall") return null;
  const ep = wallEndpoints(wall);
  const d1 = Math.hypot(x - ep.x1, z - ep.z1);
  const d2 = Math.hypot(x - ep.x2, z - ep.z2);
  if (d1 < 0.14 || d2 < 0.14) return null;
  const u = wall.userData;
  const attached = [...entities.values()].filter(obj =>
    ['door', 'window'].includes(obj.userData?.kind) && obj.userData.wallId === u.id);
  // A single opening cannot belong to both halves. Keep the original wall if
  // the proposed junction falls inside an opening instead of orphaning it.
  if (attached.some(obj => {
    const hit = projectPointToSegment(obj.position.x, obj.position.z, ep.x1, ep.z1, ep.x2, ep.z2);
    return Math.abs(hit.t * hit.length - d1) < obj.userData.width / 2 + .001;
  })) return null;
  removeWallById(u.id, { recordUndo: false });
  const a = createWall(ep.x1, ep.z1, x, z, {
    name: u.name,
    height: u.height,
    recordUndo: false,
  });
  const b = createWall(x, z, ep.x2, ep.z2, {
    name: u.name,
    height: u.height,
    recordUndo: false,
  });
  for (const opening of attached) {
    const hit = projectPointToSegment(opening.position.x, opening.position.z, ep.x1, ep.z1, ep.x2, ep.z2);
    opening.userData.wallId = (hit.t * hit.length < d1 ? a : b).userData.id;
  }
  rebuildWallGeometry(a); rebuildWallGeometry(b);
  return [a, b];
}

export function removeWallById(id, { recordUndo = false, deselectFn } = {}) {
  const obj = entities.get(id);
  if (!obj || obj.userData.kind !== "wall") return null;
  const snap = {
    id,
    name: obj.userData.name,
    height: obj.userData.height,
    thickness: obj.userData.thickness,
    ...wallEndpoints(obj),
  };
  if (state.selected === obj && deselectFn) deselectFn(false);
  const nbrs = neighborsOf(obj);
  indexRemove(obj);
  obj.parent?.remove(obj);
  disposeMeshGeo(obj);
  entities.delete(id);
  for (const other of nbrs) rebuildWallGeometry(other);
  if (recordUndo) pushUndo({ type: "delWalls", walls: [snap] });
  return snap;
}

export function createRectangleWalls(x1, z1, x2, z2, { recordUndo = true } = {}) {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minZ = Math.min(z1, z2);
  const maxZ = Math.max(z1, z2);
  if (maxX - minX < 0.3 || maxZ - minZ < 0.3) return [];
  const segs = [
    [minX, minZ, maxX, minZ],
    [maxX, minZ, maxX, maxZ],
    [maxX, maxZ, minX, maxZ],
    [minX, maxZ, minX, minZ],
  ];
  const created = [];
  const ids = [];
  for (const [a, b, c, d] of segs) {
    const w = createWall(a, b, c, d, { recordUndo: false, skipJoin: true });
    created.push(w);
    ids.push(w.userData.id);
  }
  for (const w of created) rebuildWallGeometry(w);
  if (recordUndo) pushUndo({ type: "addWalls", ids: [...ids] });
  return created;
}

export function createFurniture(type, x, z, rotY = 0, opts = {}) {
  const group = buildFurnitureParts(type);
  // y is the model origin, not its lowest face (wall-mounted parts have a local offset).
  group.position.set(x, Number.isFinite(opts.y) ? opts.y : 0, z);
  group.rotation.y = rotY;
  if (opts.scale) {
    const s = opts.scale;
    group.scale.set(s.x ?? s, s.y ?? s, s.z ?? s);
  }
  const id = opts.id || nextId("furn");
  group.userData = {
    kind: "furniture",
    id,
    type,
    name: opts.name || furnitureName(type) || type,
    editable: true,
    entityId: opts.entityId || null,
    label: opts.label ? { ...opts.label } : undefined,
    modelHidden: !!opts.modelHidden,
  };
  group.visible = !group.userData.modelHidden;
  const domain = FURNITURE_DEVICE_DOMAINS[type]?.[0];
  if (supportsPowerFeedback(type)) group.userData.feedbackDeviceId = opts.feedbackDeviceId || null;
  if (domain === "cover" && opts.openness != null) setCurtainOpenness(group, opts.openness);
  if (domain === "fan") {
    group.userData.running = !!opts.running;
    group.userData.fanSpeed = opts.fanSpeed ?? 0.5;
    animatedFurniture.add(group);
  }
  markSelectable(group);
  furnitureGroup.add(group);
  entities.set(id, group);
  requestRender();
  return group;
}

function collectWallSegmentsFrom(list) {
  const segs = [];
  if (list) {
    for (const w of list) {
      if (w && Number.isFinite(w.x1)) segs.push({ x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2 });
    }
  }
  if (segs.length) return segs;
  for (const [, obj] of entities) {
    if (obj.userData?.kind !== "wall") continue;
    const ep = wallEndpoints(obj);
    segs.push({ x1: ep.x1, z1: ep.z1, x2: ep.x2, z2: ep.z2 });
  }
  return segs;
}

function addGridLines(group, cx, cz, w, d) {
  const step = 1;
  const pts = [];
  const halfW = w / 2;
  const halfD = d / 2;
  for (let x = cx - halfW; x <= cx + halfW + 1e-6; x += step) {
    pts.push(new THREE.Vector3(x, 0.03, cz - halfD), new THREE.Vector3(x, 0.03, cz + halfD));
  }
  for (let z = cz - halfD; z <= cz + halfD + 1e-6; z += step) {
    pts.push(new THREE.Vector3(cx - halfW, 0.03, z), new THREE.Vector3(cx + halfW, 0.03, z));
  }
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x5a6575, transparent: true, opacity: 0.35 })
  );
  grid.name = "draw-grid";
  grid.frustumCulled = false;
  group.add(grid);
}

/** The editor and preview use the same finished floor, plus drawing guides in edit mode. */
export function addFloorMeshes(group, bounds = null, opts = {}) {
  const edit = opts.edit ?? !!state.editMode;
  const finish = { stacked: group !== floorsGroup, furniture: edit ? null : furnitureGroup.children };
  const segs = opts.segments || collectWallSegmentsFrom(opts.wallList);
  const plate = floorShapeGeometry(segs);
  if (plate) {
    const { geometry: geo, points: pts } = plate;
    const mesh = new THREE.Mesh(geo, matFloor);
    mesh.position.y = -0.004;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    finishFloor(mesh, pts, segs, finish);
    if (edit) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
      addGridLines(group, (minX + maxX) / 2, (minZ + maxZ) / 2, maxX - minX, maxZ - minZ);
    }
    return;
  }

  let w = 9.2;
  let d = 6.6;
  let cx = 0;
  let cz = -0.3;
  const pad = edit ? 0.3 : 0;
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2);
    maxX = Math.max(maxX, s.x1, s.x2);
    minZ = Math.min(minZ, s.z1, s.z2);
    maxZ = Math.max(maxZ, s.z1, s.z2);
  }
  if (Number.isFinite(minX)) {
    w = Math.max(2, maxX - minX + pad * 2);
    d = Math.max(2, maxZ - minZ + pad * 2);
    cx = (minX + maxX) / 2;
    cz = (minZ + maxZ) / 2;
  } else if (bounds) {
    w = Math.max(2, bounds.maxX - bounds.minX + pad * 2);
    d = Math.max(2, bounds.maxZ - bounds.minZ + pad * 2);
    cx = (bounds.minX + bounds.maxX) / 2;
    cz = (bounds.minZ + bounds.maxZ) / 2;
  }
  const main = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), matFloor);
  main.position.set(cx, -.004, cz);
  const corners = [[-1,-1], [1,-1], [1,1], [-1,1]].map(([x,z]) =>
    ({ x: cx + x * w / 2, z: cz + z * d / 2 }));
  finishFloor(main, corners, segs, finish);
  main.castShadow = false;
  main.receiveShadow = true;
  group.add(main);
  if (edit) addGridLines(group, cx, cz, w, d);
}

export function buildFloors(bounds = null, opts = {}) {
  while (floorsGroup.children.length) {
    const c = floorsGroup.children[0];
    floorsGroup.remove(c);
    disposeMeshGeo(c);
  }
  addFloorMeshes(floorsGroup, bounds, opts);
  requestRender();
}

export function unregisterEntity(obj) {
  if (!obj) return;
  if (obj.userData?.kind === "wall") indexRemove(obj);
  animatedFurniture.delete(obj);
}

export function clearEntities() {
  for (const [, obj] of entities) {
    obj.parent?.remove(obj);
    disposeMeshGeo(obj);
  }
  entities.clear();
  wallJoinIndex.clear();
  animatedFurniture.clear();
  while (wallsGroup.children.length) wallsGroup.remove(wallsGroup.children[0]);
  while (furnitureGroup.children.length) furnitureGroup.remove(furnitureGroup.children[0]);
  requestRender();
}

// ---------------------------------------------------------------------------
// Doors & Windows
// ---------------------------------------------------------------------------

const matOpening = new THREE.MeshBasicMaterial({
  color: 0xb8d0d7,
  transparent: true,
  opacity: 0.045,
  side: THREE.DoubleSide,
  depthWrite: false,
});

/**
 * Create a door entity.
 * @param {number} x - world X
 * @param {number} z - world Z
 * @param {number} rotY - rotation Y (radians)
 * @param {object} opts - { id, name, width, height, openAngle }
 */
export function createDoor(x, z, rotY = 0, opts = {}) {
  const w = opts.width ?? 0.85;
  const h = opts.height ?? WALL_H;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotY;
  const id = opts.id || nextId("door");
  group.userData = {
    kind: "door",
    id,
    name: opts.name || "门",
    width: w,
    height: h,
    openAngle: opts.openAngle || 0,
    wallId: opts.wallId || null,
    editable: true,
  };
  refreshOpeningMarker(group);
  furnitureGroup.add(group);
  entities.set(id, group);
  group.visible = !!state.editMode;
  requestRender();
  return group;
}

/**
 * Create a window entity.
 * @param {number} x - world X
 * @param {number} z - world Z
 * @param {number} rotY - rotation Y (radians)
 * @param {object} opts - { id, name, width, height, sillHeight }
 */
export function createWindow(x, z, rotY = 0, opts = {}) {
  const w = opts.width ?? 1.2;
  const h = opts.height ?? 1.0;
  const sill = opts.sillHeight ?? 0.9;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotY;
  const id = opts.id || nextId("win");
  group.userData = {
    kind: "window",
    id,
    name: opts.name || "窗户",
    width: w,
    height: h,
    sillHeight: sill,
    wallId: opts.wallId || null,
    editable: true,
  };
  refreshOpeningMarker(group);
  furnitureGroup.add(group);
  entities.set(id, group);
  group.visible = !!state.editMode;
  requestRender();
  return group;
}

/** Set door open angle (radians) — openings have no swinging panel. */
export function setDoorOpenAngle(doorObj, angle) {
  if (doorObj?.userData) doorObj.userData.openAngle = angle;
}

export function computeBoundsFromWalls(pad = 0.4) {
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  let any = false;
  for (const [, obj] of entities) {
    if (obj.userData?.kind !== "wall") continue;
    any = true;
    const ep = wallEndpoints(obj);
    minX = Math.min(minX, ep.x1, ep.x2);
    maxX = Math.max(maxX, ep.x1, ep.x2);
    minZ = Math.min(minZ, ep.z1, ep.z2);
    maxZ = Math.max(maxZ, ep.z1, ep.z2);
  }
  if (!any) return null;
  return {
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
  };
}
