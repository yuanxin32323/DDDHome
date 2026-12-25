import { group, face, box, cyl, slab, white, pearl, mist, inset } from './white-parts.js';

const sides = [-1, 1];

function sofa() {
  const root = group();
  slab(root, mist, 1.94, .085, .71, 0, .0425, 0, .14);
  slab(root, pearl, 2.18, .185, .9, 0, .17, 0, .14, .045);
  face(root, pearl, 2.14, .51, .14, 0, .43, -.38, .12, .05);
  for (const side of sides) {
    slab(root, pearl, .19, .415, .82, side * .995, .39, .004, .09, .05).rotation.x = .09;
  }
  // One long seat, with three separate softly canted back pads above it.
  slab(root, white, 1.79, .185, .746, 0, .352, .077, .118, .075);
  for (const i of [-1, 0, 1]) {
    face(root, white, .582, .46, .194, i * .594, .61, -.221, .11, .072, .16);
  }
  return root;
}

function coffeeTable() {
  const root = group();
  // The low table tucks just under the lip of the high one.
  for (const [x, z, diameter, top, finish] of [
    [-.185, -.035, .68, .395, white], [.275, .075, .5, .316, pearl],
  ]) {
    cyl(root, mist, diameter * .26, diameter * .26, .025, x, .0125, z, 32);
    cyl(root, pearl, diameter * .18, diameter * .25, top - .065, x, top / 2 - .0075, z, 32);
    slab(root, finish, diameter, .046, diameter, x, top - .023, z, diameter * .49, .015);
  }
  return root;
}

function loungeChair() {
  const root = group();
  cyl(root, mist, .255, .269, .04, 0, .02, 0, 32);
  cyl(root, pearl, .183, .09, .233, 0, .155, 0);
  slab(root, pearl, .738, .105, .67, 0, .279, .063, .18, .043).rotation.x = -.1;
  slab(root, white, .628, .15, .62, 0, .384, .094, .156, .068).rotation.x = -.1;
  face(root, pearl, .719, .731, .155, 0, .633, -.238, .21, .06, .33);
  face(root, white, .515, .192, .103, 0, .855, -.222, .09, .04, .33);
  for (const side of sides) {
    const arm = slab(root, pearl, .09, .268, .549, side * .36, .444, .009, .044, .027);
    arm.rotation.set(.18, 0, -side * .12);
  }
  return root;
}

export function diningChair(root, x, z, rotation) {
  const chair = group(root, x, 0, z);
  chair.rotation.y = rotation;
  for (const a of sides) for (const b of sides) {
    cyl(chair, mist, .025, .017, .418, a * .145, .209, b * .14, 10);
  }
  slab(chair, pearl, .45, .076, .435, 0, .443, 0, .13, .03);
  for (const side of sides) cyl(chair, mist, .016, .016, .234, .147 * side, .565, -.18, 10);
  face(chair, white, .453, .228, .068, 0, .724, -.193, .109, .026, .105);
  return chair;
}

function diningSet() {
  const root = group();
  slab(root, mist, .92, .036, .47, 0, .018, 0, .22);
  slab(root, pearl, .71, .67, .29, 0, .37, 0, .14, .016);
  slab(root, white, 1.5, .055, .92, 0, .73, 0, .365, .016);
  for (const x of sides) for (const z of sides) {
    diningChair(root, x * .38, z * .665, z > 0 ? Math.PI : 0);
  }
  return root;
}

function bed(single = false) {
  const root = group();
  const trim = single ? .8 : 0;
  slab(root, mist, 1.63 - trim, .12, 1.9, 0, .06, 0, .15);
  slab(root, pearl, 1.9 - trim, .173, 2.15, 0, .2, 0, .126, .043);
  face(root, pearl, 1.9 - trim, .812, .15, 0, .595, -1, .187, .052);
  slab(root, mist, 1.775 - trim, .186, 1.965, 0, .376, .052, .108, .06);
  for (const side of single ? [0] : sides) {
    const pillow = slab(root, white, .741, .158, .417, side * .408, .534, -.687, .145, .073);
    pillow.rotation.x = .115;
  }
  slab(root, white, 1.813 - trim, .135, 1.514, 0, .528, .297, .124, .061);
  slab(root, pearl, 1.822 - trim, .075, .285, 0, .608, -.302, .086, .032);
  return root;
}

function bunkBed() {
  const root = group();
  for (const s of sides) for (const end of sides) {
    slab(root, pearl, .075, 1.793, .075, s * .508, .8965, end * 1.002, .025);
  }
  for (const y of [.209, 1.282]) {
    slab(root, mist, 1.069, .119, 2.052, 0, y, 0, .047, .016);
    slab(root, white, .974, .159, 1.944, 0, y + .135, 0, .078, .042);
    slab(root, pearl, .981, .077, 1.403, 0, y + .234, .271, .104, .033);
    slab(root, white, .699, .119, .372, 0, y + .27, -.699, .116, .053);
    face(root, pearl, .999, .343, .061, 0, y + .219, -1, .03);
  }
  // The upper guard stops at the two rails of the ladder.
  for (const y of [1.567, 1.737]) {
    slab(root, white, 1.022, .073, .049, 0, y, 1.002, .017);
    slab(root, white, .049, .073, 2, -.508, y, 0, .017);
    slab(root, white, .049, .073, 1.53, .508, y, -.235, .017);
  }
  for (const z of [.523, .971]) slab(root, pearl, .058, 1.781, .052, .564, .8905, z, .021);
  for (let i = 1; i <= 5; i++) slab(root, mist, .089, .042, .454, .571, i * .26, .747, .018);
  return root;
}

