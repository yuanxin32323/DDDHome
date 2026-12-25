import { group, face, turned, box, cyl, rod, tube, slab, white, pearl, mist, inset } from './white-parts.js';

// Recess the plinth and the backing behind the doors to keep joints legible
// even in the unshadowed catalog thumbnails.
export function cabinet(root, w, h, d) {
  slab(root, mist, w - .104, .075, d - .09, 0, .0375, -.015, .046);
  slab(root, pearl, w, h - .07, d - .03, 0, (h + .07) / 2, -.015, .035);
  box(root, inset, w - .048, h - .1, .006, 0, (h + .07) / 2, d / 2 - .032);
}

function toilet() {
  const root = group();
  slab(root, pearl, .364, .68, .19, 0, .34, -.23, .065, .02);
  slab(root, white, .37, .035, .196, 0, .6975, -.23, .069);
  cyl(root, mist, .03, .032, .005, 0, .7175, -.23).scale.z = .65;

  // One elliptical pedestal flares into a bowl; the seat is an open ring.
  const bowl = group(root, 0, 0, .08);
  bowl.scale.z = 1.26;
  turned(bowl, white, [[0, 0], [.133, 0], [.142, .01], [.14, .13], [.15, .2],
    [.18, .27], [.195, .34], [.195, .39], [.19, .4], [.132, .4]]);
  turned(bowl, mist, [[.132, .4], [.117, .38], [.092, .291], [.057, .262], [0, .26]]);
  turned(bowl, pearl, [[.129, .4], [.177, .4], [.184, .407], [.184, .426],
    [.175, .435], [.125, .435], [.119, .427], [.119, .41], [.129, .4]]);
  return root;
}

function basin(root, x, y, height) {
  const bowl = group(root, x, y, .041);
  bowl.scale.set(1, height, .72);
  turned(bowl, white, [[0, 0], [.165, 0], [.193, .1], [.222, .52], [.233, .9],
    [.23, 1], [.216, 1]]);
  turned(bowl, pearl, [[.216, 1], [.201, .61], [.178, .36], [.132, .23], [0, .19]]);
  cyl(root, inset, .022, .022, .004, x, y + height * .2, .041);
  tube(root, mist, [[x, y, -.166], [x, y + .176, -.166], [x, y + .22, -.138],
    [x, y + .22, -.078], [x, y + .175, -.054]], .014);
}

function sink() {
  const root = group();
  cabinet(root, .66, .656, .46);
  for (const y of [.217, .509]) face(root, white, .648, .274, .032, 0, y, .214, .023);
  slab(root, white, .7, .036, .5, 0, .674, 0, .05);
  basin(root, 0, .692, .118);
  for (const x of [-.118, .118]) cyl(root, pearl, .012, .012, .28, x, .832, -.22, 12);
  face(root, white, .49, .61, .036, 0, 1.195, -.22, .234);
  face(root, mist, .448, .568, .01, 0, 1.195, -.2, .214, .003);
  return root;
}

function counter() {
  const root = group();
  cabinet(root, 1.52, .802, .61);
  for (const x of [-.56, -.18]) face(root, white, .367, .712, .032, x, .436, .289, .018);
  for (const y of [.194, .436, .678]) face(root, white, .736, .228, .032, .38, y, .289, .018);
  slab(root, white, 1.58, .048, .64, 0, .826, 0, .052);
  basin(root, -.41, .85, .047);
  slab(root, mist, .572, .018, .408, .394, .859, 0, .044, .005);
  for (const [x, r] of [[.271, .106], [.53, .088]]) {
    cyl(root, inset, r, r, .004, x, .87, -.02, 32);
    cyl(root, mist, r - .01, r - .01, .004, x, .871, -.02, 32);
  }
  return root;
}

function display(root, x, y, z, w, h) {
  const screen = group(root, x, y, z);
  screen.rotation.x = -.065;
  face(screen, white, w, h, .045, 0, 0, 0, .036);
  face(screen, mist, w - .042, h - .042, .01, 0, 0, .025, .02, .003);
}

function desk() {
  const root = group();
  const drawers = group(root, -.497, 0, 0);
  cabinet(drawers, .382, .708, .588);
  for (const y of [.18, .389, .598]) face(drawers, white, .37, .194, .032, 0, y, .278, .018);
  slab(root, pearl, .157, .028, .596, .61, .014, 0, .069);
  slab(root, pearl, .084, .688, .314, .61, .368, -.024, .04);
  slab(root, white, 1.5, .046, .72, 0, .731, 0, .081, .012);
  slab(root, mist, .239, .017, .15, .115, .7625, -.188, .053, .005);
  box(root, pearl, .095, .173, .032, .115, .852, -.207, .01, 1);
  display(root, .115, 1.072, -.2, .638, .382);
  slab(root, mist, .362, .016, .13, .105, .762, .116, .019, .005);
  slab(root, pearl, .065, .03, .105, .38, .769, .111, .032, .014);
  return root;
}

