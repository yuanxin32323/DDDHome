import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFurniturePlacementPreview } from '../js/furniture-placement-preview.js';

const geometry = new THREE.BoxGeometry(1, 2, 0.3);
const source = new THREE.MeshStandardMaterial({ color: 0xaaaaaa });
let geometryDisposed = 0;
let sourceDisposed = 0;
geometry.addEventListener('dispose', () => geometryDisposed++);
source.addEventListener('dispose', () => sourceDisposed++);
const parent = new THREE.Scene();
let renders = 0;
let builds = 0;
const preview = createFurniturePlacementPreview({
  parent,
  requestRender: () => renders++,
  buildParts: () => {
    builds++;
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, source), new THREE.Mesh(geometry, [source, source]));
    return group;
  },
});

preview.show('sideboard', { x: 0, z: 0 });
const ghost = parent.getObjectByName('furniture-placement-preview');
assert(ghost?.visible);
assert.equal(renders, 1, 'first preview at origin still requests a draw');
assert.equal(ghost.userData.id, undefined, 'preview must not masquerade as a saved entity');
assert.equal(ghost.children[0].geometry, geometry);
assert.notEqual(ghost.children[0].material, source);
assert.equal(ghost.children[0].material, ghost.children[1].material[0]);
assert.equal(source.opacity, 1, 'real furniture remains opaque');
assert.equal(source.transparent, false);
assert.equal(ghost.children[0].material.opacity, 0.48);
assert.equal(ghost.children[0].material.depthWrite, false);
preview.show('sideboard', { x: 1.25, z: -2.5 }, Math.PI / 2);
assert.equal(builds, 1, 'moving must reuse the same meshes');
assert.deepEqual(ghost.position.toArray(), [1.25, 0, -2.5]);
assert.equal(ghost.rotation.y, Math.PI / 2);
preview.show('sideboard', { x: 1.25, z: -2.5 }, Math.PI / 2);
assert.equal(renders, 2, 'stationary preview does not force WebGL draws');
preview.hide();
assert.equal(ghost.visible, false);
preview.show('sideboard', { x: 2, z: 0 });
assert.equal(ghost.visible, true);
let previewDisposed = 0;
ghost.children[0].material.addEventListener('dispose', () => previewDisposed++);
preview.show('wardrobe', { x: 3, z: 0 });
assert.equal(previewDisposed, 1);
assert.equal(ghost.parent, null);
assert.equal(builds, 2);
preview.clear();
preview.clear();
assert.equal(parent.children.length, 0);
assert.equal(sourceDisposed, 0);
assert.equal(geometryDisposed, 0);
geometry.dispose(); source.dispose();
console.log('furniture placement preview: PASS');