function roundBed() {
  const root = group();
  cyl(root, mist, .99, .96, .104, 0, .052, 0, 48);
  for (const [r, y, h, material] of [[1.12, .194, .2, pearl], [1.045, .37, .182, mist], [1.063, .513, .14, white]]) {
    slab(root, material, r * 2, h, r * 2, 0, y, 0, r, .059);
  }
  for (let i = -2; i <= 2; i++) {
    const segment = group(root);
    segment.rotation.y = i * .351;
    face(segment, pearl, .389, .695, .123, 0, .588, -1.043, .073, .043);
  }
  for (const side of sides) {
    const pad = slab(root, pearl, .665, .169, .414, side * .351, .651, -.579, .146, .077);
    pad.rotation.set(.149, -side * .247, 0);
  }
  return root;
}

function nightstand() {
  const root = group();
  cyl(root, mist, .173, .173, .052, 0, .026, 0, 32);
  cyl(root, inset, .201, .201, .328, 0, .263, 0, 32);
  for (const y of [.148, .36]) slab(root, white, .46, .2, .434, 0, y, 0, .168, .024);
  slab(root, pearl, .468, .034, .442, 0, .475, 0, .174);
  // Off-centre mushroom lamp leaves space beside it on the tabletop.
  cyl(root, mist, .07, .076, .018, -.057, .501, -.034);
  cyl(root, pearl, .024, .039, .165, -.057, .59, -.034);
  cyl(root, white, .091, .123, .086, -.057, .712, -.034, 32);
  cyl(root, white, .052, .091, .03, -.057, .77, -.034, 32);
  return root;
}

function wardrobe() {
  const root = group();
  // Both storage units open towards +X in the floor plan.
  const cabinet = group(root);
  cabinet.rotation.y = Math.PI / 2;
  slab(cabinet, mist, 1.46, .082, .506, 0, .041, -.025, .047);
  slab(cabinet, pearl, 1.56, 1.88, .57, 0, 1.015, -.025, .045, .015);
  box(cabinet, inset, 1.491, 1.818, .018, 0, 1.015, .268);
  for (const side of sides) {
    for (const offset of [-1, 1]) {
      face(cabinet, white, .363, 1.825, .032, side * .374 + offset * .187, 1.015, .292, .034, .006);
      box(cabinet, mist, .021, .347, .026, side * .374 + offset * .036, .925, .318, .009, 1);
    }
  }
  return root;
}

function sideboard() {
  const root = group();
  const cabinet = group(root);
  cabinet.rotation.y = Math.PI / 2;
  for (const x of sides) for (const z of sides) {
    cyl(cabinet, mist, .032, .023, .152, x * .67, .076, z * .097, 12);
  }
  slab(cabinet, pearl, 1.54, .048, .29, 0, .17, 0, .044);
  box(cabinet, mist, 1.486, .61, .018, 0, .495, -.13);
  for (const side of sides) {
    box(cabinet, pearl, .036, .608, .27, .735 * side, .495, -.004, .012, 1);
  }
  // A pair of sliding fronts beside a genuinely open, divided serving niche.
  box(cabinet, inset, .948, .598, .235, -.235, .494, -.013);
  for (const x of [-.476, .006]) face(cabinet, white, .469, .584, .032, x, .493, .12, .041, .008);
  box(cabinet, pearl, .035, .608, .262, .266, .495, -.008, .01, 1);
  box(cabinet, pearl, .438, .03, .251, .5, .482, -.006, .008, 1);
  slab(cabinet, white, 1.56, .048, .3, 0, .815, 0, .05, .012);
  return root;
}

function bench() {
  const root = group();
  for (const side of sides) {
    slab(root, pearl, .105, .343, .343, side * .413, .1715, 0, .05).rotation.y = side * .135;
  }
  slab(root, mist, 1.2, .055, .42, 0, .365, 0, .19, .017);
  slab(root, white, .887, .098, .404, -.141, .438, 0, .143, .045);
  return root;
}

function rug() {
  const root = group();
  slab(root, mist, 1.78, .014, 1.3, 0, .007, 0, .38, .004);
  slab(root, white, 1.724, .008, 1.244, 0, .016, 0, .352, .003);
  slab(root, pearl, 1.614, .008, 1.134, 0, .019, 0, .297, .003);
  return root;
}

export const whiteLiving = {
  sofa, coffeeTable, loungeChair, diningSet, bed, singleBed: () => bed(true),
  bunkBed, roundBed, nightstand, wardrobe, sideboard, bench, rug,
};
