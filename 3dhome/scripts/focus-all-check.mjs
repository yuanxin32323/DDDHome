import assert from 'node:assert/strict';

async function readPose(page) {
  return page.evaluate(async () => {
    const { camera, orbit } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    return { mode: state.viewMode, position: camera.position.toArray(), target: orbit.target.toArray(),
      quaternion: camera.quaternion.toArray(), up: camera.up.toArray(), zoom: camera.zoom };
  });
}

function assertPose(actual, expected, message) {
  assert.equal(actual.mode, expected.mode, `${message}: expected view mode`);
  for (const key of ['position', 'target', 'quaternion', 'up']) {
    assert.ok(actual[key].every((value, index) => Math.abs(value - expected[key][index]) < 1e-5),
      `${message}: ${key} drifted: ${JSON.stringify({ actual: actual[key], expected: expected[key] })}`);
  }
  assert.ok(Math.abs(actual.zoom - expected.zoom) < 1e-5, `${message}: zoom reset`);
}

export async function focusAllFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { orbit } = await import('/js/scene.js');
        const { isFloorSceneReady } = await import('/js/floors.js');
        const { isViewTweening } = await import('/js/view.js');
        // All has no live single-floor scene. Navigation is re-enabled when
        // its stack animation completes; plan swaps also have a separate fade.
        window.focusFloorReady = (floor, mode) => !isViewTweening() && state.viewMode === mode &&
          (floor === 'all' ? state.showAllFloors && orbit.enabled
            : state.activeFloorId === floor && isFloorSceneReady());
      });
      const waitForFloor = (floor, mode) => page.waitForFunction(
        ([id, view]) => window.focusFloorReady(id, view), [floor, mode], { timeout: 10000 });
      for (const scenario of [
        { name: 'completed focus through All', mode: '3d', wait: 700, via: 'all' },
        { name: 'interrupted focus through All', mode: '3d', wait: 100, via: 'all' },
        { name: 'direct floor switch', mode: '3d', wait: 700, via: 'floor' },
        { name: 'interrupted Return through All', mode: '3d', wait: 700, via: 'all', returning: true },
        { name: 'plan focus through All', mode: 'plan', wait: 700, via: 'all' },
        { name: 'plan direct floor switch', mode: 'plan', wait: 700, via: 'floor', skipFocus: true },
      ]) {
        await page.evaluate(async mode => {
          const floors = await import('/js/floors.js');
          floors.applyLayout({ version: 5, activeFloorId: 'focus-upper', floors: [
            { id: 'focus-lower', name: '1F', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
              furniture: [{ id: 'lower-box', type: 'sideboard', x: 1, z: 0 }] },
            { id: 'focus-upper', name: '2F', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
              furniture: [{ id: 'focus-curtain', type: 'curtain', x: 1.2, z: -1.1, rotY: .7, entityId: 'cover.fixture' }] },
          ] });
          (await import('/js/view.js')).setViewMode(mode, { instant: true, fit: true, forceFit: true, silent: true });
        }, scenario.mode);
        await waitForFloor('focus-upper', scenario.mode);
        const defaultPose = await readPose(page);
        await page.evaluate(async mode => {
          const { camera, orbit } = await import('/js/scene.js');
          orbit.target.set(1.1, .45, -1.7);
          if (mode === '3d') camera.position.set(11.1, 10.45, 5.3);
          else { camera.position.set(1.1, 25.45, -1.7); camera.zoom = 1.7; camera.up.set(.3, 0, -.9539392014).normalize(); }
          camera.lookAt(orbit.target); camera.updateProjectionMatrix(); orbit.update();
        }, scenario.mode);
        const before = await readPose(page);
        const layoutBefore = await page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData());
        if (!scenario.skipFocus) {
          // Ordinary clicks only open the control card (covered by modelfocus).
          // Explicit inspection exercises the separate floor-session guard.
          await page.evaluate(async () => {
            const root = (await import('/js/scene.js')).entities.get('focus-curtain');
            (await import('/js/model-focus.js')).selectPreviewModel(root, { focusCamera: true });
          });
          await page.waitForTimeout(scenario.wait);
          assert.ok(await page.locator('#model-focus-return').isVisible(), 'focus exposes Return');
          assert.notDeepEqual((await readPose(page)).position, before.position, 'fixture actually entered a close-up transition');
        }
        if (scenario.returning) {
          await page.locator('#model-focus-return').click();
          await page.waitForTimeout(100);
        }
        if (scenario.via === 'all') await page.getByRole('button', { name: 'All', exact: true }).click();
        else await page.locator('.floor-button[data-floor-id="focus-lower"]').click();
        const navigationMode = scenario.via === 'all' ? '3d' : scenario.mode;
        await waitForFloor(scenario.via === 'all' ? 'all' : 'focus-lower', navigationMode);
        await page.locator('.floor-button[data-floor-id="focus-upper"]').click();
        await waitForFloor('focus-upper', navigationMode);
        // All uses 3D navigation. Switching back to plan must also use the
        // destination's default center, zoom and orientation, not its old pose.
        if (scenario.mode === 'plan' && scenario.via === 'all') {
          await page.getByRole('button', { name: '平面', exact: true }).click();
          await waitForFloor('focus-upper', 'plan');
        }
        assertPose(await readPose(page), defaultPose, scenario.name);
        assert.equal(await page.locator('#model-focus-return').isVisible(), false, 'floor navigation ends model inspection');
        assert.deepEqual(await page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData()), layoutBefore,
          'camera inspection and floor navigation do not modify floor entities');
      }
      assert.deepEqual(errors, []);
      console.log(`Focus/All/floor-switch camera reset passed ${viewport.width}x${viewport.height}`);
    } finally { await context.close(); }
  }
}
