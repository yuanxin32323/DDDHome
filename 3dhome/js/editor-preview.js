import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { state } from './state.js';
import { requestFrame } from './frame-loop.js';
import { scene, home, matWall, matWallEdge, PERSPECTIVE_EDGE_LAYER, floorsGroup, renderer as mainRenderer } from './scene.js';
import { getEditorSelection } from './editor-selection.js';
import { isFloorSceneReady } from './floors.js';

let renderer, camera, controls, environment, annotation, viewport, canvas, errorBox, markerLabel;
let dirty = true, failed = false, lastDraw = 0, framedFloor = null, lastSize = '';
let readyFloor = null, forceFit = true, wasVisible = false;
function invalidate() {
  dirty = true;
  requestFrame();
}
const excluded = node => node.userData?.pickProxy || node.userData?.wallPickProxy || node.userData?.selectionScan
  || node.userData?.placementPreview || node.userData?.kind === 'zone-selection' || node.userData?.kind === 'zone-outline';

function meshBounds(root, box = new THREE.Box3()) {
  root.updateWorldMatrix(true, true);
  root.traverseVisible(node => {
    if (!node.isMesh || excluded(node) || node.userData.groundShadow || !node.geometry) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    box.union(node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld));
  });
  return box;
}

function fitDistance(box, center, outward) {
  const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(outward, new THREE.Vector3(), camera.up));
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  let distance = .5;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const offset = new THREE.Vector3(x, y, z).sub(center);
    distance = Math.max(distance, offset.dot(outward) + Math.abs(offset.dot(right)) / (tan * camera.aspect * .85), offset.dot(outward) + Math.abs(offset.dot(up)) / (tan * .85));
  }
  return distance;
}

function frameFloor() {
  // Selection and edits refresh the model without changing the user's camera.
  if (!forceFit && framedFloor === state.activeFloorId) return;
  const box = meshBounds(home);
  if (box.isEmpty()) box.set(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 1, 2));
  const center = box.getCenter(new THREE.Vector3());
  const extent = box.getSize(new THREE.Vector3()).length();
  const outward = new THREE.Vector3(1, 0, 1).normalize().setY(1).normalize();
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(outward, fitDistance(box, center, outward));
  camera.lookAt(center);
  controls.maxDistance = Math.max(100, extent * 10);
  camera.far = Math.max(200, controls.maxDistance * 2);
  camera.updateProjectionMatrix();
  framedFloor = state.activeFloorId; forceFit = false;
  controls.update();
}

function updateMarker(selected) {
  const show = selected && ['device', 'collection'].includes(selected.kind) && !selected.value.modelId
    && Number.isFinite(selected.value.x) && Number.isFinite(selected.value.z);
  annotation.visible = !!show;
  markerLabel.hidden = !show;
  if (!show) return;
  const item = selected.value, y = Math.max(.1, item.y || .35);
  annotation.position.set(item.x, 0, item.z);
  annotation.children[0].position.y = y;
  annotation.children[1].scale.y = y;
  const icons = { light: '☀', switch: '⏻', sensor: '◉', binary_sensor: '◈', cover: '▥', fan: '✣', scene: '▷' };
  const label = `${icons[item.type] || '◇'} ${item.name || '位置标记'}`;
  if (markerLabel.textContent !== label) markerLabel.textContent = label;
  camera.updateMatrixWorld();
  const point = new THREE.Vector3(item.x, y + .15, item.z).project(camera);
  markerLabel.hidden = point.z < -1 || point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1;
  markerLabel.style.left = `${THREE.MathUtils.clamp((point.x + 1) * 50, 12, 88)}%`;
  markerLabel.style.top = `${THREE.MathUtils.clamp((1 - point.y) * 50, 20, 92)}%`;
}

function makeControls(target) {
  controls?.dispose();
  controls = new OrbitControls(camera, canvas);
  controls.enablePan = false; controls.enableDamping = false;
  controls.minDistance = .3; controls.maxDistance = 200;
  controls.minPolarAngle = .08; controls.maxPolarAngle = Math.PI / 2 - .03;
  controls.touches.ONE = THREE.TOUCH.ROTATE;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
  controls.mouseButtons.RIGHT = null;
  if (target) { controls.target.copy(target); controls.update(); }
  controls.addEventListener('change', invalidate);
}

function createResources() {
  try {
    canvas = document.getElementById('editor-preview-canvas');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(1); renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = mainRenderer.outputColorSpace;
    renderer.toneMapping = mainRenderer.toneMapping;
    renderer.toneMappingExposure = mainRenderer.toneMappingExposure;
    const generator = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
    try { environment = generator.fromScene(room, .04); }
    finally { generator.dispose(); room.dispose(); }
    camera = new THREE.PerspectiveCamera(38, 1.6, .02, 300);
    camera.layers.enable(PERSPECTIVE_EDGE_LAYER);
    makeControls();
    annotation = new THREE.Group();
    const point = new THREE.Mesh(new THREE.SphereGeometry(.06, 12, 8), new THREE.MeshBasicMaterial({ color: 0x8de8c3, depthTest: false }));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), new THREE.LineBasicMaterial({ color: 0x8de8c3, transparent: true, opacity: .7, depthTest: false }));
    point.renderOrder = line.renderOrder = 100;
    annotation.add(point, line);
    const owner = renderer;
    canvas.addEventListener('webglcontextlost', event => {
      if (renderer !== owner) return;
      event.preventDefault(); failed = true; errorBox.hidden = false;
    });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    errorBox.hidden = true; lastSize = ''; forceFit = true; dirty = true;
    return true;
  } catch {
    disposeResources(); failed = true; errorBox.hidden = false;
    return false;
  }
}

