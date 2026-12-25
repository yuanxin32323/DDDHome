import { group, face, slab, cyl, turned, white, pearl, mist, inset } from './white-parts.js';

function machine(root, dry, y) {
  const body = group(root, 0, y, 0);
  slab(body, mist, .558, .035, .542, 0, .0175, -.017, .037);
  slab(body, pearl, .6, .809, .566, 0, .4265, -.027, .025, .014);
  slab(body, white, .6, .027, .601, 0, .8365, -.01, .021);
  face(body, white, .591, .642, .031, 0, .365, .267, .021);
  face(body, pearl, .592, .123, .039, 0, .756, .269, .014);
  face(body, white, .179, .094, .018, -.193, .756, .289, .01);
  face(body, mist, .122, .013, .006, -.193, .786, .3, .006);
  cyl(body, white, .043, .043, .031, -.018, .756, .302).rotation.x = Math.PI / 2;
  face(body, inset, .196, .072, .013, .164, .756, .29, .012);
  for (const x of [.116, .154, .192, .23]) cyl(body, pearl, .007, .007, .008, x, .74, .297, 10).rotation.x = Math.PI / 2;

  const door = group(body, 0, dry ? .424 : .387, .282);
  door.rotation.x = Math.PI / 2;
  const r = dry ? .226 : .212;
  turned(door, dry ? white : pearl, [[r, 0], [r, .016], [r - .019, .038],
    [r - .048, .038], [r - .062, .019], [r - .062, 0]], 48);
  cyl(door, inset, r - .056, r - .056, .017, 0, .012, 0, 48);
  cyl(door, mist, r - .076, r - .076, .006, 0, .021, 0, 48);
  if (dry) {
    // Condenser grille and lint filter instead of the washer's pump hatch.
    face(body, pearl, .546, .116, .017, 0, .119, .284, .013);
    for (let i = 0; i < 5; i++) face(body, inset, .293, .009, .006, -.103, .084 + i * .017, .293, .004);
    face(body, mist, .121, .019, .008, .162, .135, .294, .009);
  } else {
    cyl(body, pearl, .049, .049, .018, .19, .118, .284).rotation.x = Math.PI / 2;
    cyl(door, pearl, .097, .097, .008, 0, .023, .024, 36);
  }
}

function laundry(dry, stacked = false) {
  const root = group();
  machine(root, dry, 0);
  if (stacked) {
    slab(root, mist, .604, .045, .604, 0, .8725, -.009, .019);
    face(root, white, .421, .032, .023, 0, .8725, .298, .011);
    machine(root, true, .895);
  }
  return root;
}

export const whiteLaundry = {
  washer: () => laundry(false), dryer: () => laundry(true), washerDryer: () => laundry(false, true),
};
