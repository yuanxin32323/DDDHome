import * as THREE from 'three';
import { localModelBounds, applyAnchoredScale } from './anchored-transform.js';
import { deviceScaleYLimit } from './device-presentation.js';
import { WALL_H } from './constants.js';
import { snapWallLength } from './draw-geom.js';
import { furnitureMount, limitMountedScale } from './furniture-mount.js';
import { updateLoopStrip } from './white-devices.js';

export function selectionBounds(object) {
  const u = object.userData;
  if (u.kind === 'furniture' || u.kind === 'device') return localModelBounds(object);
  const width = u.kind === 'wall' ? u.length : u.width;
  const base = u.kind === 'window' ? u.sillHeight ?? .9 : 0;
  const depth = u.kind === 'wall' ? u.thickness : .16;
  return new THREE.Box3(new THREE.Vector3(-width / 2, base, -depth / 2),
    new THREE.Vector3(width / 2, base + (u.height ?? WALL_H), depth / 2));
}

export function resizeAxes(object, plan) {
  const fixedDepth = ['wall', 'door', 'window'].includes(object.userData.kind);
  return plan ? (fixedDepth ? ['x'] : ['x', 'z']) : (fixedDepth ? ['x', 'y'] : ['x', 'y', 'z']);
}

export function captureSelectionResize(object, { plan, objects, floorHeight }) {
  const u = object.userData;
  const bounds = selectionBounds(object);
  const start = {
    object, plan, bounds, position: object.position.clone(), scale: object.scale.clone(),
    quaternion: object.quaternion.clone(), kind: u.kind,
    length: u.length, width: u.width, height: u.height ?? WALL_H,
    sillHeight: u.sillHeight ?? .9,
    minLength: .2, minHeight: .3, wallHeight: floorHeight ?? WALL_H,
    wallLength: Infinity, wallCenter: 0, openings: [],
  };
  if (u.kind === 'wall') {
    const inverse = object.quaternion.clone().invert();
    for (const other of objects) {
      const opening = other.userData;
      if (!['door', 'window'].includes(opening.kind) || opening.wallId !== u.id) continue;
      const center = other.position.clone().sub(object.position).applyQuaternion(inverse).x;
      const half = (opening.width ?? .85) / 2 + .04;
      start.openings.push({ min: center - half, max: center + half });
      start.minLength = Math.max(start.minLength, 2 * (Math.abs(center) + half));
      start.minHeight = Math.max(start.minHeight, (opening.height ?? WALL_H) + (opening.kind === 'window' ? opening.sillHeight ?? .9 : 0));
    }
  } else if (['door', 'window'].includes(u.kind)) {
    const wall = objects.find(other => other.userData.id === u.wallId && other.userData.kind === 'wall');
    if (wall) {
      start.wallHeight = wall.userData.height;
      start.wallLength = wall.userData.length;
      start.wallCenter = object.position.clone().sub(wall.position).applyQuaternion(wall.quaternion.clone().invert()).x;
    }
  }
  return start;
}

function snapped(value, step, enabled) {
  return enabled ? Math.round(value / step) * step : value;
}

function shiftSide(start, axis, change, sign) {
  const shift = new THREE.Vector3(); shift[axis] = change * sign / 2;
  start.object.position.copy(start.position).add(shift.applyQuaternion(start.quaternion));
}

