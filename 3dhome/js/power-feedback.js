import * as THREE from 'three';
import { state } from './state.js';

// Power is not evidence that a motor/compressor is running. The optional
// switch drives an indicator only; this module never sends a service call.
export function hasPower(sourceId, ha) {
  const source = state.devices.find(d => d.id === sourceId && d.type === 'switch');
  if (!source?.entityId) return !!source?.on;
  return !source.haUnavailable && /^(switch|input_boolean)\./.test(source.entityId)
    && ha.ready && ha.status === 'connected' && ha.getState(source.entityId)?.state === 'on';
}

export function createPowerIndicator(group, base) {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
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
  } else {
    material.color.setHex(0x5ce3e9);
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(.30, .14), material);
    mesh.position.set(0, 1.144, .569);
    mesh.rotation.x = -.36;
    mesh.translateY(.047);
    mesh.rotateX(-Math.PI / 2);
  }
  mesh.name = 'power-indicator';
  group.add(mesh);
  return strength => { material.opacity = strength * .95; };
}
