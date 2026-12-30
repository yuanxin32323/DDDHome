import * as THREE from 'three';

// The smart speaker's halo light ring. This module owns the animation only;
// appliance-effects.js attaches it to a device model and decides when HA has
// started or stopped it. Keeping the colour cycle out of white-devices.js means
// the static shell geometry, its bounds and saved layouts stay untouched.

const SEGMENTS = 48;
const RADIUS = .062;
const TUBE = .006;

/**
 * Build the halo ring mesh for one speaker instance. The material is owned by
 * this mesh (ownMaterial) so each device can cycle its own hue without sharing
 * state, and it is disposed together with the model.
 */
export function createHaloRing() {
  const geometry = new THREE.TorusGeometry(RADIUS, TUBE, 10, SEGMENTS);
  // Lay the torus flat so it reads as a ring on the top dish.
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'speaker-halo';
  // Sit just above the recessed top dish (shell tops out at .30, dish rim .316).
  mesh.position.y = .318;
  mesh.userData.ownMaterial = true;
  mesh.raycast = () => {};
  return mesh;
}

const color = new THREE.Color();

/**
 * Paint one frame of the colour cycle. `phase` advances continuously while the
 * effect runs; `strength` fades the ring in and out with the attach/detach
 * transition so starting and stopping never pops.
 */
export function paintHaloRing(mesh, phase, strength) {
  const material = mesh.material;
  color.setHSL((phase % 1 + 1) % 1, .85, .6);
  material.color.copy(color);
  material.opacity = Math.min(1, strength) * .95;
}