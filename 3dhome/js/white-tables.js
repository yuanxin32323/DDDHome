import { group, slab, cyl, tube, turned, white, pearl, mist, inset } from './white-parts.js';
import { diningChair } from './white-living.js';

function diningTable(round, withChairs) {
  const root = group();
  if (round) {
    cyl(root, mist, .327, .341, .039, 0, .0195, 0, 40);
    turned(root, pearl, [[.304, .038], [.29, .06], [.154, .237], [.136, .342],
      [.14, .54], [.216, .672], [.278, .698]], 40);
    slab(root, white, 1.36, .06, 1.36, 0, .722, 0, .68, .02);
    cyl(root, mist, .236, .236, .019, 0, .761, 0, 40);
    slab(root, pearl, .762, .024, .762, 0, .78, 0, .381, .009);
  } else {
    for (const x of [-.399, .399]) for (const z of [-.399, .399]) {
      cyl(root, pearl, .041, .026, .716, x, .358, z, 16);
    }
    slab(root, mist, .843, .069, .843, 0, .68, 0, .034);
    slab(root, white, .958, .055, .958, 0, .725, 0, .065, .017);
  }
  if (withChairs) {
    const count = round ? 6 : 4, radius = round ? .858 : .662;
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count;
      diningChair(root, -Math.sin(angle) * radius, -Math.cos(angle) * radius, angle);
    }
  }
  return root;
}

function teaService(root) {
  slab(root, pearl, .739, .038, .381, 0, .765, 0, .047);
  slab(root, mist, .681, .009, .323, 0, .785, 0, .034, .003);
  for (let i = -3; i <= 3; i++) {
    slab(root, pearl, .623, .009, .031, 0, .793, i * .041, .011);
  }
  const pot = group(root, -.153, .797, 0);
  turned(pot, white, [[0, 0], [.067, 0], [.093, .036], [.099, .079], [.082, .118],
    [.06, .132], [.064, .14], [.015, .148], [.022, .166], [0, .171]]);
  tube(pot, white, [[-.079, .041, 0], [-.143, .048, 0], [-.153, .105, 0], [-.075, .113, 0]], .014);
  tube(pot, white, [[.061, .036, 0], [.122, .068, 0], [.166, .124, 0]], .023);
  for (const x of [.104, .231]) for (const z of [-.068, .068]) {
    const cup = group(root, x, .797, z);
    turned(cup, white, [[0, 0], [.029, 0], [.046, .036], [.049, .061], [.043, .061], [.031, .012], [0, .012]], 16);
    cyl(cup, inset, .039, .036, .008, 0, .042, 0, 16);
  }
}

function teaTable(withChairs) {
  const root = group();
  for (const x of [-.635, .635]) {
    slab(root, mist, .223, .049, .637, x, .0245, 0, .045);
    slab(root, pearl, .113, .648, .561, x, .367, 0, .045);
  }
  slab(root, pearl, 1.29, .081, .082, 0, .194, 0, .021);
  slab(root, white, 1.658, .066, .754, 0, .714, 0, .069, .019);
  teaService(root);
  if (withChairs) {
    const host = diningChair(root, 0, -.638, 0);
    for (const x of [-.213, .213]) {
      cyl(host, pearl, .018, .018, .166, x, .55, .051, 12);
      slab(host, white, .057, .038, .337, x, .633, -.02, .027);
    }
    for (const x of [-.37, .37]) diningChair(root, x, .562, Math.PI);
  }
  return root;
}

export const whiteTables = {
  roundTable: () => diningTable(true, false), roundDiningSet: () => diningTable(true, true),
  squareTable: () => diningTable(false, false), squareDiningSet: () => diningTable(false, true),
  teaTable: () => teaTable(false), teaSet: () => teaTable(true),
};
