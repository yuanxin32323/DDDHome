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

// One continuous rectangular ribbon with mitred corners, like a picture frame.
// Built as a flat ring (outer rectangle with a rectangular hole) extruded to
// the strip's thickness, so the four sides share one unbroken surface instead
// of four straight rails butted together. The base outer frame is 1.0 × 1.0 m;
// the band keeps the linear strip's 6 cm width and 2.1 cm thickness.
const LOOP_BODY = { band: .048, height: .033, top: 0 };
const LOOP_GLOW = { band: .06, height: .021, top: -.032 };
function loopRing(outerW, outerD, bandX, bandZ, height, top) {
  const shape = new THREE.Shape();
  shape.moveTo(-outerW / 2, -outerD / 2);
  shape.lineTo(outerW / 2, -outerD / 2);
  shape.lineTo(outerW / 2, outerD / 2);
  shape.lineTo(-outerW / 2, outerD / 2);
  shape.closePath();
  const innerW = Math.max(.001, outerW - 2 * bandX), innerD = Math.max(.001, outerD - 2 * bandZ);
  const hole = new THREE.Path();
  hole.moveTo(-innerW / 2, -innerD / 2);
  hole.lineTo(-innerW / 2, innerD / 2);
  hole.lineTo(innerW / 2, innerD / 2);
  hole.lineTo(innerW / 2, -innerD / 2);
  hole.closePath();
  shape.holes.push(hole);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1, curveSegments: 1 });
  // Shape Y is the floor-plan Z axis; extrusion becomes the vertical drop.
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, top, 0);
  return geometry;
}

function loopStrip() {
  const root = group();
  const body = mesh(root, loopRing(1, 1, LOOP_BODY.band, LOOP_BODY.band, LOOP_BODY.height, LOOP_BODY.top), pearl);
  body.userData.loopPart = 'body';
  const glow = mesh(root, loopRing(1, 1, LOOP_GLOW.band, LOOP_GLOW.band, LOOP_GLOW.height, LOOP_GLOW.top), white);
  glow.userData.loopPart = 'glow';
  diffuser(glow);
  return root;
}

// Root scale carries the outer frame size (device.scale.x / z in metres), so
// the ribbon is rebuilt at that size with the band width and thickness divided
// by the scale. That keeps the 6 cm band constant on every side and the corners
// mitred, without stretching the cross-section.
export function updateLoopStrip(root) {
  if (root?.userData?.modelId !== 'loop-light-strip-white') return;
  const sx = Math.max(.1, root.scale.x || 1);
  const sy = Math.max(.001, root.scale.y || 1);
  const sz = Math.max(.1, root.scale.z || 1);
  const key = `${sx.toFixed(4)}:${sy.toFixed(4)}:${sz.toFixed(4)}`;
  if (root.userData.loopKey === key) return;
  root.userData.loopKey = key;
  for (const part of root.children) {
    const spec = part.userData.loopPart === 'glow' ? LOOP_GLOW : part.userData.loopPart === 'body' ? LOOP_BODY : null;
    if (!spec) continue;
    const geometry = loopRing(1, 1, spec.band / sx, spec.band / sz, spec.height / sy, spec.top / sy);
    if (!part.geometry.userData.shared) part.geometry.dispose();
    part.geometry = geometry;
  }
  root.updateMatrixWorld(true);
}