export function swivelBase(root) {
  for (let i = 0; i < 5; i++) {
    const spoke = group(root);
    spoke.rotation.y = i * Math.PI * 2 / 5;
    rod(spoke, pearl, [0, .127, 0], [0, .067, .259], .029, .019);
    cyl(spoke, mist, .033, .033, .046, 0, .033, .259, 12).rotation.z = Math.PI / 2;
  }
  cyl(root, mist, .032, .043, .273, 0, .2285, 0, 16);
}

function officeChair() {
  const root = group();
  swivelBase(root);
  slab(root, pearl, .47, .05, .456, 0, .377, .019, .109, .02);
  slab(root, white, .492, .085, .477, 0, .437, .019, .118, .032);
  tube(root, pearl, [[0, .373, -.102], [0, .362, -.202], [0, .407, -.254],
    [0, .589, -.259]], .025);
  const back = group(root, 0, .746, -.249);
  back.rotation.x = -.12;
  face(back, pearl, .437, .497, .05, 0, 0, 0, .131, .019);
  face(back, white, .423, .48, .065, 0, 0, .044, .124, .029);
  for (const side of [-1, 1]) {
    const x = side * .27;
    tube(root, pearl, [[side * .168, .378, -.095], [x, .398, -.086], [x, .617, -.047]], .018);
    slab(root, mist, .069, .042, .269, x, .625, .015, .034, .016);
  }
  return root;
}

function rack() {
  const root = group();
  // The front uprights lean back; each successive shelf is a little shallower.
  for (const z of [-.45, .45]) {
    cyl(root, pearl, .018, .018, 1.46, -.207, .73, z, 12);
    rod(root, pearl, [.211, .03, z], [.068, 1.46, z], .018, .018);
    cyl(root, pearl, .018, .018, .035, .211, .0175, z, 12);
  }
  for (let i = 0; i < 5; i++) {
    slab(root, white, .5 - .034 * i, .038, 1, -.017 * i, .105 + i * .34, 0, .059);
  }
  for (const [y, z] of [[.124, -.204], [.804, .204]]) {
    slab(root, pearl, .275, .192, .388, -.022, y + .096, z, .033);
    slab(root, mist, .289, .022, .404, -.022, y + .203, z, .037);
  }
  return root;
}

function storageBox() {
  const root = group();
  slab(root, pearl, .504, .379, .354, 0, .1895, 0, .041, .015);
  slab(root, mist, .496, .014, .346, 0, .385, 0, .037, .004);
  slab(root, white, .52, .048, .37, 0, .416, 0, .047, .012);
  return root;
}

export function fridge() {
  const root = group();
  cabinet(root, .75, 1.81, .694);
  for (const side of [-1, 1]) {
    face(root, white, .36, 1.09, .057, side * .187, 1.255, .345, .033, .012);
    face(root, mist, .017, .323, .01, side * .04, .946, .375, .008, .003);
  }
  for (const y of [.233, .544]) face(root, white, .734, .296, .057, 0, y, .345, .033, .012);
  return root;
}

function treadmill() {
  const root = group();
  for (const z of [-.684, .684]) slab(root, mist, .63, .047, .118, 0, .0235, z, .046);
  slab(root, pearl, .76, .1, 1.65, 0, .091, 0, .102, .025);
  slab(root, mist, .532, .015, 1.402, 0, .148, -.074, .052, .005);
  slab(root, white, .736, .093, .248, 0, .174, .69, .087, .029);
  for (const x of [-.322, .322]) {
    slab(root, white, .086, .044, 1.394, x, .16, -.079, .042, .015);
    rod(root, pearl, [x, .16, .446], [x, 1.13, .588], .034, .023);
    tube(root, white, [[x, 1.117, .567], [x, 1.092, .435], [x, 1.017, .191]], .026);
  }
  const consolePanel = group(root, 0, 1.144, .569);
  consolePanel.rotation.x = -.36;
  slab(consolePanel, white, .754, .068, .277, 0, 0, 0, .074, .022);
  slab(consolePanel, mist, .32, .012, .154, 0, .038, 0, .026, .004);
  return root;
}

function tv() {
  const root = group();
  slab(root, mist, 1.652, .069, .315, 0, .0345, 0, .088);
  for (const y of [.086, .365]) slab(root, white, 1.9, .042, .426, 0, y, 0, .063);
  box(root, mist, 1.79, .24, .028, 0, .225, -.185);
  for (const x of [-.627, .627]) slab(root, pearl, .632, .242, .415, x, .225, 0, .059);
  slab(root, mist, .505, .065, .115, 0, .1395, .062, .051, .017);
  slab(root, pearl, .484, .025, .214, 0, .3985, -.068, .1);
  box(root, pearl, .151, .169, .05, 0, .49, -.092, .015, 1);
  display(root, 0, .963, -.091, 1.59, .91);
  return root;
}

export const whiteUtility = {
  toilet, sink, desk, officeChair, counter, rack, box: storageBox, fridge, treadmill, tv,
};
