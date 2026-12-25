import { group, face, box, cyl, slab, rod, tube, white, pearl, mist, inset } from './white-parts.js';
import { cabinet, fridge } from './white-utility.js';

const sides = [-1, 1];

// Counter modules share a toe kick and an 85 cm work surface.
function lowerUnit(width, drawers) {
  const root = group();
  cabinet(root, width, .804, .6);
  for (const side of sides) {
    const x = side * width / 4;
    const count = side === 1 && drawers ? 3 : 1;
    const pitch = .722 / count;
    for (let i = 0; i < count; i++) {
      const y = .076 + pitch * (i + .5);
      face(root, white, width / 2 - .012, pitch - .012, .032, x, y, .284, .018);
      slab(root, mist, .182, .02, .027, x, y + pitch / 2 - .061, .311, .009);
    }
  }
  return root;
}

function baseCabinet() {
  const root = lowerUnit(1.2, true);
  slab(root, white, 1.2, .046, .66, 0, .827, .018, .026);
  return root;
}

function sinkCabinet() {
  const root = lowerUnit(.95, false);
  // Leave a real opening between the four countertop strips.
  for (const s of sides) {
    box(root, white, .157, .046, .66, s * .3965, .827, .018, .006, 1);
    box(root, white, .64, .046, .123, 0, .827, .018 + s * .2685, .006, 1);
  }
  slab(root, mist, .646, .011, .423, 0, .81, .018, .038, .004);
  cyl(root, inset, .042, .042, .006, 0, .817, .018);
  cyl(root, pearl, .027, .027, .006, 0, .82, .018);
  tube(root, pearl, [[0, .85, -.249], [0, 1.12, -.249], [0, 1.196, -.198],
    [0, 1.196, -.085], [0, 1.118, -.037]], .019);
  cyl(root, mist, .034, .034, .105, 0, .9, -.249);
  rod(root, mist, [.021, .918, -.249], [.087, .989, -.249], .011, .011);
  for (let i = -3; i <= 3; i++) {
    slab(root, pearl, .103, .007, .017, .39, .852, .018 + i * .054, .008, .003);
  }
  return root;
}

function integratedStove() {
  const root = group();
  cabinet(root, .9, .805, .6);
  face(root, white, .878, .142, .04, 0, .156, .29, .018);
  face(root, pearl, .878, .428, .04, 0, .454, .29, .024);
  face(root, inset, .746, .297, .016, 0, .424, .312, .032);
  face(root, mist, .679, .23, .01, 0, .424, .321, .027, .004);
  for (const s of sides) box(root, pearl, .041, .026, .068, s * .318, .62, .34);
  slab(root, white, .736, .039, .042, 0, .62, .375, .018);
  face(root, mist, .878, .113, .041, 0, .737, .29, .021);
  face(root, inset, .226, .052, .016, 0, .737, .312, .012);
  slab(root, white, .9, .045, .659, 0, .8275, .017, .024);
  for (const s of sides) {
    const x = s * .219;
    cyl(root, white, .042, .042, .041, x, .737, .329).rotation.x = Math.PI / 2;
    cyl(root, mist, .152, .152, .012, x, .856, .063, 32);
    cyl(root, inset, .095, .098, .03, x, .875, .063, 32);
    cyl(root, pearl, .061, .061, .01, x, .893, .063);
    for (let i = 0; i < 6; i++) {
      const grate = group(root, x, .89, .063);
      grate.rotation.y = i * Math.PI / 3;
      box(grate, inset, .017, .049, .108, 0, 0, .122, .006, 1);
    }
  }
  // Rear downdraft intake and overhanging hood.
  face(root, pearl, .892, .459, .098, 0, 1.062, -.261, .029);
  face(root, inset, .798, .18, .034, 0, 1.134, -.207, .021);
  face(root, white, .754, .116, .044, 0, 1.131, -.17, .023, .009, .32);
  slab(root, white, .9, .067, .268, 0, 1.285, -.18, .033);
  return root;
}

function fridgeCabinet() {
  const root = group();
  root.add(fridge());
  for (const s of sides) {
    box(root, pearl, .043, 2.23, .69, s * .422, 1.115, -.02, .009, 1);
    face(root, white, .386, .342, .042, s * .199, 2.043, .312, .017);
    face(root, mist, .112, .016, .024, s * .199, 1.902, .341, .007);
  }
  box(root, mist, .808, .037, .682, 0, 1.852, -.02);
  box(root, pearl, .819, .36, .659, 0, 2.05, -.036);
  return root;
}

function island() {
  const root = group();
  cabinet(root, 1.673, .841, .785);
  for (const x of [-.615, -.205, .205, .615]) {
    for (const y of [.263, .644]) face(root, white, .398, .366, .035, x, y, .379, .02);
  }
  for (const s of sides) {
    slab(root, pearl, .067, .852, .922, s * .866, .426, 0, .017);
  }
  slab(root, white, 1.803, .062, .929, 0, .878, 0, .047, .016);
  return root;
}

function barCounter() {
  const root = group();
  slab(root, mist, 1.606, .063, .332, 0, .0315, -.095, .083);
  slab(root, pearl, 1.55, .966, .276, 0, .545, -.095, .121);
  for (let i = -14; i <= 14; i++) {
    cyl(root, white, .018, .018, .959, .045 * i, .544, .044, 10);
  }
  for (const s of sides) rod(root, mist, [s * .607, .217, .039], [s * .607, .217, .248], .018, .018);
  rod(root, mist, [-.737, .217, .248], [.737, .217, .248], .023, .023);
  slab(root, white, 1.832, .071, .587, 0, 1.058, 0, .24, .019);
  return root;
}

export const whiteKitchen = { baseCabinet, sinkCabinet, integratedStove, fridgeCabinet, island, barCounter };