// Table lamp for desks and cabinets. Origin is the base plane so the same
// shell works on a floor, tabletop or cabinet at any custom installation
// height; the shade diffuser is the live light emitter.
function tableLamp() {
  const root = group();
  turned(root, mist, [[0, 0], [.08, 0], [.09, .008], [.09, .02], [.082, .026], [0, .026]], 40);
  cyl(root, pearl, .011, .014, .274, 0, .163, 0, 20);
  // Wide open shade mouth faces down toward the desk; the diffuser sits
  // just inside the mouth so the lamp lights the surface below.
  turned(root, pearl, [[.102, .3], [.11, .3], [.11, .312], [.058, .44], [.052, .45],
    [.042, .45], [.048, .435], [.098, .312], [.098, .3], [.102, .3]], 40);
  diffuser(turned(root, white, [[0, .302], [.098, .302], [.098, .312], [0, .312]], 40));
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

// Wall-mounted utility meters face +Z like the temperature sensor. Their
// displays stay symbolic: live readings belong to labels and detail cards.
function electricityMeter() {
  const root = group();
  face(root, mist, .176, .096, .01, 0, 0, -.014, .01);
  face(root, pearl, .17, .104, .036, 0, 0, .004, .02);
  face(root, white, .158, .092, .008, 0, 0, .023, .016);
  face(root, inset, .116, .032, .004, -.018, .014, .0265, .005, .002);
  box(root, inset, .009, .017, .002, .048, .014, .0265);
  for (const y of [-.012, -.03]) cyl(root, inset, .006, .006, .002, .062, y, .0265, 16).rotation.x = Math.PI / 2;
  face(root, mist, .16, .026, .012, 0, -.044, .012, .006);
  return root;
}

function gasMeter() {
  const root = group();
  face(root, mist, .164, .104, .01, 0, 0, -.013, .01);
  face(root, pearl, .152, .114, .034, 0, 0, .004, .018);
  face(root, inset, .088, .03, .004, 0, .021, .0215, .005, .002);
  face(root, white, .15, .03, .006, 0, -.021, .019, .012);
  for (const x of [-.086, .086]) {
    const stub = cyl(root, mist, .017, .017, .026, x, 0, .004, 20);
    stub.rotation.z = Math.PI / 2;
  }
  cyl(root, inset, .007, .007, .002, .052, .021, .0225, 16).rotation.x = Math.PI / 2;
  return root;
}

function airQualityMonitor() {
  const root = group();
  face(root, mist, .096, .096, .012, 0, 0, -.012, .016);
  face(root, pearl, .092, .092, .026, 0, 0, .004, .024);
  face(root, white, .088, .088, .008, 0, 0, .021, .02);
  face(root, inset, .066, .048, .004, 0, .015, .025, .008, .002);
  for (let i = 0; i < 3; i++) box(root, mist, .058, .005, .003, 0, -.021 + i * .009, .0245);
  return root;
}

// Dome camera on a wall plate; the lens and status LED face +Z.
function camera() {
  const root = group();
  face(root, mist, .084, .084, .012, 0, 0, -.014, .014);
  turned(root, pearl, [[0, -.008], [.036, -.008], [.044, 0], [.044, .026], [.038, .034], [0, .034]]);
  cyl(root, inset, .02, .022, .01, 0, .006, .0365, 24).rotation.x = Math.PI / 2;
  cyl(root, white, .026, .024, .006, 0, .006, .041, 24).rotation.x = Math.PI / 2;
  cyl(root, inset, .005, .005, .004, .028, .022, .037, 12).rotation.x = Math.PI / 2;
  return root;
}

// Kitchen gas detector: a vented square with a status dot, distinct from smoke.
function gasSafety() {
  const root = group();
  face(root, mist, .1, .1, .012, 0, 0, -.012, .016);
  face(root, pearl, .096, .096, .024, 0, 0, .006, .022);
  for (let i = 0; i < 4; i++) box(root, mist, .066, .007, .004, 0, -.021 + i * .014, .019);
  cyl(root, inset, .008, .008, .004, .034, .034, .019, 16).rotation.x = Math.PI / 2;
  return root;
}

// Floor puck with exposed sensing contacts under sinks and by water heaters.
function waterLeak() {
  const root = group();
  cyl(root, mist, .032, .034, .008, 0, .004, 0, 28);
  turned(root, pearl, [[.03, 0], [.032, .004], [.032, .018], [.028, .022], [0, .022]]);
  cyl(root, inset, .006, .006, .002, 0, .023, 0, 16);
  for (const side of [-1, 1]) {
    cyl(root, inset, .004, .004, .007, side * .034, .012, 0, 12).rotation.z = Math.PI / 2;
  }
  return root;
}

// Temperature and humidity in one shell: two windows instead of one display.
function climateCombo() {
  const root = group();
  face(root, mist, .128, .086, .012, 0, 0, -.01, .018);
  face(root, white, .13, .09, .022, 0, 0, .004, .024);
  face(root, inset, .04, .05, .003, -.032, 0, .0165, .006, .0015);
  face(root, inset, .04, .05, .003, .018, 0, .0165, .006, .0015);
  for (const y of [-.014, 0, .014]) {
    cyl(root, inset, .0025, .0025, .002, .052, y, .0145, 12).rotation.x = Math.PI / 2;
  }
  return root;
}

// Wall-mounted gas heater: flue on top, temperature display low on the front.
// Its bottom edge rests on y=0 so the installation height reads as the
// clearance above the floor; the flue collar tops out at .55.
function gasWaterHeater() {
  const root = group();
  face(root, pearl, .42, .53, .17, 0, .265, 0, .03);
  face(root, white, .38, .49, .016, 0, .265, .088, .022, .004);
  face(root, inset, .17, .05, .006, 0, .435, .099, .008, .002);
  box(root, mist, .3, .028, .006, 0, .075, .098);
  cyl(root, mist, .045, .05, .02, 0, .54, 0, 24);
  return root;
}

// Wall-mounted flat storage heater: a true rounded-rectangle prism laid on its
// side — overall 80 wide × 45 tall × 29 deep (plus the inlet stub below). The
// section corners abcd (ab = cd = long edge along X, ac = bd = short edge) are
// extruded axially into a'b'c'd' with straight walls; the flat back face abb'a'
// sits on the wall and the axial edges aa', bb' run parallel to the floor.
function electricWaterHeater() {
  const root = group();
  // Section in XY (short edge .29 × long edge .35), rounded r=.08, extruded
  // along Z into the .67-wide horizontal span between the corner centres.
  const shape = new THREE.Shape();
  const w = .145, d = .175, r = .08;
  shape.moveTo(-w + r, -d);
  shape.lineTo(w - r, -d); shape.absarc(w - r, -d + r, r, -Math.PI / 2, 0);
  shape.lineTo(w, d - r); shape.absarc(w - r, d - r, r, 0, Math.PI / 2);
  shape.lineTo(-w + r, d); shape.absarc(-w + r, d - r, r, Math.PI / 2, Math.PI);
  shape.lineTo(-w, -d + r); shape.absarc(-w + r, -d + r, r, Math.PI, Math.PI * 1.5);
  // Extrude runs along +Z; yaw about Y so the prism lies on its side — the
  // long extrusion axis spans X (±.42) and the section's short edge stands up
  // along Y (±.175), keeping aa', bb' parallel to the floor. The flat back
  // face faces the wall at z ≈ -.145.
  const tank = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: .67, bevelEnabled: false, curveSegments: 10,
  }), pearl);
  tank.rotation.y = Math.PI / 2;
  tank.position.set(-.335, .255, 0);
  root.add(tank);
  // Control strip low on the front face (z ≈ +.147), cold-inlet stub below.
  // The stub's lower end sets the bottom plane y=0; the tank tops out at .43.
  face(root, inset, .26, .07, .012, 0, .165, .148, .02, .003);
  cyl(root, inset, .013, .013, .08, 0, .04, 0, 14);
  return root;
}

