/**
 * Security zone meshes on the floor plate.
 */
import * as THREE from "three";
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { state } from "./state.js";
import { requestRender, zonesGroup, home } from "./scene.js";
import { zoneStatus } from "./home-logic.js";
import { floorStackOffset } from './floor-height.js';
import { AREA_FILL_COLOR, AREA_FILL_TRANSPARENCY, areaFillOverrides, areaNameBox } from './areas.js';

const matIdle = new THREE.MeshBasicMaterial({
  color: AREA_FILL_COLOR,
  transparent: true,
  opacity: (100 - AREA_FILL_TRANSPARENCY) / 100,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const matHot = new THREE.MeshBasicMaterial({
  color: 0xff3344,
  transparent: true,
  opacity: 0.38,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const matEdgeIdle = new THREE.LineBasicMaterial({ color: 0x7a8899, transparent: true, opacity: 0.55 });
const matEdgeHot = new THREE.LineBasicMaterial({ color: 0xff5566, transparent: true, opacity: 0.95 });
const selectionStyle = { color: 0x73e4c2, transparent: true, depthWrite: false, toneMapped: false, fog: false };
const matSelectionFill = new THREE.MeshBasicMaterial({ ...selectionStyle, opacity: .18 });
const matSelectionEdge = new LineMaterial({ ...selectionStyle, linewidth: 3, depthTest: false, alphaToCoverage: true });
// The list and the canvas use the same per-floor palette. No editor colour is saved.
const edgeColors = ['#55bdff', '#f4bd57', '#bb9bff', '#5ddbd4', '#ff91bf', '#b4d96a'];
export const zoneEdgeColor = index => edgeColors[index % edgeColors.length];
const editorStroke = (color, linewidth) => new LineMaterial({
  ...selectionStyle, color, linewidth, depthTest: false, alphaToCoverage: true,
});
const edgeStrokes = edgeColors.map(color => editorStroke(color, 2));
const edgeAlarm = editorStroke(0xff5566, 2.5);
const edgeContrast = editorStroke(0x172437, 4.5);
const matUnknown = matIdle.clone();
matUnknown.color.set(0xffad42);
matUnknown.opacity = .26;
const edgeUnknown = new THREE.LineBasicMaterial({ color: 0xffad42, transparent: true, opacity: .85 });
let getEntityState = () => undefined;
export function registerZoneHooks(hooks) { getEntityState = hooks.getEntityState || getEntityState; }

// Selections and sensor updates rebuild the fills often. Reuse rasterized
// names only while they belong to the current editing floor.
const nameTextures = new Map();
function releaseUnusedNames(used) {
  for (const [name, texture] of nameTextures) {
    if (used?.has(name)) continue;
    texture.dispose();
    nameTextures.delete(name);
  }
}

function drawName(name) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '500 80px "Microsoft YaHei", system-ui, sans-serif';
  ctx.font = font;
  // Match the editor's 80 character field and bound texture sizes on imported floors.
  const chars = Array.from(name.slice(0, 160)).slice(0, 80);
  const rows = Math.max(1, Math.ceil(ctx.measureText(chars.join('')).width / 640));
  const perLine = Math.ceil(chars.length / rows);
  const lines = [];
  for (let i = 0; i < chars.length; i += perLine) lines.push(chars.slice(i, i + perLine).join(''));
  canvas.width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 16;
  canvas.height = 104 * lines.length;
  ctx.font = font;
  ctx.fillStyle = '#c4c9ce';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, (i + .5) * 104));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function addFloorName(mesh, zone, used) {
  const name = String(zone.name ?? '').trim();
  if (!name) return;
  used.add(name);
  if (!nameTextures.has(name)) nameTextures.set(name, drawName(name));
  const map = nameTextures.get(name);
  const { width, height } = map.image;
  const box = areaNameBox(zone.points, width / height, height / 240);
  const text = new THREE.Mesh(new THREE.PlaneGeometry(box.width, box.height),
    new THREE.MeshBasicMaterial({ map, transparent: true, opacity: .86, depthWrite: false, toneMapped: false, fog: false }));
  text.name = name;
  text.userData = { kind: 'zone-name', zoneOwnMaterial: true };
  text.position.set(box.x, -box.z, .006); // The parent fill is already rotated onto the floor.
  text.renderOrder = mesh.renderOrder + 2;
  text.raycast = () => {};
  mesh.add(text);
}

// Draw over the original fill so selecting a zone never changes its saved
// appearance or hides an alarm. Line2 keeps the perimeter legible at any zoom.
function addEditorOutline(mesh, line, index, selected) {
  function attach(parent, overlay, order) {
    overlay.userData.kind = selected ? 'zone-selection' : 'zone-outline';
    overlay.renderOrder = order;
    overlay.raycast = () => {};
    parent.add(overlay);
  }
  if (selected && !mesh.userData.occupied) attach(mesh, new THREE.Mesh(mesh.geometry, matSelectionFill), 1);
  const material = selected ? matSelectionEdge : mesh.userData.occupied ? edgeAlarm : edgeStrokes[index % edgeStrokes.length];
  const outline = new Line2(new LineGeometry().fromLine(line), material);
  const order = selected ? 6 : mesh.userData.occupied ? 4 : 2;
  attach(line, outline, order + 1);
  attach(outline, new Line2(outline.geometry, edgeContrast), order);
}

function clearZones() {
  while (zonesGroup.children.length) {
    const ch = zonesGroup.children[0];
    zonesGroup.remove(ch);
    ch.traverse((o) => {
      if (o.geometry && o.geometry !== o.parent?.geometry) o.geometry.dispose();
      if (o.userData.zoneOwnMaterial) o.material?.dispose?.();
    });
  }
}

function shapeFromPoints(points) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, -points[0].z);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i].x, -points[i].z);
  shape.closePath();
  return shape;
}

