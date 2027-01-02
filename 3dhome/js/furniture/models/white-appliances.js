import * as THREE from 'three';
import { group, turned, mesh, cyl, rod, slab, box, white, pearl, mist, inset, cachedModel } from '../../renderer/geometry/white-parts.js';
import { panel } from '../../renderer/geometry/model-parts.js';

export function buildWhiteAc() {
  const root = group();
  // Wall clearance, floor-based pivot and +Z air outlet match the editor.
  panel(root, mist, .83, .233, .064, .068, .016, 0, 2.047, -.077);
  panel(root, pearl, .948, .308, .196, .096, .047, 0, 2.044, .016);
  panel(root, white, .956, .216, .068, .078, .031, 0, 2.092, .09);
  panel(root, inset, .79, .056, .023, .027, .009, 0, 1.959, .108);
  slab(root, pearl, .753, .014, .063, 0, 1.95, .123, .03, .006).rotation.x = -.29;
  panel(root, mist, .06, .012, .004, .006, .001, .34, 2.055, .126);
  for (let i = -1; i <= 1; i++) {
    slab(root, mist, .64, .004, .009, 0, 2.198, -.004 + i * .022, .004);
  }
  return root;
}

const centerY = 1.035;

function desktopComputer() {
  const root = group();
  // Front faces +Z. Monitor, keyboard and mouse sit on the floor; no tower.
  slab(root, pearl, .30, .018, .20, 0, .009, 0, .05, .008);
  panel(root, pearl, .072, .19, .046, .014, .006, 0, .113, -.03);
  panel(root, white, .60, .35, .026, .026, .010, 0, .36, 0);
  panel(root, inset, .556, .305, .006, .012, .002, 0, .362, .014);
  // Keyboard and mouse in front of the screen.
  slab(root, pearl, .44, .014, .145, -.03, .007, .175, .022, .006);
  slab(root, inset, .40, .003, .11, -.03, .0145, .175, .006, .002);
  box(root, white, .070, .028, .105, .245, .014, .300, .030);
  return root;
}

function laptop() {
  const root = group();
  // Base with a recessed keyboard well and a trackpad facing +Z.
  slab(root, white, .355, .016, .245, 0, .008, 0, .022, .006);
  slab(root, inset, .305, .003, .140, 0, .0175, 0, .006, .002);
  slab(root, pearl, .110, .004, .055, 0, .018, .096, .004, .002);
  // The lid pivots at the back edge and leans away from the viewer.
  const hinge = group(root, 0, .016, -.118);
  hinge.rotation.x = -0.25;
  panel(hinge, white, .355, .235, .012, .016, .004, 0, .118, 0);
  panel(hinge, inset, .325, .205, .005, .008, .002, 0, .120, .008);
  return root;
}

function fanBody() {
  const root = group();
  slab(root, mist, .402, .018, .402, 0, .009, 0, .19);
  slab(root, white, .444, .045, .444, 0, .037, 0, .21, .018);
  cyl(root, pearl, .027, .041, .51, 0, .31, -.074);
  cyl(root, mist, .018, .018, .445, 0, .773, -.074);
  const head = group(root, 0, centerY, 0);
  cyl(head, pearl, .089, .068, .143, 0, 0, -.069).rotation.x = Math.PI / 2;
  // Deep rolled rim with an open front and sparse radial spokes.
  const rim = [[.235,-.04],[.251,-.04],[.262,-.03],[.262,.079],[.252,.09],
    [.235,.09],[.227,.082],[.227,-.032],[.235,-.04]];
  turned(head, white, rim, 40).rotation.x = Math.PI / 2;
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    for (const z of [.078, -.024]) {
      rod(head, pearl, [0, 0, z], [.232 * Math.cos(a), .232 * Math.sin(a), z], .004, .0035);
    }
  }
  cyl(head, white, .048, .055, .051, 0, 0, .071).rotation.x = Math.PI / 2;
  return root;
}

