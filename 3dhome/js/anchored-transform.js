import * as THREE from 'three';

// Bounds in the entity's own coordinates, without world-AABB expansion after rotation.
export function localModelBounds(object) {
  object.updateWorldMatrix(true, true);
  const inverse = object.matrixWorld.clone().invert();
  const bounds = new THREE.Box3();
  object.traverseVisible(child => {
    if (!child.isMesh || !child.geometry || child.userData?.pickProxy || child.userData?.wallPickProxy || child.userData?.selectionScan) return;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    bounds.union(child.geometry.boundingBox.clone().applyMatrix4(
      new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld)));
  });
  return bounds;
}

/** Models rotate around Y; their origin can sit below the lowest visible face. */
export function minimumModelRootY(object) {
  const bounds = localModelBounds(object);
  return bounds.isEmpty() ? 0 : -bounds.min.y * object.scale.y;
}

export function captureAnchoredTransform(object, axis, sign = 1) {
  const bounds = localModelBounds(object);
  if (object.userData.kind === 'wall') {
    bounds.min.x = -object.userData.length / 2;
    bounds.max.x = object.userData.length / 2;
  }
  return { object, axis: axis.toLowerCase(), sign, bounds,
    position: object.position.clone(), scale: object.scale.clone(), quaternion: object.quaternion.clone(),
    length: object.userData.length };
}

export function applyAnchoredScale(start, distance, snap = false) {
  const { object, axis, sign, bounds } = start;
  const size = bounds.max[axis] - bounds.min[axis];
  if (size < 1e-6) return;
  let value = Math.max(0.1, start.scale[axis] + sign * distance / size);
  if (snap) value = Math.max(0.1, Math.round(value / 0.05) * 0.05);
  // Dragging the lower face can expand only as far as the ground.
  if (axis === 'y' && sign < 0) {
    const top = start.position.y + bounds.max.y * start.scale.y;
    value = Math.min(value, top / size);
  }
  object.scale.copy(start.scale);
  object.scale[axis] = value;
  const fixed = sign > 0 ? bounds.min[axis] : bounds.max[axis];
  const shift = new THREE.Vector3();
  shift[axis] = fixed * (start.scale[axis] - value);
  object.position.copy(start.position).add(shift.applyQuaternion(start.quaternion));
  if (object.userData.kind === 'wall') {
    object.userData.length = Math.max(0.2, start.length * value / start.scale.x);
    // Walls store dimensions as geometry, not Object3D scale.
    const change = (object.userData.length - start.length) * sign / 2;
    object.position.copy(start.position).add(new THREE.Vector3(change, 0, 0).applyQuaternion(start.quaternion));
    object.scale.copy(start.scale);
  }
  object.updateMatrixWorld(true);
}

/** Adapt the existing gizmo's input path; retain its render/picking and lifecycle events. */
export function installAnchoredTransform(control, { snapEnabled = () => false, wallChanged = () => {} } = {}) {
  // Two-axis scale pads have no single fixed opposite face, so expose only axis ends and center.
  for (const group of [control._gizmo?.gizmo?.scale, control._gizmo?.picker?.scale]) {
    for (const child of [...(group?.children || [])]) {
      if (['XY', 'XZ', 'YZ'].includes(child.name)) group.remove(child);
    }
  }
  const originalDown = control.pointerDown.bind(control);
  const originalMove = control.pointerMove.bind(control);
  const originalUp = control.pointerUp.bind(control);
  const raycaster = new THREE.Raycaster();
  let gesture = null;
  function hit(pointer, plane) {
    raycaster.setFromCamera(pointer, control.camera);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }
  control.pointerDown = pointer => {
    if (control.mode !== 'scale' || !control.object || control.dragging || pointer?.button !== 0 || !control.axis)
      return originalDown(pointer);
    const object = control.object;
    const central = control.axis === 'XYZ';
    if (!central && (!/^[XYZ]$/.test(control.axis) || ['door', 'window'].includes(object.userData.kind)
      || (object.userData.kind === 'wall' && control.axis !== 'X'))) return;
    object.updateWorldMatrix(true, true);
    const origin = object.getWorldPosition(new THREE.Vector3());
    const direction = new THREE.Vector3();
    if (!central) direction[control.axis.toLowerCase()] = 1;
    direction.applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));
    let normal = new THREE.Vector3(0, 1, 0);
    if (!central) {
      normal = control.camera.getWorldDirection(new THREE.Vector3());
      normal.addScaledVector(direction, -normal.dot(direction)).normalize();
      if (normal.lengthSq() < 0.001) return;
    }
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    const point = hit(pointer, plane);
    if (!point) return;
    const sign = central ? 1 : Math.sign(point.clone().sub(origin).dot(direction)) || 1;
    gesture = { central, plane, point, direction, start: captureAnchoredTransform(object, central ? 'X' : control.axis, sign) };
    originalDown(pointer);
  };
  control.pointerMove = pointer => {
    if (!gesture) return originalMove(pointer);
    if (!control.dragging || pointer?.button !== -1) return;
    const point = hit(pointer, gesture.plane);
    if (!point) return;
    const { start } = gesture;
    if (gesture.central) {
      const delta = point.sub(gesture.point);
      start.object.position.copy(start.position).add(delta);
      start.object.position.y = start.position.y;
      start.object.scale.copy(start.scale);
    } else {
      applyAnchoredScale(start, point.sub(gesture.point).dot(gesture.direction), snapEnabled());
      if (start.object.userData.kind === 'wall') wallChanged(start.object);
    }
    control.dispatchEvent({ type: 'change' });
    control.dispatchEvent({ type: 'objectChange' });
  };
  control.pointerUp = pointer => {
    originalUp(pointer);
    gesture = null;
  };
  return {
    get mode() { return gesture ? (gesture.central ? 'translate' : 'anchored-scale') : null; },
    cancel() {
      if (!gesture) return false;
      const { start } = gesture;
      start.object.position.copy(start.position);
      start.object.scale.copy(start.scale);
      if (start.object.userData.kind === 'wall') {
        start.object.userData.length = start.length;
        wallChanged(start.object);
      }
      control.pointerUp({ button: 0 });
      control.dispatchEvent({ type: 'objectChange' });
      return true;
    },
  };
}