// Vertical storage heater: the original cylindrical tank kept as a separate
// model. Drain stubs set the bottom plane y=0 and the tank tops out at .78.
function verticalWaterHeater() {
  const root = group();
  turned(root, pearl, [[0, .08], [.16, .08], [.2, .11], [.21, .15], [.21, .71],
    [.2, .75], [.16, .78], [0, .78]], 48);
  face(root, mist, .19, .07, .012, 0, .17, .205, .018, .003);
  cyl(root, inset, .013, .013, .08, -.09, .04, 0, 14);
  cyl(root, mist, .013, .013, .08, .09, .04, 0, 14);
  return root;
}

// Countertop purifier: filter columns in a slim tower, tank and spout on top.
// Filter and heating indicators stay dynamic on the card, not the shell.
function waterPurifier() {
  const root = group();
  slab(root, mist, .224, .018, .204, 0, .009, 0, .03);
  slab(root, pearl, .212, .3, .192, 0, .168, 0, .036, .01);
  box(root, inset, .186, .005, .004, 0, .21, .097);
  slab(root, white, .2, .012, .18, 0, .324, 0, .03);
  turned(root, pearl, [[0, .326], [.078, .326], [.086, .334], [.086, .396], [.072, .414], [0, .414]], 40);
  turned(root, inset, [[0, .33], [.062, .33], [.068, .336], [.068, .388], [.058, .4], [0, .4]], 40);
  const spout = group(root, .062, .408, 0);
  spout.rotation.x = Math.PI / 2;
  cyl(spout, white, .014, .011, .07, 0, 0, .03, 16);
  turned(root, white, [[.016, .408], [.02, .412], [.02, .43], [.016, .434], [0, .434], [0, .408]], 24);
  return root;
}

// Desk smart speaker: a fabric-wrapped shell with the halo light ring seated
// in a recessed top dish. The colour-cycling animation itself lives in the
// effect layer (appliance-effects.js) so HA can start/stop it without touching
// this static geometry; only the physical ring groove is modelled here.
function smartSpeaker() {
  const root = group();
  // Shell: rounded cylinder .30 tall, radius .085, sitting on y=0.
  turned(root, pearl, [[0, 0], [.07, 0], [.082, .012], [.085, .03], [.085, .26],
    [.08, .285], [.068, .3], [0, .3]], 48);
  // Fabric band: a slightly larger mist-coloured ring around the middle.
  turned(root, mist, [[.086, .06], [.089, .075], [.089, .21], [.086, .225]], 48);
  // Top dish recess and the halo ring groove (static; colour comes from effects).
  turned(root, inset, [[0, .3], [.055, .3], [.06, .304], [.06, .312], [.052, .316], [0, .316]], 48);
  // Control dots on the top dish.
  box(root, white, .05, .004, .008, 0, .318, 0);
  return root;
}

