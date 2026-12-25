import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const outline = [[0,0], [4.8,0], [8.1,0], [10.4,0], [10.4,8.7],
  [7.4,8.7], [7.4,7.85], [1.5,7.85], [1.5,7], [0,7]];
const partitions = [
  [[4.8,0], [4.8,3.75]],
  [[8.1,0], [8.1,.65], [7.4,.65], [7.4,4.9]],
  [[1.5,4.9], [3.8,4.9]], // 5 cm gap to the next run
  [[3.85,4.9], [5.95,4.9], [7.4,4.9], [8.55,4.9]],
  [[1.5,7], [1.5,4.9]],
  [[3.85,7.85], [3.85,4.9]],
  [[5.95,7.85], [5.95,4.9]],
  [[10.4,3.85], [8.55,3.85], [8.55,4.9], [8.55,5.8], [10.4,5.8]],
];

function floor(id, name, runs) {
  // The right/bottom walls are not split at T-junctions. Creating the
  // partitions before the perimeter used to send the outline up a dead end.
  const walls = [[...outline, outline[0]], ...runs].flatMap(points =>
    points.slice(1).map(([x2, z2], i) => ({ x1: points[i][0], z1: points[i][1], x2, z2 })));
  return { id, name, floorHeight: 2.8, floorBounds: { minX: 0, minZ: 0, maxX: 10.4, maxZ: 8.7 },
    walls: walls.reverse().map((wall, i) => ({ ...wall, id: id + '-wall-' + i, thickness: .08, height: 2.8 })),
    zones: [], doors: [], windows: [], furniture: [], devices: [], deviceCollections: [] };
}

// Independent reference: the wall centreline steps in twice. Subtract the
// inner 4 cm wall face on each side, not the internal partitions.
const bands = [[.04, 6.96, .04], [6.96, 7.81, 1.54], [7.81, 8.66, 7.44]];
const expectedArea = bands.reduce((sum, [top, bottom, left]) => sum + (bottom - top) * (10.36 - left), 0);
const cross = ([x, z], [u, v], [a, b]) => (v - z) * (a - x) - (u - x) * (b - z);
function measure(triangles) {
  const area = triangles.reduce((sum, triangle) => sum + Math.abs(cross(...triangle)) / 2, 0);
  // Sampling includes both exterior notches and the long interior diagonals.
  // Check coverage separately: overlapping triangles could mask a hole in the area sum.
  let missing = 0, outside = 0;
  for (let i = 0; i <= 104; i++) for (let j = 0; j <= 87; j++) {
    const p = [i / 10, j / 10], [x, z] = p;
    const inside = bands.some(([top, bottom, left]) => z >= top && z <= bottom && x >= left && x <= 10.36);
    const covered = triangles.some(([a, b, c]) =>
      cross(a, b, p) >= -1e-7 && cross(b, c, p) >= -1e-7 && cross(c, a, p) >= -1e-7);
    if (inside && !covered) missing++;
    if (!inside && covered) outside++;
  }
  return { area, missing, outside };
}

test('a closed stepped footprint stays filled while drawing partitions, in preview, across floors and after reload', async t => {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  store.savePreferences({ guided: true });
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-floor-outline-'));
  t.diagnostic('Floor screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === base && !url.pathname.startsWith('/api/ai/') ? route.continue() : route.abort();
  });
  const floors = [floor('step', '完整户型', partitions), floor('partial', '绘制中', partitions.slice(0, 5))];
  const waitBoot = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const results = [];
  async function check(stage, id, editing = false) {
    await page.waitForFunction(async ({ id, editing }) => {
      const { state } = await import('/js/state.js');
      const { camera } = await import('/js/scene.js');
      const { isFloorSceneReady, getPreviewFloorStack } = await import('/js/floors.js');
      return state.editMode === editing && !state.viewTweening && !getPreviewFloorStack()
        && (editing ? camera.isOrthographicCamera : camera.isPerspectiveCamera)
        && (id === 'all' ? state.showAllFloors : isFloorSceneReady() && state.activeFloorId === id);
    }, { id, editing });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(output, stage + '.png') });
    for (const target of id === 'all' ? floors.map(f => f.id) : [id]) {
      const triangles = await page.evaluate(async ({ target, stacked }) => {
        const { home, floorsGroup } = await import('/js/scene.js');
        const group = stacked ? home.children.find(o => o.userData.isStackedFloor && o.userData.floorId === target) : floorsGroup;
        const plates = group?.children.filter(o => o.visible && o.userData.floorPlate);
        if (!group?.visible || plates.length !== 1) throw new Error('Expected one visible floor plate on ' + target);
        const [plate] = plates, { index, attributes: { position } } = plate.geometry;
        plate.updateMatrix();
        const vertices = Array.from({ length: index?.count ?? position.count }, (_, i) => {
          const p = plate.position.clone().fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(plate.matrix);
          return [p.x, p.z];
        });
        return Array.from({ length: vertices.length / 3 }, (_, i) => vertices.slice(3 * i, 3 * i + 3));
      }, { target, stacked: id === 'all' });
      results.push({ stage, target, ...measure(triangles) });
    }
  }

  await page.goto(base);
  await waitBoot();
  await page.click('#btn-edit-toggle');
  await page.locator('#layout-file').setInputFiles({ name: 'stepped.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 5, activeFloorId: 'step', floors })) });
  await page.click('#modal-confirm');
  await page.waitForFunction(() => !document.getElementById('btn-layout-import').disabled);
  await page.click('#btn-view-plan');
  await check('01-plan', 'step', true);
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#btn-save'),
  ]);
  const saved = store.loadLayout();
  for (const source of floors) {
    const walls = saved.floors.find(f => f.id === source.id).walls;
    assert.equal(walls.length, source.walls.length);
    for (const original of source.walls) {
      const wall = walls.find(w => w.id === original.id);
      assert.ok(wall && ['x1', 'z1', 'x2', 'z2'].every(k => Math.abs(wall[k] - original[k]) < 1e-6),
        'Computing the outline must not move or replace ' + original.id);
    }
  }
  await page.click('#btn-edit-toggle');
  await page.click('#btn-view-3d');
  await check('02-preview', 'step');
  await page.click('#floor-switcher .all-btn');
  await check('03-all', 'all');
  await page.click('#floor-switcher [data-floor-id="partial"]');
  await check('04-partial-preview', 'partial');
  await page.click('#btn-edit-toggle');
  await page.click('#btn-view-plan');
  await check('05-partial-plan', 'partial', true);
  await page.reload();
  await waitBoot();
  await page.click('#floor-switcher [data-floor-id="step"]');
  await page.click('#btn-view-3d');
  await check('06-reload', 'step');
  assert.deepEqual(errors, []);
  for (const result of results) t.diagnostic(JSON.stringify(result));
  for (const { stage, target, area, missing, outside } of results) {
    const label = stage + '/' + target;
    assert.ok(Math.abs(area - expectedArea) < .0001, label + ': expected ' + expectedArea + ' m², got ' + area);
    assert.equal(missing, 0, label + ': interior points with no upward-facing triangle');
    assert.equal(outside, 0, label + ': triangle coverage outside the stepped boundary');
  }
});