function disposeResources() {
  controls?.dispose(); controls = null;
  environment?.dispose(); environment = null;
  annotation?.removeFromParent();
  annotation?.traverse(node => { node.geometry?.dispose(); node.material?.dispose(); });
  annotation = null;
  if (renderer) {
    // A new canvas avoids reusing a deliberately lost WebGL context on re-entry.
    const previous = renderer.domElement;
    const previousRenderer = renderer;
    renderer = null;
    previousRenderer.dispose();
    previous.replaceWith(previous.cloneNode(false));
    previousRenderer.forceContextLoss();
  }
  renderer = null; camera = null; framedFloor = null; lastSize = ''; wasVisible = false;
}

export function initEditorPreview(preferences, savePreference) {
  viewport = document.getElementById('editor-preview-viewport');
  errorBox = document.getElementById('editor-preview-error');
  markerLabel = document.getElementById('editor-preview-marker');
  const toggle = document.getElementById('editor-preview-toggle');
  const reset = document.getElementById('editor-preview-reset');
  // Only an explicit fold changes the preference; view/keyboard changes hide the whole section.
  function setExpanded(open) {
    toggle.setAttribute('aria-expanded', String(open));
    viewport.hidden = reset.hidden = !open;
    invalidate();
  }
  setExpanded(preferences?.editorPreviewExpanded === true);
  toggle.addEventListener('click', () => {
    setExpanded(viewport.hidden);
    void savePreference('editorPreviewExpanded', !viewport.hidden);
  });
  reset.addEventListener('click', () => { forceFit = true; invalidate(); });
  document.getElementById('editor-preview-retry').addEventListener('click', () => { disposeResources(); failed = false; invalidate(); });
  document.addEventListener('floor-scene-ready', event => {
    forceFit ||= readyFloor !== event.detail.floorId;
    readyFloor = event.detail.floorId; invalidate();
  });
  document.addEventListener('editor-selection-change', invalidate);
  document.addEventListener('workspacelayoutchange', invalidate);
  document.addEventListener('editor-cross-canvas-gesture', () => {
    if (controls) { const target = controls.target.clone(); makeControls(target); controls.enabled = false; }
  });
  document.addEventListener('editor-cross-canvas-release', () => { if (controls) controls.enabled = true; });
  new ResizeObserver(invalidate).observe(viewport);
}

export function tickEditorPreview(now, sceneChanged) {
  if (!viewport) return;
  if (!state.editMode) {
    if (renderer) disposeResources();
    failed = false; return;
  }
  const section = document.getElementById('editor-mini-preview');
  const visible = state.viewMode === 'plan' && !section.hidden && !viewport.hidden && !document.hidden && viewport.getClientRects().length > 0 && getComputedStyle(viewport).visibility !== 'hidden';
  if (!visible) { wasVisible = false; return; }
  if (!isFloorSceneReady() || state.viewTweening) {
    if (canvas) canvas.style.visibility = 'hidden';
    markerLabel.hidden = true; wasVisible = false; return;
  }
  if (!wasVisible || readyFloor !== state.activeFloorId) { dirty = true; forceFit ||= readyFloor !== state.activeFloorId; }
  readyFloor = state.activeFloorId; wasVisible = true;
  dirty ||= sceneChanged;
  if (!dirty || failed) return;
  if (now - lastDraw < 50) return requestFrame();
  if (!renderer && !createResources()) return;
  canvas.style.visibility = '';
  const width = Math.max(1, viewport.clientWidth), height = Math.max(1, viewport.clientHeight);
  if (lastSize !== `${width}:${height}`) {
    lastSize = `${width}:${height}`;
    renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
  }
  const selected = getEditorSelection();
  const originalBackground = scene.background;
  const originalEnvironment = scene.environment;
  const wallMaterials = new Map();
  const hidden = [];
  const hide = node => { if (node.visible) { hidden.push(node); node.visible = false; } };
  try {
    frameFloor(); updateMarker(selected);
    // Render the live model without the main canvas's editing aids.
    for (const child of scene.children) if (child !== home && !child.isLight) hide(child);
    home.traverse(node => {
      if (excluded(node) || node.userData?.isStackedFloor) hide(node);
      const material = node.material;
      const finish = node.userData._matBackup || material;
      if ((finish !== matWall && finish !== matWallEdge) || wallMaterials.has(material)) return;
      // Explicit PMREM maps belong to their renderer, including on selection clones.
      wallMaterials.set(material, { envMap: material.envMap, opacity: material.opacity });
      material.envMap = environment.texture;
      material.opacity = finish.opacity;
    });
    floorsGroup.traverse(node => { if (node.isLine || node.isGridHelper) hide(node); });
    scene.background = null;
    scene.environment = environment.texture;
    scene.add(annotation);
    renderer.render(scene, camera);
    dirty = false; lastDraw = now;
  } catch {
    failed = true; errorBox.hidden = false;
  } finally {
    scene.remove(annotation);
    scene.background = originalBackground;
    scene.environment = originalEnvironment;
    for (const [material, original] of wallMaterials) Object.assign(material, original);
    for (const node of hidden) node.visible = true;
  }
}
