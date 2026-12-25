import * as THREE from 'three';
import { state } from './state.js';
import { scene, requestRender } from './scene.js';

const bounds = new THREE.Box3();
const partBounds = new THREE.Box3();
let selection = null;

const vertexShader = `
  uniform float uMinY;
  uniform float uHeight;
  varying float vHeight;
  void main() {
    vec4 world = modelMatrix * vec4(position + normal * 0.004, 1.0);
    vHeight = (world.y - uMinY) / uHeight;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const scanFunctions = `
  uniform float uPhase;
  uniform float uStatic;
  varying float vHeight;
  float band() {
    float distanceToBand = abs(vHeight - uPhase);
    return (1.0 - smoothstep(0.005, 0.035, distanceToBand)) * (1.0 - uStatic);
  }
`;

function createMaterials(uniforms) {
  const common = {
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  };
  return [
    new THREE.ShaderMaterial({
      ...common,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader,
      fragmentShader: `${scanFunctions}
        void main() {
          gl_FragColor = vec4(1.0, 0.78, 0.025, 0.2);
        }
      `,
    }),
  ];
}

function markEffect(effect) {
  effect.userData.selectionScan = true;
  effect.raycast = () => {};
  effect.castShadow = false;
  effect.receiveShadow = false;
  effect.renderOrder = 4;
  return effect;
}

function isAttached(root) {
  for (let node = root; node; node = node.parent) {
    if (!node.visible) return false;
    if (node === scene) return true;
  }
  return false;
}

function updateBounds() {
  selection.root.updateWorldMatrix(true, true);
  bounds.makeEmpty();
  for (const mesh of selection.meshes) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    partBounds.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    bounds.union(partBounds);
  }
  selection.uniforms.uMinY.value = bounds.min.y;
  selection.uniforms.uHeight.value = Math.max(0.05, bounds.max.y - bounds.min.y);
}

export function clearSelectionScan() {
  if (!selection) return;
  for (const effect of selection.effects) {
    effect.removeFromParent();
  }
  selection.materials.forEach(material => material.dispose());
  selection = null;
  requestRender();
}

export function setSelectionScan(root) {
  if (selection?.root === root) return;
  clearSelectionScan();
  if (!root || state.editMode || state.showAllFloors || !isAttached(root)) return;
  const meshes = [];
  root.traverse(node => {
    if (node.isMesh && !node.userData.selectionScan && node.geometry?.attributes.position && node.visible) meshes.push(node);
  });
  if (!meshes.length) return;
  const uniforms = {
    uMinY: { value: 0 }, uHeight: { value: 1 },
    uPhase: { value: 0 }, uStatic: { value: 1 },
  };
  const materials = createMaterials(uniforms);
  selection = { root, meshes, uniforms, materials, effects: [], floorId: state.activeFloorId };

  meshes.forEach(mesh => {
    const surface = markEffect(new THREE.Mesh(mesh.geometry, materials[0]));
    mesh.add(surface);
    selection.effects.push(surface);
  });
  updateBounds();
  requestRender();
}

export function tickSelectionScan(now = performance.now()) {
  if (!selection) return false;
  if (state.editMode || state.showAllFloors || !isAttached(selection.root)
    || selection.floorId !== state.activeFloorId) {
    clearSelectionScan();
    return false;
  }
  return false;
}

export function getSelectionScanState() {
  return { id: selection?.root.userData.id || null, particles: 0, active: !!selection };
}