// Keep the shared defaults and the alarm pulse untouched. A custom fill gets
// its own material, just like each independently fading stacked floor.
function applyIdleFill(mesh, zone) {
  if (mesh.userData.occupied || mesh.userData.unknown) return;
  const { fillColor, fillTransparency } = areaFillOverrides(zone);
  if (!mesh.userData.zoneOwnMaterial) {
    if (!fillColor && fillTransparency === undefined) return;
    mesh.material = matIdle.clone();
    mesh.userData.zoneOwnMaterial = true;
  }
  mesh.material.color.set(fillColor ?? AREA_FILL_COLOR);
  mesh.material.opacity = (100 - (fillTransparency ?? AREA_FILL_TRANSPARENCY)) / 100;
  mesh.userData.idleOpacity = mesh.material.opacity;
}

export function updateZoneFill(zone) {
  const mesh = zonesGroup.children.find(({ userData: data }) =>
    data.kind === 'zone' && !data.zoneStacked && data.floorId === state.activeFloorId && data.zoneId === zone.id);
  if (!mesh) return;
  applyIdleFill(mesh, zone);
  requestRender();
}

function stackedLifts() {
  const lifts = new Map();
  for (const item of home.children) {
    if (item.userData.isStackedFloor) lifts.set(item.userData.floorId, item);
  }
  return lifts;
}

