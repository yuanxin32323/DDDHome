import assert from "node:assert/strict";
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { styleTransformControls } from "../js/transform-style.js";

const element = () => ({
  style: {}, children: [], hidden: false,
  classList: { toggle() {} }, setAttribute() {},
  appendChild(child) { this.children.push(child); },
  addEventListener() {}, removeEventListener() {},
});
globalThis.document = { createElement: element };
const canvas = { ...element(), clientWidth: 1280, clientHeight: 720, parentElement: element() };
const camera = new THREE.PerspectiveCamera(38, 1280 / 720, .1, 100);
camera.position.set(6, 6, 6);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const control = new TransformControls(camera, canvas);
const picker = control._gizmo.picker.translate.children.map((mesh) => ({ mesh, geometry: mesh.geometry, material: mesh.material, color: mesh.material.color.getHex() }));
const geometry = control._gizmo.gizmo.scale.children.map((mesh) => mesh.geometry);
styleTransformControls(control, canvas);
styleTransformControls(control, canvas);
assert.equal(canvas.parentElement.children.length, 1, "installing again must not duplicate labels");
for (const item of picker) {
  assert.equal(item.mesh.geometry, item.geometry);
  assert.equal(item.mesh.material, item.material);
  assert.equal(item.mesh.material.color.getHex(), item.color, "native invisible hit targets are untouched");
}
assert.deepEqual(control._gizmo.gizmo.scale.children.map((mesh) => mesh.geometry), geometry);
const scene = new THREE.Scene();
const model = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
scene.add(model, control.getHelper());
control.attach(model);
scene.updateMatrixWorld(true);
assert.equal(canvas.parentElement.children[0].hidden, false);
assert.equal(control._gizmo.gizmo.translate.children.find((mesh) => mesh.name === "X").material.color.getHex(), 0xe5e8eb);
control.axis = "X";
scene.updateMatrixWorld(true);
assert.equal(control._gizmo.gizmo.translate.children.find((mesh) => mesh.name === "X").material.color.getHex(), 0xf5c518);
control.detach();
assert.equal(canvas.parentElement.children[0].hidden, true, "detaching hides labels immediately without extra rendering");
console.log("Transform style preserves picking/geometry and applies neutral/active feedback");