/** Apply a live resize only; the editor owns commit/cancel and geometry rebuilding. */
export function applySelectionResize(start, { axis, sign = 1, distance = 0, factor = 1 }, snap) {
  if (![distance, factor].every(Number.isFinite)) return false;
  const { object, kind } = start;
  const u = object.userData;
  if (kind === 'device') {
    object.position.copy(start.position);
    object.scale.copy(start.scale);
    if (axis) {
      const size = Math.max(.001, start.bounds.max[axis] - start.bounds.min[axis]);
      object.scale[axis] = Math.max(.1, snapped(start.scale[axis] + sign * distance / size, .05, snap));
    } else {
      // A previously flattened model must not jump to 100x its width on a corner drag.
      const minimum = Math.min(1, .1 / Math.min(start.scale.x, start.scale.y, start.scale.z));
      factor = Math.max(minimum, snapped(factor, .05, snap));
      object.scale.multiplyScalar(factor);
    }
    const maxY = Math.max(.001, deviceScaleYLimit(u.modelId, start.position.y, start.wallHeight));
    if (!axis && object.scale.y > maxY) object.scale.multiplyScalar(maxY / object.scale.y);
    else object.scale.y = Math.min(object.scale.y, maxY);
    updateLoopStrip(object);
    object.updateMatrixWorld(true); return true;
  }
  if (kind === 'furniture') {
    const mount = furnitureMount(u.type, start.wallHeight);
    if (mount && axis === 'y') {
      // Both vertical handles resize from the installation plane.
      object.scale.copy(start.scale);
      object.scale.y = Math.max(.1, snapped(start.scale.y + sign * distance / mount.height, .05, snap));
    } else if (axis) {
      applyAnchoredScale({ ...start, axis, sign }, distance, snap);
    } else {
      const minimum = .1 / Math.min(start.scale.x, start.scale.y, start.scale.z);
      factor = Math.max(mount ? Math.min(1, minimum) : minimum, snapped(factor, .05, snap));
      object.scale.copy(start.scale).multiplyScalar(factor);
      // Keep the model's base and horizontal center fixed, including offset origins.
      const anchor = start.bounds.getCenter(new THREE.Vector3()); anchor.y = start.bounds.min.y;
      object.position.copy(start.position).add(anchor.multiply(start.scale.clone().sub(object.scale)).applyQuaternion(start.quaternion));
    }
    if (mount) {
      object.position.y = start.position.y;
      limitMountedScale(object, start.wallHeight, !axis);
    }
    object.updateMatrixWorld(true);
    return true;
  }

  if (kind === 'wall') {
    if (axis === 'x') {
      // Keep existing openings inside the wall while the opposite end stays put.
      const fixed = -sign * start.length / 2;
      const limit = sign > 0 ? Math.max(fixed + .2, ...start.openings.map(item => item.max))
        : Math.min(fixed - .2, ...start.openings.map(item => item.min));
      const minimum = Math.max(.2, sign * (limit - fixed));
      const rawLength = start.length + sign * distance;
      start.contact = null;
      if (snap && start.segments) {
        const direction = new THREE.Vector3(sign, 0, 0).applyQuaternion(start.quaternion);
        const anchor = start.position.clone().addScaledVector(direction, -start.length / 2);
        const hit = snapWallLength(anchor, direction, rawLength, start.segments, start.snapRadius);
        if (hit && hit.length >= minimum) start.contact = { ...hit, sign };
      }
      u.length = start.contact?.length ?? Math.max(minimum, rawLength);
      shiftSide(start, 'x', u.length - start.length, sign);
    } else if (axis === 'z') {
      return false;
    } else if (axis === 'y') {
      u.height = THREE.MathUtils.clamp(snapped(start.height + distance, .05, snap), start.minHeight, Math.max(4, start.height));
    } else {
      // A wall keeps its construction thickness; corners resize its length/height.
      const minimum = Math.max(start.minLength / start.length, start.plan ? 0 : start.minHeight / start.height);
      const maximum = start.plan ? Infinity : Math.max(4, start.height) / start.height;
      if (minimum > maximum) return false;
      factor = THREE.MathUtils.clamp(snapped(factor, .05, snap), minimum, maximum);
      u.length = start.length * factor;
      if (!start.plan) u.height = start.height * factor;
    }
    object.scale.copy(start.scale);
  } else if (kind === 'door' || kind === 'window') {
    const sill = kind === 'window' ? start.sillHeight : 0;
    if (axis === 'x') {
      const fixed = start.wallCenter - sign * start.width / 2;
      const maximum = start.wallLength / 2 - .04 - sign * fixed;
      if (maximum < .2) return false;
      u.width = THREE.MathUtils.clamp(snapped(start.width + sign * distance, .05, snap), .2, maximum);
      shiftSide(start, 'x', u.width - start.width, sign);
    } else if (axis === 'y') {
      const maximum = sign < 0 ? start.height + sill : start.wallHeight - sill;
      if (maximum < .2) return false;
      u.height = THREE.MathUtils.clamp(snapped(start.height + sign * distance, .05, snap), .2, maximum);
      if (kind === 'window' && sign < 0) u.sillHeight = sill + start.height - u.height;
    } else {
      const minimum = Math.max(.2 / start.width, start.plan ? 0 : .2 / start.height);
      const maximum = Math.min((start.wallLength - .08 - Math.abs(start.wallCenter) * 2) / start.width,
        start.plan ? Infinity : (start.wallHeight - sill) / start.height);
      if (minimum > maximum) return false;
      factor = THREE.MathUtils.clamp(snapped(factor, .05, snap), minimum, maximum);
      u.width = start.width * factor;
      if (!start.plan) u.height = start.height * factor;
    }
    object.scale.set(1, 1, 1);
  } else return false;
  object.updateMatrixWorld(true);
  return true;
}
