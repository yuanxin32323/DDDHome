import { Matrix4, Vector3 } from 'three';
import { state } from './state.js';
import { home, camera, wrap, requestRender } from './scene.js';
import { getPreviewFloorStack } from './floors.js';

const layer = document.getElementById('floor-callouts');
const lines = layer.querySelector('svg');
const names = layer.querySelector('nav');
const scenes = document.getElementById('scene-deck');
const point = new Vector3(), projection = new Matrix4();
let rows = [];
let transition = null, startOpacity = 0;
const stack = () => home.children.filter(child => child.userData.isStackedFloor);
const rowHeight = 48;

names.addEventListener('scroll', requestRender, { passive: true });

// Raycast the real plate, walls and furnishings, not their overlapping screen
// rectangles. A device hit in this view navigates; it never toggles power.
export function pickStackedFloor(raycaster) {
  for (const hit of raycaster.intersectObjects(stack(), true)) {
    const mesh = hit.object;
    if (!mesh.isMesh || mesh.userData.wallPickProxy || mesh.userData.pickProxy ||
        mesh.material?.visible === false || mesh.material?.opacity === 0) continue;
    for (let node = mesh; node?.visible; node = node.parent) {
      if (node.userData.isStackedFloor) return node.userData.floorId;
    }
  }
  return null;
}

function createRow(lift) {
  const plate = lift.children.find(mesh => mesh.userData.floorPlate);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'floor-callout';
  button.dataset.floorId = lift.userData.floorId;
  button.setAttribute('aria-controls', scenes.id);
  const label = document.createElement('span');
  button.append(label);
  const path = document.createElementNS(lines.namespaceURI, 'path');
  const dot = document.createElementNS(lines.namespaceURI, 'circle');
  dot.setAttribute('r', '3');
  lines.append(path, dot);
  names.append(button);
  return { button, label, path, dot, plate, lift };
}

// Project the actual footprint (including cutouts), even when a floor is
// offset from the rest of the building. No geometry traversal during orbit.
function projectEdge(row, width, height) {
  const vertices = row.plate.geometry.attributes.position;
  projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(row.plate.matrixWorld);
  let right = -Infinity;
  for (let i = 0; i < vertices.count; i++) {
    point.fromBufferAttribute(vertices, i).applyMatrix4(projection);
    if (point.z < -1 || point.z > 1 || point.x <= right) continue;
    right = point.x;
    row.x = (1 + point.x) * width / 2;
    row.y = (1 - point.y) * height / 2;
  }
  return Number.isFinite(right);
}

export function projectFloorCallouts() {
  const stackMotion = getPreviewFloorStack();
  if (!stackMotion && !transition && !state.showAllFloors && layer.hidden) return;
  if (stackMotion !== transition) {
    startOpacity = layer.hidden ? 0 : Number(layer.style.opacity || 1);
    transition = stackMotion;
  }
  // Reveal late and leave early: the guides still follow their actual
  // mesh edge while visible, without chasing floors outside the viewport.
  if (transition) {
    const { toAll, progress } = transition;
    const p = toAll ? Math.max(0, (progress - .68) / .32) : Math.min(1, progress / .32);
    layer.style.opacity = String(startOpacity + (Number(toAll) - startOpacity) * p);
    layer.inert = !toAll || p < .5;
  } else {
    layer.style.opacity = '';
    layer.inert = false;
  }
  if ((!state.showAllFloors && !transition) || state.editMode) {
    if (!layer.hidden) {
      layer.hidden = true;
      rows = [];
      lines.replaceChildren();
      names.replaceChildren();
    }
    return;
  }
  const width = wrap.clientWidth, height = wrap.clientHeight;
  layer.hidden = false;
  const lifts = stack().reverse();
  if (lifts.length !== rows.length || lifts.some((lift, i) => rows[i].lift !== lift)) {
    names.replaceChildren();
    lines.replaceChildren();
    rows = lifts.map(createRow);
    names.scrollTop = 0;
  }
  const visible = [];
  for (const row of rows) {
    const floor = state.floorsStore[row.lift.userData.floorIndex];
    row.button.hidden = !row.lift.visible || !projectEdge(row, width, height);
    if (row.button.hidden) {
      row.path.style.display = row.dot.style.display = 'none';
      continue;
    }
    if (row.label.textContent !== floor.name) {
      row.label.textContent = floor.name;
      row.button.title = '查看' + floor.name + '的场景';
      row.button.setAttribute('aria-label', row.button.title);
    }
    const expanded = String(scenes.dataset.floor === floor.id);
    if (row.button.getAttribute('aria-expanded') !== expanded) row.button.setAttribute('aria-expanded', expanded);
    visible.push(row);
  }
  const below = !scenes.hidden && scenes.classList.contains('above-model');
  names.style.top = below ? 128 + (scenes.offsetTop + scenes.offsetHeight - 128) * Number(scenes.style.opacity || 1) + 'px' : '';
  const top = names.offsetTop, room = names.clientHeight, scroll = names.scrollTop;
  const crowded = visible.length * rowHeight > room;
  // The drawer and the building share a playhead. Clamp to the moving
  // edge, keeping every name reachable while switching the scene filter.
  const right = scenes.hidden || below ? width : Math.min(width, scenes.getBoundingClientRect().left);
  const endX = right - names.clientWidth - (width < 600 ? 10 : 26);
  const x = Math.min(endX, Math.max(right * .58, ...visible.map(row => row.x + right * .065)));
  names.style.left = x + 'px';
  names.classList.toggle('scrollable', crowded);
  let next = top + rowHeight / 2;
  for (const [i, row] of visible.entries()) {
    const last = top + room - (visible.length - i - .5) * rowHeight;
    const y = crowded ? next : Math.max(next, Math.min(row.y, last));
    row.button.style.top = (y - top - rowHeight / 2) + 'px';
    next = y + rowHeight;
    const cy = y - scroll;
    const bend = x - Math.min(24, Math.max(0, (x - row.x) / 2));
    row.path.setAttribute('d', 'M' + row.x + ' ' + row.y + 'L' + bend + ' ' + cy + 'H' + x);
    row.dot.setAttribute('cx', row.x);
    row.dot.setAttribute('cy', row.y);
    row.path.style.display = row.dot.style.display = cy < top || cy > top + room ? 'none' : '';
  }
}
