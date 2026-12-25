import * as THREE from 'three';
import { group, mesh, face, slab, cyl, rod, tube, turned, white, pearl, mist, inset } from './white-parts.js';
import { swivelBase } from './white-utility.js';

const sides = [-1, 1];

function upholstered(seats, chaise = false) {
  const root = group();
  const pitch = seats === 1 ? .64 : .746;
  const w = seats * pitch + .32, z = chaise ? -.39 : 0;
  const frame = group(root, 0, 0, z);
  for (const s of sides) {
    const x = s * (w / 2 - .12);
    for (const end of sides) cyl(frame, mist, .042, .03, .12, x, .06, .336 * end, 12);
    slab(frame, pearl, .16, .42, .846, s * (w / 2 - .08), .398, .01, .079, .056);
  }
  slab(frame, pearl, w, .19, .92, 0, .195, 0, .104, .051);
  face(frame, pearl, w, .55, .156, 0, .457, -.382, .122, .052);
  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * pitch;
    const extension = chaise && i === 0 ? .78 : 0;
    if (extension) {
      slab(frame, pearl, pitch, .19, .87, x, .195, .805, .11, .051);
      for (const s of sides) cyl(frame, mist, .042, .03, .12, x + s * .27, .06, 1.13, 12);
    }
    slab(frame, white, pitch - .008, .176, .75 + extension, x, .371, .085 + extension / 2, .108, .071);
    face(frame, white, pitch - .009, .478, .2, x, .633, -.236, .116, .082, .18);
  }
  if (!chaise) {
    const cushion = face(frame, pearl, .39, .258, .151, seats === 1 ? 0 : -.49, .559, -.052, .1, .068, .24);
    if (seats > 1) cushion.rotation.y = .32;
  }
  return root;
}

// Shape a soft bag around a low seat: gather the upper rings towards the
// rear, raise the back lip, and hollow the centre without a separate pad.
function beanBag() {
  const root = group();
  cyl(root, mist, .34, .3, .045, 0, .0225, 0, 40).scale.z = 1.12;
  const shell = new THREE.SphereGeometry(1, 48, 32);
  const p = shell.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const pleat = 1 + .018 * Math.cos(9 * Math.atan2(z, x)) * (1 - y * y);
    const lift = Math.max(0, -z) ** 2 * (1 + y);
    const height = y < 0 ? .31 + .29 * y : .31 + .21 * y - .18 * y ** 6;
    p.setXYZ(i, .49 * x * pleat, height + .31 * lift, .54 * z * pleat + .11 * Math.max(y, 0));
  }
  shell.computeVertexNormals();
  mesh(root, shell, white);
  return root;
}

function campChair() {
  const root = group();
  for (const s of sides) {
    const x = s * .309;
    for (const end of sides) {
      cyl(root, inset, .023, .028, .04, x, .02, end * .29, 12);
      rod(root, mist, [x, .024, end * .29], [x, .44, -end * .25], .015, .015);
    }
    rod(root, pearl, [x, .41, -.224], [x, .923, -.398], .018, .018);
    rod(root, mist, [x, .406, .23], [x, .615, .168], .013, .013);
    slab(root, white, .068, .042, .501, x, .623, -.061, .03);
    cyl(root, inset, .028, .028, .05, x, .245, 0, 12).rotation.z = Math.PI / 2;
    rod(root, mist, [x, .033, .29], [-x, .429, .248], .011, .011);
  }
  slab(root, white, .624, .052, .512, 0, .422, 0, .059, .021).rotation.x = -.068;
  face(root, white, .627, .454, .053, 0, .706, -.314, .066, .02, .33);
  face(root, pearl, .332, .147, .079, 0, .834, -.295, .057, .032, .33);
  return root;
}

