import * as THREE from 'three';
import { group, mesh, face, box, cyl, slab, rod, tube, white, pearl, mist, inset } from './white-parts.js';

// A thin porcelain-tinted pane keeps the fittings visible from either side.
const glass = pearl.clone();
glass.setValues({ transparent: true, opacity: .23, depthWrite: false });

function shower() {
  const root = group();
  for (const y of [.984, 1.855]) {
    cyl(root, pearl, .054, .054, .026, 0, y, -.235).rotation.x = Math.PI / 2;
    rod(root, mist, [0, y, -.24], [0, y, -.164], .02, .02);
  }
  cyl(root, white, .055, .055, .329, 0, .984, -.168).rotation.z = Math.PI / 2;
  for (const x of [-.134, .134]) cyl(root, mist, .057, .057, .014, x, .984, -.168).rotation.z = Math.PI / 2;
  rod(root, pearl, [0, .981, -.169], [0, 2.102, -.169], .019, .019);
  tube(root, pearl, [[0, 2.076, -.169], [0, 2.172, -.145], [0, 2.184, -.033],
    [0, 2.181, .108], [0, 2.128, .134]], .019);
  cyl(root, white, .13, .149, .041, 0, 2.109, .134, 36);
  cyl(root, mist, .127, .127, .008, 0, 2.087, .134, 36);
  rod(root, mist, [0, 1.453, -.169], [.115, 1.453, -.12], .026, .021);
  rod(root, white, [.108, 1.371, -.137], [.146, 1.618, -.08], .018, .025);
  cyl(root, white, .062, .062, .041, .146, 1.64, -.083).rotation.x = 1.86;
  cyl(root, mist, .053, .053, .01, .146, 1.634, -.061).rotation.x = 1.86;
  tube(root, mist, [[.108, 1.373, -.137], [.158, .817, -.08], [.097, .633, -.073],
    [-.064, .712, -.087], [-.073, .976, -.164]], .011);
  return root;
}

function pullHandle(root, x) {
  for (const y of [.894, 1.23]) rod(root, mist, [x, y, 0], [x, y, .074], .013, .013);
  rod(root, white, [x, .859, .074], [x, 1.265, .074], .019, .019);
}

function screenPanel(root, width) {
  box(root, glass, width - .023, 1.914, .012, 0, 1, 0);
  for (const y of [.024, 1.976]) box(root, pearl, width, .048, .052, 0, y, 0, .007, 1);
  box(root, mist, .033, 1.911, .042, -width / 2, 1, 0, .006, 1);
  for (const y of [.803, .849]) box(root, white, width - .034, .019, .014, 0, y, 0);
}

function showerScreen() {
  const root = group();
  const sliding = group(root, -.39, 0, -.01);
  screenPanel(sliding, .82);
  screenPanel(group(root, .396, 0, -.042), .808);
  for (const x of [.02, .8]) box(root, mist, .03, 1.91, .041, x, 1, x > .5 ? -.042 : -.01, .005, 1);
  pullHandle(sliding, .31);
  return root;
}

function octagonalShower() {
  const root = group();
  // Keep a full-width door between the two 45° returns. The tray and the
  // eight frame segments follow exactly the same chamfered footprint.
  const corners = [[-.33, .57], [.33, .57], [.57, .33], [.57, -.33],
    [.33, -.57], [-.33, -.57], [-.57, -.33], [-.57, .33]];
  const shape = new THREE.Shape(corners.map(([x, z]) => new THREE.Vector2(x, -z)));
  const tray = new THREE.ExtrudeGeometry(shape, { depth: .052, bevelEnabled: false });
  mesh(root, tray.rotateX(-Math.PI / 2), white);
  cyl(root, mist, .061, .061, .008, .291, .054, -.324);
  for (const [i, [x, z]] of corners.entries()) {
    const [endX, endZ] = corners[(i + 1) % corners.length];
    const panel = group(root, (x + endX) / 2, 0, (z + endZ) / 2);
    panel.rotation.y = -Math.atan2(endZ - z, endX - x);
    screenPanel(panel, Math.hypot(endX - x, endZ - z));
    if (i === 0) pullHandle(panel, .242);
  }
  return root;
}

function fish(root, x, y, z, scale) {
  const body = group(root, x, y, z);
  body.scale.setScalar(Math.abs(scale));
  if (scale < 0) body.rotation.y = Math.PI;
  mesh(body, new THREE.SphereGeometry(.056, 16, 10), white).scale.set(1.91, 1, .55);
  cyl(body, pearl, .009, .058, .082, -.124, 0, 0, 10).rotation.z = -Math.PI / 2;
  for (const side of [-1, 1]) {
    mesh(body, new THREE.SphereGeometry(.008, 8, 6), inset, .065, .012, side * .024);
  }
}

function aquarium() {
  const root = group();
  slab(root, mist, 1.054, .076, .386, 0, .038, 0, .026);
  slab(root, pearl, 1.17, .631, .423, 0, .385, -.019, .024);
  for (const x of [-.291, .291]) face(root, white, .571, .615, .033, x, .386, .205, .026);
  for (const y of [.727, 1.379]) slab(root, pearl, 1.196, .061, .462, 0, y, 0, .034);
  // A single clear shell instead of four overlapping sheets at the seams.
  box(root, glass, 1.173, .6, .445, 0, 1.052, 0);
  box(root, mist, 1.158, .595, .012, 0, 1.052, -.213);
  slab(root, white, 1.165, .051, .437, 0, .774, 0, .029);
  for (const s of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      const x = s * .398;
      tube(root, pearl, [[x, .79, -.091], [x + .067 * i, .985, -.102],
        [x + .107 * i, 1.195 - .112 * Math.abs(i), -.133]], .017);
      const stone = mesh(root, new THREE.SphereGeometry(.066, 12, 8), mist, x + i * .088, .807, .031 * i);
      stone.scale.set(1.3, 1.3 - Math.abs(i) * .6, 1.36);
    }
  }
  fish(root, -.168, 1.182, .014, 1.13);
  fish(root, .157, 1.027, .081, -.91);
  fish(root, .275, 1.218, -.038, -.68);
  return root;
}

export const whiteBathroom = { shower, showerScreen, octagonalShower, aquarium };
