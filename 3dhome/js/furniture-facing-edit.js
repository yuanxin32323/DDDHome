import * as THREE from 'three';
import { localModelBounds } from './anchored-transform.js';
import { furnitureBaseType } from './defaults.js';
import { createFurnitureReview, turnFurniture } from './furniture-orientation.js';

// Translate an already placed model to the same footprint format used on
// the drawing. This time positions and dimensions are already in metres.
function footprint(object) {
  const bounds = localModelBounds(object);
  if (bounds.isEmpty() || object.scale.x <= 0 || object.scale.z <= 0) return null;
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  if (!(size.x > 0 && size.z > 0)) return null;
  const anchor = center.clone().multiply(object.scale).applyQuaternion(object.quaternion).add(object.position);
  const { id, name, type } = object.userData;
  return { center, size, item: { id, name, type: furnitureBaseType(type), x: anchor.x, y: anchor.z,
    rotation: -THREE.MathUtils.radToDeg(object.rotation.y), width: size.x * object.scale.x, depth: size.z * object.scale.z } };
}

// Explicit command only. Compute before editing and commit the selected
// transform through the editor's normal single-object undo transaction.
export function planFacingEdit(target, objects, wallEndpoints, flip) {
  const model = footprint(target);
  if (!model) return null;
  const { item, size, center } = model;
  const warnings = [];
  let next;
  if (flip) next = turnFurniture(item, 180);
  else {
    const floor = { walls: [], doors: [] }, items = [item];
    for (const object of objects) {
      const { kind, id, wallId, width, thickness, type, modelHidden } = object.userData;
      if (kind === 'wall') floor.walls.push({ id, thickness, ...wallEndpoints(object) });
      if (kind === 'door') floor.doors.push({ wallId, width, x: object.position.x, z: object.position.z });
      if (kind === 'furniture' && object !== target && !modelHidden &&
          ['tv', 'sofa', 'desk', 'officeChair'].includes(furnitureBaseType(type))) {
        const other = footprint(object);
        if (other) items.push(other.item);
      }
    }
    const review = createFurnitureReview({ floor, items, scale: 1, world: (x, z) => ({ x, z }),
      autoOrient: true, repairs: [], issue: (_, message) => warnings.push(message) });
    next = review(item);
    if (next === item) return { warning: warnings[0] };
  }
  const sx = next.width / size.x, sz = next.depth / size.z;
  const rotY = -THREE.MathUtils.degToRad(next.rotation);
  const cx = center.x * sx, cz = center.z * sz;
  return { warning: warnings[0], apply(object) {
    object.rotation.y = rotY;
    object.scale.x = sx;
    object.scale.z = sz;
    object.position.x = next.x - Math.cos(rotY) * cx - Math.sin(rotY) * cz;
    object.position.z = next.y + Math.sin(rotY) * cx - Math.cos(rotY) * cz;
  } };
}
