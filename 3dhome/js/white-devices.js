import * as THREE from 'three';
import { group, face, turned, mesh, box, cyl, rod, slab, white, pearl, mist, inset } from './white-parts.js';

// Ceiling fittings hang down from y=0. Their diffusers get independent
// materials when the shared template is instantiated.
function diffuser(part) {
  part.userData.deviceEmitter = true;
  part.userData.ownMaterial = true;
}

function ceiling() {
  const root = group();
  slab(root, mist, .39, .02, .39, 0, -.01, 0, .085, .006);
  slab(root, pearl, .51, .03, .51, 0, -.032, 0, .12);
  slab(root, mist, .49, .008, .49, 0, -.048, 0, .11, .003);
  diffuser(slab(root, white, .56, .04, .56, 0, -.07, 0, .135, .017));
  return root;
}

function downlight() {
  const root = group();
  cyl(root, mist, .052, .056, .021, 0, -.0105, 0);
  turned(root, white, [[.052,-.018], [.049,-.04], [.054,-.047], [.074,-.047],
    [.079,-.045], [.08,-.041], [.08,-.025], [.077,-.02], [.071,-.018], [.052,-.018]]);
  cyl(root, inset, .05, .053, .012, 0, -.04, 0);
  diffuser(cyl(root, white, .045, .041, .01, 0, -.05, 0));
  return root;
}

function pendant() {
  const root = group();
  cyl(root, pearl, .064, .061, .032, 0, -.016, 0);
  cyl(root, mist, .051, .05, .006, 0, -.035, 0);
  for (let i = 0; i < 3; i++) {
    const a = i * 2 * Math.PI / 3;
    const point = (r, y) => [r * Math.sin(a), y, r * Math.cos(a)];
    rod(root, mist, point(.038, -.036), point(.253, -.666), .0032, .0032);
  }
  turned(root, pearl, [[.233,-.678], [.273,-.678], [.273,-.663], [.268,-.658],
    [.238,-.658], [.233,-.663], [.233,-.678]], 48);
  diffuser(turned(root, white, [[.226,-.684], [.226,-.699], [.23,-.707], [.238,-.71],
    [.268,-.71], [.276,-.707], [.28,-.699], [.28,-.684], [.278,-.679],
    [.273,-.677], [.233,-.677], [.228,-.679], [.226,-.684]], 48));
  return root;
}

function strip() {
  const root = group();
  for (const x of [-.36, .36]) slab(root, mist, .086, .012, .044, x, -.006, 0, .018, .004);
  slab(root, pearl, .982, .022, .048, 0, -.022, 0, .022, .005);
  diffuser(slab(root, white, 1, .021, .06, 0, -.0425, 0, .029, .009));
  return root;
}

// Wall sensors face +Z. Keep the temperature display symbolic: the live
// reading belongs to the device label, not the model.
function temperature() {
  const root = group();
  face(root, mist, .129, .082, .014, 0, 0, -.011, .022, .005);
  face(root, white, .14, .092, .024, 0, 0, .004, .026, .009);
  face(root, mist, .104, .062, .004, -.006, 0, .016, .016, .0015);
  face(root, pearl, .097, .055, .002, -.006, 0, .018, .013, .0008);
  face(root, inset, .007, .03, .002, -.032, .003, .019, .003, .0008);
  cyl(root, inset, .007, .007, .002, -.032, -.011, .0192, 16).rotation.x = Math.PI / 2;
  for (const x of [-.005, .017]) face(root, inset, .016, .004, .002, x, 0, .019, .0018, .0008);
  for (const y of [-.011, 0, .011]) {
    cyl(root, inset, .0025, .0025, .002, .056, y, .016, 12).rotation.x = Math.PI / 2;
  }
  return root;
}

function motion() {
  const root = group();
  const housing = group(root);
  housing.rotation.x = Math.PI / 2;
  cyl(housing, mist, .038, .036, .016, 0, -.02, 0);
  turned(housing, white, [[0,-.013], [.042,-.013], [.047,-.01], [.048,-.005],
    [.048,.011], [.045,.018], [.039,.021], [.031,.021], [.029,.017], [0,.017]]);
  cyl(housing, inset, .031, .031, .006, 0, .017, 0);
  const lens = mesh(housing, new THREE.SphereGeometry(.028, 24, 14), pearl, 0, .02, 0);
  lens.scale.y = .72;
  return root;
}

function contact() {
  const root = group();
  for (const [x, w, h, d, mark] of [[-.016, .042, .09, .024, -.004], [.025, .024, .066, .02, .021]]) {
    face(root, mist, w - .004, h - .004, .009, x, 0, -.009, w / 2 - .003, .003);
    face(root, white, w, h, d, x, 0, d / 2 - .006, w / 2 - .001, .007);
    face(root, inset, .009, .003, .002, mark, 0, d - .006, .0014, .0007);
  }
  return root;
}

function smoke() {
  const root = group();
  cyl(root, mist, .072, .072, .012, 0, -.006, 0);
  cyl(root, white, .08, .076, .02, 0, -.021, 0, 32);
  cyl(root, inset, .062, .062, .018, 0, -.039, 0, 32);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    cyl(root, pearl, .004, .004, .018, .064 * Math.sin(a), -.039, .064 * Math.cos(a), 8);
  }
  cyl(root, white, .073, .066, .012, 0, -.053, 0, 32);
  cyl(root, mist, .024, .022, .003, 0, -.0605, 0);
  return root;
}