// Countertop coffee machine: body + top cup-warmer rail + brew group + drip tray.
function coffeeMachine() {
  const root = group();
  // Base plinth and main body (25 wide × 34 deep × ~38 tall to the shoulder).
  slab(root, mist, .25, .02, .34, 0, .01, 0, .02);
  slab(root, pearl, .24, .36, .32, 0, .2, -.01, .03, .01);
  // Brew niche: a recessed dark panel on the front face with the spout above.
  face(root, inset, .17, .16, .014, 0, .17, .152, .02, .004);
  cyl(root, mist, .018, .018, .03, 0, .235, .15, 16);
  // Drip tray grille and a small cup.
  slab(root, inset, .19, .012, .12, 0, .026, .1, .015);
  turned(root, white, [[0, .032], [.026, .032], [.03, .04], [.03, .075], [.026, .08], [0, .08]], 24);
  // Top cup-warmer rail.
  slab(root, white, .22, .014, .3, 0, .392, -.01, .025);
  box(root, mist, .2, .012, .012, 0, .404, .13);
  // Control strip on the shoulder.
  face(root, inset, .16, .05, .012, 0, .33, .152, .015, .003);
  return root;
}

// Monitor / TV: the stand foot rests on y=0 so the installation height is the
// clearance below the TV; panel tops out at .64, and any wall mount height
// still measures from the floor to the bottom of the stand.
function monitorTv() {
  const root = group();
  // Panel: 96 wide × 56 tall × 4 deep, standing above the neck and foot.
  face(root, pearl, .96, .56, .04, 0, .36, 0, .012, .008);
  // Screen inset on the front face (+Z).
  face(root, inset, .9, .5, .006, 0, .37, .022, .006, .003);
  // Neck and foot so it can stand on a desk or cabinet.
  box(root, mist, .08, .1, .05, 0, .05, -.01);
  slab(root, pearl, .34, .02, .2, 0, .01, .02, .03);
  return root;
}

// Robot vacuum: a flat disc resting on the floor with an LDS turret bump.
function robotVacuum() {
  const root = group();
  // Body: diameter .35, height .09 (chamfered top edge via turned profile).
  turned(root, pearl, [[0, 0], [.16, 0], [.172, .012], [.175, .03], [.175, .07],
    [.168, .085], [.15, .09], [0, .09]], 48);
  // Bumper band around the front half.
  turned(root, mist, [[.176, .02], [.178, .03], [.178, .06], [.176, .07]], 48);
  // LDS turret: a smaller cylinder on top, offset toward the front.
  turned(root, inset, [[0, .09], [.045, .09], [.05, .095], [.05, .112], [.042, .115], [0, .115]], 32);
  // Top control buttons.
  box(root, white, .06, .004, .014, 0, .092, -.08);
  return root;
}

export const whiteDevices = new Map([
  ['ceiling-light-white', ceiling], ['downlight-white', downlight],
  ['pendant-light-white', pendant], ['light-strip-white', strip],
  ['loop-light-strip-white', loopStrip],
  ['table-lamp-white', tableLamp],
  ['temperature-sensor-white', temperature], ['motion-sensor-white', motion],
  ['contact-sensor-white', contact], ['smoke-sensor-white', smoke],
  ['bath-heater-white', bathHeater], ['air-purifier-white', airPurifier],
  ['exhaust-fan-white', exhaustFan], ['smart-plug-white', smartPlug],
  ['electricity-meter-white', electricityMeter], ['gas-meter-white', gasMeter],
  ['air-quality-monitor-white', airQualityMonitor], ['camera-white', camera],
  ['gas-safety-sensor-white', gasSafety], ['water-leak-sensor-white', waterLeak],
  ['climate-sensor-white', climateCombo], ['water-purifier-white', waterPurifier],
  ['gas-water-heater-white', gasWaterHeater], ['electric-water-heater-white', electricWaterHeater],
  ['vertical-water-heater-white', verticalWaterHeater],
  ['smart-speaker-white', smartSpeaker], ['coffee-machine-white', coffeeMachine],
  ['monitor-tv-white', monitorTv], ['robot-vacuum-white', robotVacuum],
]);