function massageChair() {
  const root = group();
  slab(root, mist, .69, .135, .98, 0, .0675, -.066, .152, .036);
  slab(root, pearl, .793, .374, .921, 0, .287, -.076, .165, .089);
  slab(root, white, .55, .138, .596, 0, .492, -.004, .125, .059);
  face(root, pearl, .781, 1.083, .255, 0, .815, -.471, .221, .093, .46);
  for (const s of sides) {
    const x = s * .338;
    slab(root, pearl, .195, .491, .93, x, .542, -.087, .094, .078).rotation.x = .15;
    slab(root, mist, .117, .044, .5, x, .77, .026, .055, .02).rotation.x = .15;
    face(root, white, .205, .48, .314, x * .88, .992, -.389, .098, .08, .46);
  }
  for (const [y, z, h] of [[.713, -.241, .33], [1.013, -.392, .323], [1.236, -.483, .172]]) {
    face(root, white, .432, h, .158, 0, y, z, .082, .07, .46);
  }
  const legs = group(root, 0, .323, .521);
  legs.rotation.x = -.43;
  face(legs, pearl, .613, .526, .276, 0, 0, 0, .095, .058);
  for (const x of [-.262, 0, .262]) face(legs, white, .089, .448, .21, x, 0, .127, .044, .037);
  return root;
}

function barStool() {
  const root = group();
  turned(root, mist, [[0, 0], [.208, 0], [.213, .013], [.204, .028], [.082, .046], [.057, .075], [0, .075]]);
  cyl(root, pearl, .029, .049, .64, 0, .387, 0);
  const foot = group(root, 0, .273, 0);
  turned(foot, mist, [[.165, 0], [.189, 0], [.189, .023], [.165, .023], [.165, 0]]);
  for (const s of sides) rod(foot, mist, [0, .012, 0], [s * .18, .012, 0], .01, .01);
  cyl(root, pearl, .19, .082, .063, 0, .721, 0, 32);
  slab(root, white, .421, .09, .407, 0, .775, 0, .199, .038);
  face(root, pearl, .392, .228, .066, 0, .847, -.18, .107, .025, .18);
  return root;
}

function taskChair(gaming) {
  const root = group();
  swivelBase(root);
  slab(root, mist, .49, .069, .489, 0, .389, .016, .112, .026);
  slab(root, white, .518, .097, .513, 0, .464, .026, .117, .042);
  for (const s of sides) {
    const x = s * .306;
    tube(root, pearl, [[s * .17, .385, -.052], [x, .392, -.054], [x, .658, -.052]], .022);
    slab(root, mist, .084, .041, .283, x, .675, -.005, .04, .016);
  }
  const back = group(root, 0, .444, -.209);
  back.rotation.x = -.143;
  if (gaming) {
    face(back, pearl, .452, .843, .127, 0, .385, 0, .138, .049);
    face(back, white, .325, .761, .08, 0, .386, .063, .11, .032);
    for (const s of sides) {
      // Bucket bolsters, shoulder wings and the two harness slots.
      slab(root, pearl, .089, .112, .436, s * .223, .507, .019, .044, .035).rotation.x = .15;
      face(back, pearl, .125, .39, .173, s * .203, .25, .052, .06, .044).rotation.z = s * .14;
      face(back, white, .149, .283, .134, s * .208, .537, .044, .073, .053).rotation.z = s * .345;
      face(back, inset, .103, .053, .016, s * .09, .606, .104, .025).rotation.z = s * .17;
    }
    face(back, white, .304, .143, .099, 0, .724, .102, .069, .043);
    face(back, mist, .319, .139, .129, 0, .174, .124, .056, .05);
  } else {
    tube(back, mist, [[0, -.06, .085], [0, -.045, -.062], [0, .108, -.086], [0, .656, -.055]], .026);
    face(back, pearl, .446, .352, .075, 0, .438, -.026, .11, .03);
    face(back, mist, .386, .294, .037, 0, .437, .009, .096, .017);
    for (let i = -4; i <= 4; i++) {
      face(back, pearl, .358 - .004 * i * i, .014, .009, 0, .436 + i * .029, .028, .006);
    }
    face(back, white, .406, .158, .124, 0, .165, .016, .075, .05, -.21);
    face(back, white, .316, .152, .116, 0, .694, -.009, .069, .045, -.24);
  }
  return root;
}

export const whiteSeating = {
  singleSofa: () => upholstered(1), doubleSofa: () => upholstered(2),
  cornerSofa: () => upholstered(3, true), beanBag, campChair, massageChair,
  barStool, gamingChair: () => taskChair(true), ergonomicChair: () => taskChair(false),
};