function rotor() {
  const root = group();
  for (let i = 0; i < 5; i++) {
    const pivot = group(root);
    pivot.rotation.z = i * 2 * Math.PI / 5;
    const blade = slab(pivot, mist, .094, .022, .19, .029, .115, 0, .046, .01);
    blade.rotation.set(Math.PI / 2, .28, .18, 'ZXY');
  }
  cyl(root, pearl, .055, .055, .044, 0, 0, 0).rotation.x = Math.PI / 2;
  return root;
}

export const whiteComputer = { computer: desktopComputer, laptop };

export function buildWhiteFan() {
  const root = cachedModel(fanBody);
  const blades = cachedModel(rotor);
  blades.name = 'fanBlades';
  blades.position.set(0, centerY, .028);
  root.add(blades);
  return root;
}

function track() {
  const root = group();
  slab(root, pearl, .143, .074, 1.932, 0, 2.144, 0, .068, .013);
  slab(root, mist, .1, .014, 1.867, 0, 2.106, 0, .048, .006);
  return root;
}

function drape() {
  // A continuous scalloped section, capped so it also reads in plan view.
  // Each half spans .90 m from the centre seam to its fixed outer edge.
  const root = group();
  const path = new THREE.Shape();
  for (const side of [1, -1]) {
    for (let i = 0; i <= 72; i++) {
      const t = side > 0 ? i / 72 : 1 - i / 72;
      const x = .049 * Math.sin(12 * Math.PI * t) + side * .009;
      const z = .9 * t;
      if (i === 0 && side > 0) path.moveTo(x, -z);
      else path.lineTo(x, -z);
    }
  }
  path.closePath();
  for (const [base, depth, material] of [[.026, .048, pearl], [.074, 2.036, white]]) {
    const geo = new THREE.ExtrudeGeometry(path, { depth, bevelEnabled: false });
    mesh(root, geo.rotateX(-Math.PI / 2), material, 0, base, 0);
  }
  return root;
}

export function buildWhiteCurtain() {
  const root = cachedModel(track);
  const left = cachedModel(drape), right = cachedModel(drape);
  left.name = 'curtainLeft';
  left.rotation.y = Math.PI;
  right.name = 'curtainRight';
  root.add(left, right);
  root.userData.openness = 0;
  return root;
}

function rollerCassette() {
  const root = group();
  // The rounded fascia conceals the drive, leaving the lower roll exposed.
  panel(root, pearl, .122, .09, 1.592, .025, .006, 0, 2.155, 0);
  cyl(root, mist, .041, .041, 1.596, 0, 2.115, 0).rotation.x = Math.PI / 2;
  for (const side of [-1, 1]) {
    panel(root, white, .13, .124, .024, .035, .005, 0, 2.138, side * .806);
    cyl(root, mist, .021, .021, .004, 0, 2.115, side * .818).rotation.x = Math.PI / 2;
  }
  return root;
}

const fabricDrop = 1.46;
function rollerFabric() {
  const root = group();
  // Local y=0 is the upper edge; only the fabric shortens when raised.
  panel(root, white, 1.56, fabricDrop, .008, .005, .003, 0, -fabricDrop / 2, 0).rotation.y = Math.PI / 2;
  for (const side of [-1, 1]) {
    panel(root, pearl, .01, fabricDrop, .012, .003, .002, 0, -fabricDrop / 2, side * .775);
  }
  return root;
}

function rollerHem() {
  const root = group();
  panel(root, pearl, .036, .04, 1.564, .015, .004, 0, 0, 0);
  for (const side of [-1, 1]) {
    panel(root, mist, .038, .04, .014, .014, .003, 0, 0, side * .789);
  }
  return root;
}

export function setRollerDrop(fabric, hem, open) {
  const drop = fabricDrop - 1.4 * open;
  fabric.scale.y = drop / fabricDrop;
  hem.position.y = fabric.position.y - drop - .02;
}

export function buildWhiteRollerBlind() {
  const root = cachedModel(rollerCassette);
  const fabric = cachedModel(rollerFabric), hem = cachedModel(rollerHem);
  fabric.name = 'rollerFabric';
  fabric.position.set(.039, 2.1, 0);
  hem.name = 'rollerHem';
  hem.position.x = fabric.position.x;
  root.add(fabric, hem);
  setRollerDrop(fabric, hem, 0);
  root.userData.openness = 0;
  return root;
}
