import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { captureAnchoredTransform, applyAnchoredScale, installAnchoredTransform, minimumModelRootY } from '../js/anchored-transform.js';
import { cloneFloorSnapshot } from '../js/floor-data.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
function model() {
  const object = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 1), new THREE.MeshBasicMaterial());
  mesh.position.set(0.3, 1.5, -0.2);
  object.add(mesh);
  object.userData.kind = 'furniture';
  object.position.set(2, 0, -3);
  object.rotation.y = 0.73;
  object.scale.set(1.2, 0.8, 1.5);
  new THREE.Group().add(object);
  return object;
}
function fixedFace(start) {
  const point = new THREE.Vector3();
  point[start.axis] = start.sign > 0 ? start.bounds.min[start.axis] : start.bounds.max[start.axis];
  return start.object.localToWorld(point);
}
{
  // A wall-mounted model's geometry begins at 1.9m, rather than at its root.
  const object = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 0.3), new THREE.MeshBasicMaterial());
  mesh.position.y = 2.05;
  object.add(mesh);
  object.userData.kind = 'furniture';
  const start = captureAnchoredTransform(object, 'y', 1);
  const bottom = new THREE.Box3().setFromObject(object).min.y;
  applyAnchoredScale(start, 0.3);
  assert.ok(object.position.y < 0, 'valid upper-face extension requires a signed root coordinate');
  close(new THREE.Box3().setFromObject(object).min.y, bottom);
  assert.ok(object.position.y >= minimumModelRootY(object));
  const snapshot = cloneFloorSnapshot({ id: 'floor', furniture: [{ id: 'ac', y: object.position.y, scale: { x: 1, y: object.scale.y, z: 1 } }] });
  const saved = JSON.parse(JSON.stringify(snapshot)).furniture[0];
  const restored = object.clone();
  restored.position.y = saved.y;
  restored.scale.y = saved.scale.y;
  close(new THREE.Box3().setFromObject(restored).min.y, bottom);
  const lower = captureAnchoredTransform(object, 'y', -1);
  applyAnchoredScale(lower, -100);
  close(new THREE.Box3().setFromObject(object).min.y, 0);
  close(object.position.y, minimumModelRootY(object));
}
for (const axis of ['x', 'y', 'z']) for (const sign of [-1, 1]) {
  const object = model();
  const start = captureAnchoredTransform(object, axis, sign);
  const fixed = fixedFace(start);
  applyAnchoredScale(start, 0.43 * sign, true);
  assert.ok(fixedFace(start).distanceTo(fixed) < 1e-6, `${axis}/${sign}: opposite face moved`);
  assert.ok(new THREE.Box3().setFromObject(object).min.y >= -1e-6);
  for (const other of ['x', 'y', 'z'].filter(a => a !== axis)) close(object.scale[other], start.scale[other]);
  applyAnchoredScale(start, -100 * sign);
  assert.ok(object.scale[axis] > 0);
  assert.ok(fixedFace(start).distanceTo(fixed) < 1e-6);
}
{
  const wall = model();
  wall.userData.kind = 'wall'; wall.userData.length = 4;
  wall.scale.set(1, 1, 1);
  const start = captureAnchoredTransform(wall, 'x', -1);
  const fixed = fixedFace(start);
  applyAnchoredScale(start, -1);
  close(wall.userData.length, 5);
  const endpoint = new THREE.Vector3(wall.userData.length / 2, 0, 0);
  assert.ok(wall.localToWorld(endpoint).distanceTo(fixed) < 1e-6);
  assert.deepEqual(wall.scale.toArray(), [1, 1, 1]);
}
{
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(4, 8, 10); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const object = model(); object.position.set(0, 0.5, 0);
  const control = new TransformControls(camera);
  object.parent.add(control.getHelper());
  control.attach(object); control.setMode('scale');
  const adapter = installAnchoredTransform(control);
  control.getHelper().updateMatrixWorld(true);
  const toPointer = point => { const p = point.clone().project(camera); return { x: p.x, y: p.y, button: 0 }; };
  const start = object.position.clone(); const scale = object.scale.clone();
  control.axis = 'XYZ';
  control.pointerDown(toPointer(start));
  assert.equal(adapter.mode, 'translate');
  const target = start.clone().add(new THREE.Vector3(1, 0, -2));
  control.pointerMove({ ...toPointer(target), button: -1 });
  assert.ok(object.position.distanceTo(target) < 1e-6);
  assert.ok(object.scale.distanceTo(scale) < 1e-6);
  assert.equal(adapter.cancel(), true);
  assert.ok(object.position.distanceTo(start) < 1e-6);
  assert.equal(control.dragging, false);
  assert.equal(control.mode, 'scale');
  control.axis = 'X'; control.getHelper().updateMatrixWorld(true);
  control.pointerDown(toPointer(start.clone().add(new THREE.Vector3(1, 0, 0))));
  assert.equal(adapter.mode, 'anchored-scale');
  control.pointerMove({ ...toPointer(start.clone().add(new THREE.Vector3(2, 0, 0))), button: -1 });
  assert.ok(object.scale.x > scale.x);
  control.pointerUp({ button: 0 });
  assert.equal(adapter.mode, null);
}
console.log('anchored transform: fixed faces, rotated axes, ground limit, wall endpoint, central move and cancel passed');
