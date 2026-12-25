import * as THREE from 'three';
import { state } from './state.js';
import { camera, canvas, wrap, requestRender } from './scene.js';
import { selectionBounds, resizeAxes } from './selection-resize.js';
import { canEditKind } from './canvas-layers.js';
import { frontOffset } from './furniture-facing.js';

const HANDLES = [
  ['nw', -1, -1, '左上角'], ['n', 0, -1, '上边'], ['ne', 1, -1, '右上角'],
  ['e', 1, 0, '右边'], ['se', 1, 1, '右下角'], ['s', 0, 1, '下边'],
  ['sw', -1, 1, '左下角'], ['w', -1, 0, '左边'],
];
// Each half-edge fits a 44px hit target plus a gap to its corner targets.
const MIN_FRAME_SIZE = 96;

// Give OrbitControls the press and the native captured moves/releases. A DOM
// marker occupies the same pixels as the scene behind it, so carry its own
// tap action through the editor's normal click-vs-navigation decision.
export function forwardSelectionPress(event, onTap) {
  event.preventDefault();
  event.stopPropagation();
  const press = new PointerEvent('pointerdown', event);
  const control = event.currentTarget;
  if (onTap) press.overlayTap = release => {
    if (control.isConnected && !control.hidden && control.tabIndex >= 0) onTap(release);
  };
  canvas.dispatchEvent(press);
  // OrbitControls captures only its first pointer, not the second finger.
  if (event.isTrusted) canvas.setPointerCapture(event.pointerId);
}

