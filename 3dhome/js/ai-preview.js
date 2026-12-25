import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildFurnitureParts } from './furniture-geometry.js';
import { floorShapeGeometry, joinedWallBoxes, openingCutsForWall, wallJoinPadding } from './floor-geometry.js';

const measurements = new Map();
export function furnitureMetrics(type) {
  if (!measurements.has(type)) {
    const model = buildFurnitureParts(type);
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    measurements.set(type, { width: size.x, height: size.y, depth: size.z, centerX: center.x, centerZ: center.z, minY: box.min.y });
    disposeGeometry(model);
  }
  return measurements.get(type);
}

function disposeGeometry(root) {
  root.traverse(object => { if (object.geometry && !object.geometry.userData.shared) object.geometry.dispose(); });
}

export function createAiPreview(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .9;
  renderer.setClearColor(0x262d34);
  const scene = new THREE.Scene(), group = new THREE.Group();
  scene.add(group, new THREE.HemisphereLight(0xe8f2ff, 0x5e6570, 1.9));
  const sun = new THREE.DirectionalLight(0xfff8ee, 2.2); sun.position.set(-7, 14, 8); scene.add(sun);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 5000);
  const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * .49;
  const wallMaterial = new THREE.MeshStandardMaterial({ color: 0xcbd4dd, transparent: true, opacity: .5, depthWrite: false, side: THREE.DoubleSide });
  const edgeMaterial = new THREE.MeshStandardMaterial({ color: 0xf0f3f6 });
  const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x65717e, roughness: .9, side: THREE.DoubleSide });
  // In a true top view the lintel hides the entire opening. Project the spans
  // onto the wall cap in the plan colors, never into the committed geometry.
  const marks = new THREE.Group();
  const doorInk = new THREE.MeshBasicMaterial({ color: 0xd58b3e, toneMapped: false });
  const windowInk = new THREE.MeshBasicMaterial({ color: 0x368bd5, toneMapped: false });
  scene.add(marks);
  let disposed = false, frame = 0, dirty = true, last = 0, lastFloor = null;
  const render = () => {
    if (disposed) return;
    const now = performance.now();
    if (!document.hidden && canvas.getClientRects().length && now - last >= 50) {
      const changed = controls.update();
      if (dirty || changed) {
        marks.visible = controls.getPolarAngle() < .16;
        canvas.parentElement.classList.toggle('ai-from-above', marks.visible);
        renderer.render(scene, camera); dirty = false;
      }
      last = now;
    }
    frame = requestAnimationFrame(render);
  };
  controls.addEventListener('change', () => { dirty = true; });
  let aspect = 1;
  // Compute a frustum from the projected extent, not from a square viewport.
  // Switching between the model and split view preserves the user's orbit.
  function frameModel() {
    if (!lastFloor || !group.children.length) return;
    const bounds = new THREE.Box3().setFromObject(group);
    camera.updateMatrixWorld();
    bounds.applyMatrix4(camera.matrixWorldInverse);
    const size = bounds.getSize(new THREE.Vector3());
    const height = Math.max(size.y, size.x / aspect, .5) * .56;
    camera.left = -height * aspect; camera.right = height * aspect;
    camera.top = height; camera.bottom = -height;
    camera.updateProjectionMatrix(); dirty = true;
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    renderer.setSize(rect.width, rect.height, false); aspect = rect.width / rect.height; frameModel();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  function fit(fromAbove = false) {
    if (!lastFloor) return;
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const direction = fromAbove ? new THREE.Vector3(0, 1, .0001) : new THREE.Vector3(.42, 1.52, 1);
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction.normalize(), Math.max(10, size.length() * 1.3));
    camera.zoom = 1; controls.minZoom = .2; controls.maxZoom = 24;
    controls.update(); resize();
  }
  function update(floor, { reset = false } = {}) {
    const first = !lastFloor;
    lastFloor = floor;
    disposeGeometry(group); group.clear(); disposeGeometry(marks); marks.clear();
    if (!floor) { dirty = true; return; }
    const safeWalls = floor.walls.filter(w => [w.x1, w.z1, w.x2, w.z2, w.height, w.thickness].every(Number.isFinite) && w.thickness > 0 && w.height > 0);
    const shape = floorShapeGeometry(safeWalls);
    if (shape) { const mesh = new THREE.Mesh(shape.geometry, floorMaterial); mesh.position.y = -.004; group.add(mesh); }
    const openings = [...floor.doors.map(v => ({ ...v, kind: 'door' })), ...floor.windows.map(v => ({ ...v, kind: 'window' }))];
    const byId = new Map(safeWalls.map(w => [w.id, w]));
    for (const o of openings) {
      const host = byId.get(o.wallId);
      if (!host) continue;
      const span = new THREE.BoxGeometry(o.width, .01, Math.max(host.thickness + .045, .16));
      const stripe = new THREE.Mesh(span, o.kind === 'door' ? doorInk : windowInk);
      stripe.position.set(o.x, host.height + .07, o.z); stripe.rotation.y = o.rotY;
      marks.add(stripe);
    }
    for (const wall of safeWalls) {
      const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
      const root = new THREE.Group(); root.position.set((wall.x1 + wall.x2) / 2, 0, (wall.z1 + wall.z2) / 2);
      root.rotation.y = -Math.atan2(wall.z2 - wall.z1, wall.x2 - wall.x1);
      const start = wallJoinPadding(wall, floor.walls, 'start'), end = wallJoinPadding(wall, floor.walls, 'end');
      for (const b of joinedWallBoxes(length, wall.height, wall.thickness, openingCutsForWall(wall, openings), start, end)) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wallMaterial); mesh.position.set(b.x, b.y, b.z); root.add(mesh);
      }
      const edge = new THREE.Mesh(new THREE.BoxGeometry(length + start + end + .04, .065, Math.max(wall.thickness + .045, .16)), edgeMaterial);
      edge.position.set((end - start) / 2, wall.height + .025, 0); root.add(edge); group.add(root);
    }
    for (const item of floor.furniture) {
      const model = buildFurnitureParts(item.type);
      model.position.set(item.x, item.y || 0, item.z); model.rotation.y = item.rotY || 0;
      model.scale.set(item.scale.x, item.scale.y, item.scale.z); group.add(model);
    }
    if (first || reset) fit();
    dirty = true;
  }
  render();
  return { update, reset: () => fit(), top: () => fit(true), dispose() {
    disposed = true; cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
    disposeGeometry(group); disposeGeometry(marks); doorInk.dispose(); windowInk.dispose();
    wallMaterial.dispose(); edgeMaterial.dispose(); floorMaterial.dispose(); renderer.dispose();
  } };
}
