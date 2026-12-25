import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

// Ceiling label projections relative to the group, deliberately shuffled.
const fixtures = [
  [[-82, -25], [-60, 59], [51, 39], [-14, -54], [78, -38]],
  [[40, 39], [-49, -30], [21, -45], [-8, 51], [67, -7], [-69, 6],
    [55, -50], [-40, 40], [8, 7], [-11, -29], [44, -20], [-19, 14]],
];

async function installGroup(points) {
  const THREE = await import('three');
  const { state } = await import('/js/state.js');
  const { camera, orbit, wrap } = await import('/js/scene.js');
  const { defaultWallHeight } = await import('/js/floor-height.js');
  const { refreshDeviceViews } = await import('/js/device-state.js');
  const center = orbit.target.clone().setY(defaultWallHeight(state)), origin = center.clone().project(camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -center.y);
  const id = 'lights-' + points.length;
  state.deviceCollections = [{ id, layerId: 'lighting', name: '主卧灯组', x: center.x, y: 1.2, z: center.z }];
  state.devices = points.map(([dx, dy], i) => {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(origin.x + 2 * dx / wrap.clientWidth, origin.y - 2 * dy / wrap.clientHeight), camera);
    const { x, z } = ray.ray.intersectPlane(plane, new THREE.Vector3());
    // A leader must end at this member's installation height, not at the
    // ceiling used for layout or a legacy offset of the label itself.
    return { id: id + '-' + i, type: 'light', layerId: 'lighting', collectionId: id, x, y: i % 2 ? 2.35 : .6, z,
      label: { offsetY: i % 3 ? .15 : .5 }, name: '卧室灯 ' + (i + 1), on: i % 3 === 0, brightness: 75, kelvin: 4000 };
  });
  state.expandedCollectionId = null;
  refreshDeviceViews({ rebuildLabels: true, save: false });
}

async function readLeaders(rotate) {
  const THREE = await import('three');
  const { camera, orbit, wrap, requestRender } = await import('/js/scene.js');
  const { state } = await import('/js/state.js');
  const { projectLabels } = await import('/js/overlays.js');
  if (rotate) {
    const offset = camera.position.clone().sub(orbit.target);
    camera.position.copy(orbit.target).add(offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * .65));
    orbit.update();
    camera.updateMatrixWorld();
    projectLabels();
    requestRender();
  }
  const start = performance.now();
  let last, stable = 0;
  while (stable < 6) {
    await new Promise(requestAnimationFrame);
    if (performance.now() - start > 10000) throw new Error('Collection did not settle');
    const slots = [...document.querySelectorAll('#labels .expanded-light')].map(el => el.style.translate).join('|');
    stable = slots && slots === last && performance.now() - start > 350 ? stable + 1 : 0;
    last = slots;
  }
  const rect = wrap.getBoundingClientRect();
  const visible = selector => {
    const el = document.querySelector('#labels ' + selector);
    if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) throw new Error('Missing ' + selector);
    return el;
  };
  const group = visible('.cluster.expanded');
  if (!(Number(getComputedStyle(group).zIndex) > Number(getComputedStyle(visible('.device-label-leader')).zIndex)))
    throw new Error('Device dots may cover the collection name');
  const occupied = [group, visible('.collection-label-controls:not([hidden])')].map(el => el.getBoundingClientRect());
  return state.devices.map(dev => {
    const match = '[data-id="' + dev.id + '"]';
    const box = visible('.expanded-light' + match).getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight ||
        occupied.some(b => box.right > b.left && box.left < b.right && box.bottom > b.top && box.top < b.bottom))
      throw new Error('Clipped or overlapping label: ' + dev.id);
    occupied.push(box);
    const style = visible('.device-label-leader' + match).style;
    const angle = parseFloat(style.transform.slice('rotate('.length)), length = parseFloat(style.width);
    const a = { x: parseFloat(style.left), y: parseFloat(style.top) };
    const b = { x: a.x + Math.cos(angle) * length, y: a.y + Math.sin(angle) * length };
    const p = new THREE.Vector3(dev.x, dev.y, dev.z).project(camera);
    const from = Math.hypot(a.x + rect.left - box.left - box.width / 2, a.y + rect.top - box.top - box.height / 2);
    const to = Math.hypot(b.x - (1 + p.x) * rect.width / 2, b.y - (1 - p.y) * rect.height / 2);
    return { id: dev.id, a, b, from, to };
  });
}

test('expanded tile leaders connect to the right devices without crossings before and after orbit', async t => {
  const { base, store } = await testApplication(t);
  store.savePreferences({ guided: true });
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-leaders-'));
  console.log('Screenshots:', output);
  const browser = await chromium.launch({
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.goto(base);
  await page.waitForFunction(() => document.querySelector('#boot-loader')?.hidden || document.querySelector('#boot-retry')?.hidden === false);
  assert.deepEqual(errors, []);
  assert.ok(await page.locator('#boot-loader').isHidden(), await page.locator('#boot-progress-message').textContent());
  await page.click('#label-style-toggle');
  await page.click('#label-style-menu [data-label-style="tile"]');
  const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  for (const points of fixtures) {
    await page.evaluate(installGroup, points);
    await page.locator('#labels .cluster:has(.label-face[data-style="tile"])').click();
    for (const rotate of [false, true]) {
      const lines = await page.evaluate(readLeaders, rotate);
      const name = points.length + (rotate ? '-rotated' : '-open');
      await page.screenshot({ path: path.join(output, name + '.png') });
      assert.equal(lines.length, points.length);
      const crossings = [];
      for (const [i, { a, b, id, from, to }] of lines.entries()) {
        assert.ok(from < .1 && to < .1, `${name} ${id}: endpoint errors ${from}, ${to}px`);
        for (const { a: c, b: d, id: other } of lines.slice(i + 1)) {
          if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) crossings.push([id, other]);
        }
      }
      assert.deepEqual(crossings, [], name);
    }
  }
  assert.deepEqual(errors, []);
});