// The two ceiling appliances expose their fascia on both sides for the
// cutaway house and plan cameras. A single set of parts spans the housing.
function bathHeater() {
  const root = group();
  const body = group(root, 0, -.0475, 0);
  slab(body, mist, .57, .055, .27, 0, 0, 0, .023);
  for (const y of [-.029, .029]) slab(body, white, .6, .02, .3, 0, y, 0, .024, .006);
  // Frosted panel, return grille and the long warm-air louvre.
  slab(body, mist, .249, .084, .25, -.149, 0, 0, .018, .003);
  slab(body, white, .233, .095, .234, -.149, 0, 0, .013, .006);
  slab(body, inset, .268, .084, .162, .139, 0, -.044, .013, .003);
  for (let i = -4; i <= 4; i++) {
    box(body, pearl, .253, .09, .009, .139, 0, -.044 + i * .017);
  }
  slab(body, inset, .268, .084, .066, .139, 0, .092, .015, .003);
  slab(body, pearl, .246, .094, .029, .139, 0, .092, .01, .004);
  return root;
}

function exhaustFan() {
  const root = group();
  const body = group(root, 0, -.035, 0);
  slab(body, white, .3, .046, .3, 0, 0, 0, .031, .01);
  cyl(body, inset, .131, .131, .05, 0, 0, 0, 40);
  turned(body, pearl, [[.118,-.028], [.122,-.034], [.129,-.034], [.136,-.028],
    [.136,.028], [.129,.034], [.122,.034], [.118,.028], [.118,-.028]], 40);
  const blade = new THREE.Shape();
  blade.moveTo(-.015, .018);
  blade.quadraticCurveTo(.001, .056, -.043, .083);
  blade.bezierCurveTo(-.071, .101, .026, .13, .039, .088);
  blade.quadraticCurveTo(.05, .044, .011, .018);
  blade.closePath();
  const vane = new THREE.ExtrudeGeometry(blade, { depth: .058, bevelEnabled: false, curveSegments: 5 });
  vane.translate(0, 0, -.029).rotateX(-Math.PI / 2);
  for (let i = 0; i < 5; i++) mesh(body, vane, pearl).rotation.y = i * 2 * Math.PI / 5;
  turned(body, white, [[.083,-.033], [.088,-.033], [.088,.033], [.083,.033], [.083,-.033]], 40);
  cyl(body, mist, .037, .037, .063, 0, 0, 0);
  cyl(body, white, .031, .031, .07, 0, 0, 0);
  return root;
}

function airPurifier() {
  const root = group();
  slab(root, mist, .281, .024, .281, 0, .012, 0, .05);
  slab(root, pearl, .315, .29, .315, 0, .165, 0, .048, .012);
  for (let side = 0; side < 4; side++) {
    const intake = group(root);
    intake.rotation.y = side * Math.PI / 2;
    for (let i = -6; i <= 6; i++) box(intake, mist, .008, .21, .003, i * .016, .165, .157);
  }
  slab(root, mist, .31, .012, .31, 0, .311, 0, .048, .004);
  slab(root, white, .32, .29, .314, 0, .46, 0, .052, .012);
  cyl(root, mist, .048, .048, .003, 0, .499, .1575).rotation.x = Math.PI / 2;
  cyl(root, inset, .041, .041, .002, 0, .499, .159).rotation.x = Math.PI / 2;
  // Radial outlet slots follow the rounded cap, not the lower skirt.
  slab(root, pearl, .32, .03, .32, 0, .618, 0, .052, .009);
  cyl(root, inset, .135, .135, .013, 0, .629, 0, 48);
  for (let i = 0; i < 36; i++) {
    const spoke = group(root);
    spoke.rotation.y = i * 2 * Math.PI / 36;
    box(spoke, pearl, .006, .006, .104, 0, .636, .085).rotation.y = .24;
  }
  cyl(root, white, .039, .044, .009, 0, .6355, 0, 32);
  return root;
}

function smartPlug() {
  const root = group();
  face(root, mist, .078, .078, .011, 0, 0, -.0055, .008, .003);
  face(root, pearl, .086, .086, .014, 0, 0, .005, .01, .004);
  face(root, white, .08, .08, .007, 0, 0, .011, .008, .003);
  for (const side of [-1, 1]) {
    face(root, inset, .0045, .011, .002, side * .011, .024, .014, .002, .0006);
    face(root, inset, .0045, .012, .002, side * .012, -.01, .014, .002, .0006).rotation.z = side * Math.PI / 6;
  }
  face(root, inset, .0045, .011, .002, 0, .006, .014, .002, .0006);
  face(root, mist, .026, .009, .002, 0, -.029, .014, .004, .0008);
  face(root, pearl, .022, .006, .002, 0, -.029, .015, .003, .0008);
  cyl(root, inset, .0015, .0015, .001, .021, -.029, .0145, 12).rotation.x = Math.PI / 2;
  return root;
}

export const whiteDevices = new Map([
  ['ceiling-light-white', ceiling], ['downlight-white', downlight],
  ['pendant-light-white', pendant], ['light-strip-white', strip],
  ['temperature-sensor-white', temperature], ['motion-sensor-white', motion],
  ['contact-sensor-white', contact], ['smoke-sensor-white', smoke],
  ['bath-heater-white', bathHeater], ['air-purifier-white', airPurifier],
  ['exhaust-fan-white', exhaustFan], ['smart-plug-white', smartPlug],
]);
