import assert from 'node:assert/strict';

const near = (a, b, tolerance = 1e-4) => Math.abs(a - b) < tolerance;
const sameVector = (a, b) => a.every((value, index) => near(value, b[index]));
async function settle(page) {
  await page.evaluate(async () => {
    const { camera, orbit } = await import('/js/scene.js');
    let previous = camera.position.clone(), target = orbit.target.clone(), stable = 0;
    for (let i = 0; i < 300 && stable < 4; i++) {
      await new Promise(requestAnimationFrame);
      stable = camera.position.distanceToSquared(previous) + orbit.target.distanceToSquared(target) < 1e-14 ? stable + 1 : 0;
      previous.copy(camera.position); target.copy(orbit.target);
    }
  });
}

async function pose(page) {
  return page.evaluate(async () => {
    const THREE = await import('three');
    const { camera, orbit, canvas } = await import('/js/scene.js');
    const offset = camera.position.clone().sub(orbit.target);
    camera.updateMatrixWorld();
    const pivot = orbit.target.clone().project(camera);
    return { target: orbit.target.toArray(), position: camera.position.toArray(), pivotX: (pivot.x + 1) * canvas.clientWidth / 2,
      distance: offset.length(), height: offset.y, azimuth: Math.atan2(offset.x, offset.z),
      direction: camera.getWorldDirection(new THREE.Vector3()).toArray(), up: camera.up.toArray(), zoom: camera.zoom };
  });
}

function assertOrbitContinuity(before, after, mode) {
  assert.ok(sameVector(before.target, after.target), `${mode}: rotating does not pan the target`);
  assert.ok(near(before.distance, after.distance), `${mode}: rotating does not zoom`);
  if (mode === 'plan') {
    assert.ok(after.direction[1] < -.99999, 'plan remains top-down after rotation');
  } else {
    assert.ok(sameVector(before.up, after.up), '3D remains upright with no roll');
  }
}

export async function previewRotationFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width === 390 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        (await import('/js/floors.js')).applyLayout({ version: 5, activeFloorId: 'rotation', floors: [{
          id: 'rotation', name: 'Rotation', floorBounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 },
          walls: [{ id: 'rotation-wall', x1: -4, z1: -4, x2: 4, z2: -4, height: 2.7 }], furniture: [], devices: [],
        }] });
        (await import('/js/editor.js')).setEditMode(false);
      });
      const x = Math.round(viewport.width * .55), y = Math.round(viewport.height * .5);
      const dx = Math.min(70, viewport.width * .14), dy = Math.min(65, viewport.height * .12);
      const drag = async (deltaX, deltaY) => {
        assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x, y }), 'scene', 'drag starts on unobstructed canvas');
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + deltaX, y + deltaY, { steps: 10 });
        await page.mouse.up();
        await settle(page);
      };
      for (const mode of ['3d', 'plan']) {
        await page.evaluate(async mode => (await import('/js/view.js')).setViewMode(mode, { instant: true, fit: true, silent: true }), mode);
        await page.waitForTimeout(200);
        const before = await pose(page);
        await drag(dx, dy);
        const diagonal = await pose(page);
        assertOrbitContinuity(before, diagonal, mode);
        if (mode === '3d') assert.ok(Math.abs(before.azimuth - diagonal.azimuth) > .01,
          `${mode}: horizontal component rotates about the vertical world axis`);
        await drag(0, dy);
        const vertical = await pose(page);
        assertOrbitContinuity(diagonal, vertical, mode);

        if (viewport.width === 390) {
          const touch = await context.newCDPSession(page);
          await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          for (let step = 1; step <= 8; step++) {
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step / 8, y: y + dy * step / 8 }] });
          }
          await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await touch.detach();
          await settle(page);
          const touched = await pose(page);
          assertOrbitContinuity(vertical, touched, mode);
          if (mode === '3d') assert.ok(Math.abs(vertical.azimuth - touched.azimuth) > .01,
            `${mode}: single-finger rotation remains available`);
        }
        const beforeWheel = await pose(page);
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, -100);
        await settle(page);
        const zoomed = await pose(page);
        assert.ok(mode === 'plan' ? !near(beforeWheel.zoom, zoomed.zoom) : !near(beforeWheel.distance, zoomed.distance), `${mode}: wheel zoom remains available`);
        const panButton = 'right';
        await page.mouse.move(x, y);
        await page.mouse.down({ button: panButton });
        await page.mouse.move(x + dx, y, { steps: 10 });
        await page.mouse.up({ button: panButton });
        await settle(page);
        const panned = await pose(page);
        if (mode === '3d') {
          assert.ok(sameVector(zoomed.target, panned.target), '3D pan preserves the world pivot');
          assert.ok(near(panned.pivotX - zoomed.pivotX, dx, .5), '3D pan translates the projected pivot by the drag distance');
        } else {
          assert.ok(!sameVector(zoomed.target, panned.target), 'plan pan still moves the camera target');
        }
        assert.ok(sameVector(zoomed.direction, panned.direction), `${mode}: panning does not tilt the camera`);
        if (mode === 'plan') {
          await page.evaluate(async () => {
            const { setViewMode } = await import('/js/view.js');
            setViewMode('3d', {instant:true,silent:true});
            setViewMode('plan', {instant:true,silent:true});
          });
          await settle(page);
          assert.ok(sameVector(panned.up,(await pose(page)).up),'view switching preserves plan rotation');
        }
      }
      if (Math.min(viewport.width, viewport.height) < 600) {
        assert.deepEqual(errors, []);
        console.log(`Preview navigation passed ${viewport.width}x${viewport.height}`);
        continue;
      }
      await page.evaluate(async () => {
        (await import('/js/editor.js')).setEditMode(true);
        (await import('/js/editor.js')).setTool('select');
        (await import('/js/view.js')).setViewMode('3d', { instant: true, fit: true, silent: true });
      });
      await page.waitForTimeout(250);
      const editBefore = await pose(page);
      // The prior diagonal gesture may already be sitting on a polar limit.
      await drag(0, editBefore.height / editBefore.distance > .6 ? -dy : dy);
      const editAfter = await pose(page);
      assert.ok(!near(editBefore.height, editAfter.height), 'editing retains vertical orbit rotation');
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(x + dx, y, { steps: 6 });
      await page.mouse.up({ button: 'middle' });
      await settle(page);
      const editPanned = await pose(page);
      assert.ok(sameVector(editPanned.target, editAfter.target), 'editing preserves the world pivot');
      assert.ok(near(editPanned.pivotX - editAfter.pivotX, dx, .5), 'editing pans by the full drag distance');
      assert.ok(near(editPanned.distance, editAfter.distance), 'editing pan does not zoom');
      assert.ok(sameVector(editPanned.direction, editAfter.direction), 'editing pan does not tilt the camera');
      assert.deepEqual(errors, []);
      console.log(`Preview vertical-axis rotation, pan, zoom and edit navigation passed ${viewport.width}x${viewport.height}`);
    } finally { await context.close(); }
  }
}