/** In rotation mode the whole frame is one target, including its edges and corners. */
export function createSelectionFrame(hooks) {
  const root = document.createElement('div'); root.id = 'selection-frame'; root.hidden = true;
  const box = document.createElement('div'); box.className = 'selection-frame-box';
  const caption = document.createElement('span'); caption.className = 'selection-frame-caption';
  caption.setAttribute('aria-hidden', 'true');
  const rotation = document.createElement('div'); rotation.id = 'selection-rotation-indicator'; rotation.hidden = true;
  rotation.setAttribute('aria-hidden', 'true');
  rotation.innerHTML = '<svg class="selection-rotation-guide"><path class="selection-rotation-ring"/><path class="selection-rotation-arc"/><path class="selection-rotation-direction"/><path class="selection-rotation-arrow"/><circle class="selection-rotation-pivot" r="3"/></svg><span class="selection-rotation-angle"></span>';
  const rotationSvg = rotation.querySelector('svg'), rotationAngle = rotation.querySelector('.selection-rotation-angle');
  const rotationPaths = Object.fromEntries(['ring', 'arc', 'direction', 'arrow', 'pivot'].map(name => [name, rotation.querySelector(`.selection-rotation-${name}`)]));
  root.append(rotation, box); box.append(caption); wrap.append(root);
  const handles = new Map();
  const raycaster = new THREE.Raycaster();
  let gesture = null, layout = null;

  function usable() {
    return state.editMode && !state.showAllFloors && state.currentTool === 'select'
      && !state.viewTweening && state.selected?.visible && !state.selected.userData.modelHidden && state.selected.parent
      && !document.querySelector('dialog[open], #modal-overlay:not(.hidden)');
  }

  function containsPoint(clientX, clientY) {
    if (!usable() || root.hidden || root.dataset.entityId !== state.selected.userData.id) return false;
    const frame = box.getBoundingClientRect(), viewport = canvas.getBoundingClientRect();
    if (layout?.angle != null) {
      // A rotated DOM bounding rect includes empty space on both sides of a diagonal wall.
      const x = clientX - (frame.left + frame.right) / 2, y = clientY - (frame.top + frame.bottom) / 2;
      const c = Math.cos(layout.angle), s = Math.sin(layout.angle);
      return Math.abs(c * x + s * y) <= layout.width / 2 && Math.abs(c * y - s * x) <= layout.height / 2;
    }
    return clientX >= Math.max(frame.left, viewport.left) && clientX <= Math.min(frame.right, viewport.right)
      && clientY >= Math.max(frame.top, viewport.top) && clientY <= Math.min(frame.bottom, viewport.bottom);
  }

  function forwardCanvasInput(event) {
    if (event.target.closest('.selection-resize-handle') || !usable()) return;
    if (event.type === 'pointerdown') return forwardSelectionPress(event);
    event.preventDefault(); event.stopPropagation();
    canvas.dispatchEvent(new WheelEvent('wheel', event));
  }
  box.addEventListener('pointerdown', forwardCanvasInput);
  box.addEventListener('wheel', forwardCanvasInput, { passive: false });

  function project(point, rect) {
    const p = point.clone().project(camera);
    return new THREE.Vector3((p.x + 1) * rect.width / 2, (1 - p.y) * rect.height / 2, p.z);
  }

  function updateRotation(object, bounds, rect) {
    // Project a horizontal world-space ring, so it follows the same Y rotation
    // in both plan and perspective views without adding a second input surface.
    const scale = object.getWorldScale(new THREE.Vector3());
    const center = object.getWorldPosition(new THREE.Vector3());
    center.y += (bounds.min.y + bounds.max.y) * scale.y / 2;
    const origin = project(center, rect);
    const inDepth = p => [p.x, p.y, p.z].every(Number.isFinite) && p.z >= -1 && p.z <= 1;
    if (!inDepth(origin)) return;
    rotation.hidden = false;
    const halfX = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x)) * Math.abs(scale.x);
    const halfZ = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)) * Math.abs(scale.z);
    let radius = Math.max(.1, Math.hypot(halfX, halfZ) * 1.12);
    const point = angle => project(new THREE.Vector3(center.x + Math.cos(angle) * radius, center.y,
      center.z - Math.sin(angle) * radius), rect);
    const extent = Math.max(...[0, Math.PI / 2, Math.PI, Math.PI * 1.5].map(angle => {
      const p = point(angle); return Math.hypot(p.x - origin.x, p.y - origin.y);
    }));
    radius *= Math.max(1, 48 / Math.max(1, extent));
    // A large selected wall can remain visible while its surrounding ring
    // crosses the near plane. Keep the guide in front of the camera.
    const viewDirection = camera.getWorldDirection(new THREE.Vector3());
    const depthSlope = Math.hypot(viewDirection.x, viewDirection.z);
    if (depthSlope > 1e-5) {
      const depth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const safeRadius = Math.min(depth - camera.near, camera.far - depth) / depthSlope * .9;
      radius = Math.min(radius, Math.max(.001, safeRadius));
    }
    const forwardZ = object.userData.kind === 'furniture' && frontOffset(object.userData.type) === 90;
    const facing = (forwardZ ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0))
      .applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));
    const heading = Math.atan2(-facing.z, facing.x);
    const sweep = object.rotation.y % (Math.PI * 2);
    const reference = heading - sweep;
    const ring = Array.from({ length: 65 }, (_, index) => point(index * Math.PI / 32));
    rotationSvg.style.display = ring.every(inDepth) ? '' : 'none';
    const xy = p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
    const path = points => points.map((p, index) => `${index ? 'L' : 'M'}${xy(p)}`).join(' ');
    const end = point(heading), previous = point(heading - (Math.sign(sweep) || 1) * .12);
    const direction = new THREE.Vector2(end.x - previous.x, end.y - previous.y).normalize();
    const wing = side => ({ x: end.x - direction.x * 10 - direction.y * side * 5,
      y: end.y - direction.y * 10 + direction.x * side * 5 });
    const arcSteps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 32)));
    rotationSvg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    rotationPaths.ring.setAttribute('d', `${path(ring)} Z`);
    rotationPaths.arc.setAttribute('d', path(Array.from({ length: arcSteps + 1 }, (_, index) => point(reference + sweep * index / arcSteps))));
    rotationPaths.direction.setAttribute('d', `M${xy(origin)} L${xy(end)}`);
    rotationPaths.arrow.setAttribute('d', `M${xy(wing(-1))} L${xy(end)} L${xy(wing(1))}`);
    rotationPaths.pivot.setAttribute('cx', origin.x);
    rotationPaths.pivot.setAttribute('cy', origin.y);
    const degrees = THREE.MathUtils.radToDeg(object.rotation.y);
    rotationAngle.textContent = `旋转 ${(Math.abs(degrees) < .05 ? 0 : degrees).toFixed(1)}°`;
    rotationAngle.style.left = `${THREE.MathUtils.clamp(origin.x, 72, Math.max(72, rect.width - 72))}px`;
    const above = layout.top - 26;
    rotationAngle.style.top = `${THREE.MathUtils.clamp(above >= 48 ? above : origin.y + 28, 24, Math.max(24, rect.height - 24))}px`;
  }

  function projectedBox(object, bounds, rect) {
    object.updateWorldMatrix(true, true); camera.updateMatrixWorld();
    const points = [];
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
      points.push(project(new THREE.Vector3(x, y, z).applyMatrix4(object.matrixWorld), rect));
    }
    if (points.some(p => p.z < -1 || p.z > 1 || ![p.x, p.y].every(Number.isFinite))) return null;
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
    if (maxX < 0 || minX > rect.width || maxY < 0 || minY > rect.height) return null;
    const wall = object.userData.kind === 'wall';
    if (wall && state.viewMode === 'plan') {
      const along = points[4].clone().sub(points[0]), across = points[1].clone().sub(points[0]);
      const width = Math.max(56, Math.hypot(along.x, along.y) + 6);
      const height = Math.max(24, Math.hypot(across.x, across.y) + 6);
      return { left: (minX + maxX - width) / 2, top: (minY + maxY - height) / 2, width, height,
        angle: Math.atan2(along.y, along.x) };
    }
    const minimum = wall ? 60 : MIN_FRAME_SIZE, padding = wall ? 4 : 12;
    const width = Math.max(minimum, maxX - minX + padding), height = Math.max(minimum, maxY - minY + padding);
    return { left: (minX + maxX - width) / 2, top: (minY + maxY - height) / 2, width, height };
  }

  function axisFor(object, bounds, rect, sx, sy) {
    const center = bounds.getCenter(new THREE.Vector3()).applyMatrix4(object.matrixWorld);
    const origin = project(center, rect);
    const quaternion = object.getWorldQuaternion(new THREE.Quaternion());
    if (layout?.angle != null) {
      if (!sx) return null;
      const axis = 'x';
      const direction = new THREE.Vector3(); direction[axis] = 1;
      return { axis, sign: sx || sy, direction: direction.applyQuaternion(quaternion), center };
    }
    const axes = resizeAxes(object, state.viewMode === 'plan');
    // Prefer height on vertical handles in 3D; depth on vertical handles in plan.
    const priority = sx ? ['x', 'z', 'y'] : ['y', 'z', 'x'];
    let best = null;
    for (const axis of priority.filter(axis => axes.includes(axis))) {
      const direction = new THREE.Vector3(); direction[axis] = 1; direction.applyQuaternion(quaternion);
      const projected = project(center.clone().add(direction), rect).sub(origin);
      const length = Math.hypot(projected.x, projected.y);
      if (length < 1e-3) continue;
      const dot = projected.x * sx + projected.y * sy;
      const score = Math.abs(dot) / length;
      if (score < .35 || (best && score <= best.score + 1e-4)) continue;
      best = { axis, sign: Math.sign(dot), direction, center, score };
    }
    if (best?.axis === 'y' && best.sign < 0 && ['wall', 'door'].includes(object.userData.kind)) return null;
    return best;
  }

  function pointOnPlane(event, plane, rect) {
    raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), camera);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  function release() {
    if (!gesture) return false;
    const old = gesture; gesture = null;
    if (old.pointerId !== null && old.button.hasPointerCapture(old.pointerId)) old.button.releasePointerCapture(old.pointerId);
    root.classList.remove('resizing');
    document.body.classList.remove('selection-resizing');
    document.body.style.removeProperty('--selection-resize-cursor');
    requestRender();
    return true;
  }

  function cancel(notify = false) {
    if (release() && notify) hooks.cancel();
  }

  function current() {
    return usable() && gesture?.object === state.selected && gesture.camera === camera
      && gesture.floorId === state.activeFloorId && gesture.plan === (state.viewMode === 'plan');
  }

  function begin(button, event) {
    if (gesture || button.disabled || !usable() || !hooks.canStart()) return false;
    update();
    if (!layout || button.hidden) return false;
    const object = state.selected;
    const [, sx, sy] = HANDLES.find(([name]) => name === button.dataset.resizeHandle);
    const rect = canvas.getBoundingClientRect(), bounds = selectionBounds(object);
    const axis = sx && sy ? null : axisFor(object, bounds, rect, sx, sy);
    if (!(sx && sy) && !axis) return false;
    let plane = null, point = null;
    if (axis) {
      const normal = camera.getWorldDirection(new THREE.Vector3());
      normal.addScaledVector(axis.direction, -normal.dot(axis.direction));
      if (normal.lengthSq() < 1e-5) return false;
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.normalize(), axis.center);
      point = pointOnPlane(event, plane, rect);
      if (!point) return false;
    }
    const start = hooks.begin(object);
    if (!start) return false;
    gesture = { object, start, axis, plane, point, rect, button, sx, sy,
      camera, floorId: state.activeFloorId, plan: state.viewMode === 'plan',
      x: event.clientX, y: event.clientY, width: layout.width, height: layout.height,
      pointerId: event.pointerId ?? null, moved: false };
    root.classList.add('resizing'); document.body.classList.add('selection-resizing');
    document.body.style.setProperty('--selection-resize-cursor', button.style.cursor);
    if (gesture.pointerId !== null) button.setPointerCapture(gesture.pointerId);
    return true;
  }

  function move(event) {
    if (!gesture) return;
    if (!current()) { cancel(true); return; }
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true;
    let change;
    if (gesture.axis) {
      const point = pointOnPlane(event, gesture.plane, gesture.rect);
      if (!point) return;
      change = { axis: gesture.axis.axis, sign: gesture.axis.sign, distance: point.sub(gesture.point).dot(gesture.axis.direction) };
    } else {
      const x = gesture.sx * gesture.width / 2, y = gesture.sy * gesture.height / 2;
      change = { factor: 1 + (dx * x + dy * y) / (x * x + y * y) };
    }
    hooks.change(gesture.start, change);
    update();
  }

  function finish(event) {
    if (!gesture) return;
    if (!current()) { cancel(true); return; }
    move(event);
    if (!gesture) return;
    const { object, start } = gesture;
    release(); hooks.finish(object, start); update();
  }

  for (const [name, sx, sy, label] of HANDLES) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'selection-resize-handle'; button.dataset.resizeHandle = name;
    button.style.left = `${(sx + 1) * 50}%`; button.style.top = `${(sy + 1) * 50}%`;
    button.style.cursor = sx && sy ? (sx === sy ? 'nwse-resize' : 'nesw-resize') : sx ? 'ew-resize' : 'ns-resize';
    button.setAttribute('aria-label', `${label}缩放`);
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault(); event.stopPropagation();
      begin(button, event);
    });
    button.addEventListener('lostpointercapture', event => { if (gesture?.pointerId === event.pointerId) cancel(true); });
    button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
    button.addEventListener('keydown', event => {
      const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!offset || gesture) return;
      event.preventDefault(); event.stopPropagation();
      const rect = button.getBoundingClientRect(), step = event.shiftKey ? 24 : 8;
      const point = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
      if (begin(button, point)) finish({ clientX: point.clientX + offset[0] * step, clientY: point.clientY + offset[1] * step });
    });
    box.append(button); handles.set(name, button);
  }
  window.addEventListener('pointermove', event => {
    if (gesture?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) cancel(true);
    else move(event);
  }, { capture: true, passive: false });
  window.addEventListener('pointerup', event => {
    if (gesture?.pointerId !== event.pointerId || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); finish(event);
  }, { capture: true, passive: false });
  window.addEventListener('pointerdown', event => { if (gesture && event.button === 2) cancel(true); }, true);
  window.addEventListener('pointercancel', event => { if (gesture?.pointerId === event.pointerId) cancel(true); }, true);
  window.addEventListener('blur', () => cancel(true));
  window.addEventListener('resize', () => cancel(true));
  window.visualViewport?.addEventListener('resize', () => cancel(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(true); });
  document.addEventListener('keydown', event => {
    if (gesture && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); cancel(true); }
  }, true);

  function update() {
    if (gesture && !current()) cancel(true);
    rotation.hidden = true;
    if (!usable()) { root.hidden = true; layout = null; return; }
    const object = state.selected, bounds = selectionBounds(object), rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height || bounds.isEmpty()) { root.hidden = true; layout = null; return; }
    layout = projectedBox(object, bounds, rect);
    root.hidden = !layout;
    if (!layout) return;
    root.dataset.entityId = object.userData.id;
    root.dataset.kind = object.userData.kind;
    const planWall = layout.angle != null;
    root.classList.toggle('plan-wall', planWall);
    box.style.transform = planWall ? `rotate(${layout.angle}rad)` : '';
    const rotating = state.gizmoMode === 'rotate' && ['furniture', 'device', 'wall'].includes(object.userData.kind)
      && canEditKind(object.userData.kind);
    root.dataset.transformMode = rotating ? 'rotate' : 'translate';
    if (rotating) updateRotation(object, bounds, rect);
    box.style.left = `${layout.left}px`; box.style.top = `${layout.top}px`;
    box.style.width = `${layout.width}px`; box.style.height = `${layout.height}px`;
    for (const [name, sx, sy] of HANDLES) {
      const button = handles.get(name);
      // Disabled handles still intercept pointers. Remove their full 44px hit
      // areas, not just the visible dots, even if the ring is off camera.
      button.hidden = rotating || !!(planWall && sy);
      if (button.hidden) { button.disabled = true; continue; }
      if (planWall) {
        const angle = Math.round(layout.angle / (Math.PI / 4));
        button.style.cursor = ['ew', 'nwse', 'ns', 'nesw'][(angle + 4) % 4] + '-resize';
      } else if (!(sx && sy)) button.style.cursor = sx ? 'ew-resize' : 'ns-resize';
      const axis = sx && sy ? null : axisFor(object, bounds, rect, sx, sy);
      const available = !!(sx && sy) || !!axis;
      button.disabled = gesture?.button !== button && (!available || (!gesture && (!hooks.canStart() || state.transformDragging)));
      button.title = !available ? '此方向受物体尺寸约束' : sx && sy ? (object.userData.kind === 'furniture' ? '等比缩放' : '调整尺寸')
        : `拉伸${({ x: '宽度', y: '高度', z: '深度' })[axis.axis]}`;
    }
    const size = bounds.getSize(new THREE.Vector3()).multiply(object.scale);
    caption.textContent = `${size.x.toFixed(2)} × ${size.z.toFixed(2)} × ${size.y.toFixed(2)} m`;
  }

  return { update, cancel, containsPoint, get active() { return !!gesture; } };
}
