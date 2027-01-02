import * as THREE from 'three';
import { state } from '../../core/state/state.js';
import { furnitureModel } from '../../domain/furniture/defaults.js';

// Power is not evidence that a motor/compressor is running. The optional
// switch drives an indicator only; this module never sends a service call.
export function hasPower(sourceId, ha) {
  const source = state.devices.find(d => d.id === sourceId && d.type === 'switch');
  if (!source?.entityId) return !!source?.on;
  return !source.haUnavailable && /^(switch|input_boolean)\./.test(source.entityId)
    && ha.ready && ha.status === 'connected' && ha.getState(source.entityId)?.state === 'on';
}

export function createPowerIndicator(group, base, type) {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
  // Extra lit surfaces that share the same power state but read dimmer than
  // the main indicator (backlit keyboard decks next to a bright screen).
  const extra = [];
  let mesh;
  if (base === 'tv') {
    const geometry = new THREE.PlaneGeometry(1.54, .86);
    const colors = [0x244fa3, 0x69dfeb, 0x514084, 0x2452a3].flatMap(hex => new THREE.Color(hex).toArray());
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    material.vertexColors = true;
    mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(0, .963, -.091);
    mesh.rotation.x = -.065;
    mesh.translateZ(.033);
  } else if (base === 'fridge') {
    material.color.setHex(0x56ffdf);
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(.11, .022), material);
    mesh.position.set(-.2, 1.52, .376);
  } else if (base === 'steamOven' || base === 'dishwasher') {
    material.color.setHex(0x56ffdf);
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(.07, .013), material);
    if (base === 'steamOven') mesh.position.set(0, .405, .253);
    else mesh.position.set(.204, .741, .297);
  } else if (base === 'computer') {
    // The lit screen itself is the state; desktop and laptop panels differ.
    material.color.setHex(0xcdefff);
    if (furnitureModel(type)?.key === 'laptop') {
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(.31, .19), material);
      mesh.position.set(0, .120, .0115);
      const lid = new THREE.Group();
      lid.position.set(0, .016, -.118);
      lid.rotation.x = -.25;
      lid.add(mesh);
      mesh = lid;
      // Backlit key deck: a soft glow just above the keycaps.
      const deck = new THREE.MeshBasicMaterial({ color: 0x9ae0ff, transparent: true, depthWrite: false, toneMapped: false });
      const keys = new THREE.Mesh(new THREE.PlaneGeometry(.286, .122), deck);
      keys.rotation.x = -Math.PI / 2;
      keys.position.set(0, .0202, .002);
      keys.name = 'power-indicator-keys';
      extra.push({ mesh: keys, material: deck, k: .5 });
      group.add(keys);
    } else {
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(.53, .28), material);
      mesh.position.set(0, .362, .0185);
      // Keyboard deck glow, slightly above the keycap faces (y ≈ .016).
      const deck = new THREE.MeshBasicMaterial({ color: 0x9ae0ff, transparent: true, depthWrite: false, toneMapped: false });
      const keys = new THREE.Mesh(new THREE.PlaneGeometry(.386, .098), deck);
      keys.rotation.x = -Math.PI / 2;
      keys.position.set(-.03, .0176, .175);
      keys.name = 'power-indicator-keys';
      extra.push({ mesh: keys, material: deck, k: .5 });
      group.add(keys);
    }
  } else {    material.color.setHex(0x5ce3e9);
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(.30, .14), material);
    mesh.position.set(0, 1.144, .569);
    mesh.rotation.x = -.36;
    mesh.translateY(.047);
    mesh.rotateX(-Math.PI / 2);
  }
  mesh.name = 'power-indicator';
  group.add(mesh);
  return strength => {
    material.opacity = strength * .95;
    for (const item of extra) item.material.opacity = strength * item.k;
  };
}