export function rebuildZoneMeshes() {
  clearZones();
  const usedNames = new Set();
  const security = state.currentMode === "security" || state.editMode;
  const lifts = stackedLifts();
  const stacked = state.showAllFloors || lifts.size > 0;
  const floors = stacked ? state.floorsStore : [{ id: state.activeFloorId, zones: state.zones, devices: state.devices }];
  floors.forEach((floor, index) => {
  const offset = stacked ? (lifts.get(floor.id)?.position.y ?? floorStackOffset(floors, index)) : 0;
  const devices = (floor.devices || []).map(device => {
    const entity = device.entityId ? getEntityState(device.entityId) : null;
    if (!device.entityId) return device;
    return { ...device, on: entity?.state === 'on', stateText: entity?.state, haUnavailable: !['off','on'].includes(entity?.state),
      deviceClass: entity?.attributes?.device_class || device.deviceClass };
  });
  for (const [zoneIndex, zone] of (floor.zones || []).entries()) {
    const pts = zone.points || [];
    if (pts.length < 3) continue;
    const status = zoneStatus(zone, devices, zone.entityId ? getEntityState(zone.entityId) : undefined, floor.zones);
    const occupied = status === 'occupied';
    const unknown = status === 'unknown' && !state.editMode && state.currentMode === 'security';
    const geom = new THREE.ShapeGeometry(shapeFromPoints(pts));
    const surfaceMaterial = occupied ? matHot : unknown ? matUnknown : matIdle;
    const mesh = new THREE.Mesh(geom, stacked ? surfaceMaterial.clone() : surfaceMaterial);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = offset + 0.025;
    mesh.userData = { kind: "zone", zoneId: zone.id, floorId: floor.id, occupied, zoneStacked: stacked, zoneOwnMaterial: stacked, zoneOffset: offset };
    mesh.userData.unknown = unknown;
    if (unknown) mesh.userData.idleOpacity = matUnknown.opacity;
    applyIdleFill(mesh, zone);
    mesh.visible = security;
    if (state.editMode && !stacked) addFloorName(mesh, zone, usedNames);
    // Editor tests zones only after furniture and walls, so the fill is a safe target.
    zonesGroup.add(mesh);

    const loop = pts.map((p) => new THREE.Vector3(p.x, 0.03, p.z));
    loop.push(loop[0].clone());
    const edgeMaterial = occupied ? matEdgeHot : unknown ? edgeUnknown : matEdgeIdle;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(loop), stacked ? edgeMaterial.clone() : edgeMaterial);
    line.position.y = offset;
    line.userData = { kind: "zone-edge", zoneId: zone.id, floorId: floor.id, occupied, zoneStacked: stacked, zoneOwnMaterial: stacked, zoneOffset: offset };
    line.visible = mesh.visible;
    zonesGroup.add(line);
    if (state.editMode && !stacked) addEditorOutline(mesh, line, zoneIndex, state.selectedZoneId === zone.id);
  }
  });
  releaseUnusedNames(usedNames);
  tickZonePulse(performance.now());
  requestRender();
}

export function tickZonePulse(nowMs) {
  if (!zonesGroup.children.length) return false;
  let hot = false;
  let changed = false;
  let lifts;
  const pulse = state.editMode ? .09 : 0.28 + (Math.sin((nowMs || 0) * 0.006) + 1) * 0.11;
  for (const ch of zonesGroup.children) {
    if (ch.userData.zoneStacked) {
      lifts ??= stackedLifts();
      const lift = lifts.get(ch.userData.floorId);
      const x = lift?.position.x ?? 0, z = lift?.position.z ?? 0;
      const y = (lift?.position.y ?? ch.userData.zoneOffset) + (ch.userData.kind === 'zone' ? .025 : 0);
      const fade = lift ? (lift.visible ? lift.userData.animOpacity ?? 1 : 0) : 1;
      const visible = (state.currentMode === 'security' || state.editMode) && fade > 0;
      const base = ch.userData.kind === 'zone' ? (ch.userData.occupied ? pulse : ch.userData.idleOpacity) : (ch.userData.occupied ? .95 : .55);
      const opacity = visible ? base * fade : 0;
      changed ||= ch.position.x !== x || ch.position.y !== y || ch.position.z !== z || ch.visible !== visible || ch.material.opacity !== opacity;
      ch.position.set(x, y, z); ch.visible = visible; ch.material.opacity = opacity;
    }
    if (ch.visible && (ch.userData?.occupied || ch.material === matHot)) {
      hot = true;
    }
  }
  if (hot) matHot.opacity = pulse;
  return changed || (hot && !state.editMode);
}

export function clearZoneMeshes() {
  clearZones();
  releaseUnusedNames();
}
