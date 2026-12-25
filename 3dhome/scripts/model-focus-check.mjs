import assert from 'node:assert/strict';

// Exercise the canvas hit path, not the label or a direct call to the panel.
async function checkSelection(page, mode, id, close) {
  const { x, y, before } = await page.evaluate(async id => {
    const THREE = await import('three');
    const { camera, canvas, entities } = await import('/js/scene.js');
    const root = entities.get(id);
    // Aim at the fabric rather than the gap between the two curtain panels.
    const box = new THREE.Box3().setFromObject(root.getObjectByName('curtainLeft') || root);
    const p = box.getCenter(new THREE.Vector3()).project(camera);
    const r = canvas.getBoundingClientRect();
    const x = r.left + (p.x + 1) * r.width / 2, y = r.top + (1 - p.y) * r.height / 2;
    if (document.elementFromPoint(x, y) !== canvas) throw new Error(id + ' is covered by UI');
    return { x, y, before: window.previewPose() };
  }, id);
  assert.equal(before.mode, mode);
  const unchanged = async () => {
    const frames = await page.evaluate(async () => {
      const result = [];
      for (let i = 0; i < 6; i++) {
        await new Promise(requestAnimationFrame);
        result.push(window.previewPose());
      }
      return result;
    });
    for (const frame of frames) {
      assert.equal(frame.mode, mode);
      assert.ok(frame.pose.every((v, i) => Math.abs(v - before.pose[i]) < 1e-6),
        `${id} must preserve ${mode} position, orientation, target, zoom and projection`);
    }
    assert.equal(await page.locator('#model-focus-return').isVisible(), false);
  };
  await page.mouse.click(x, y);
  const dialog = page.locator('#device-card-dialog');
  await dialog.locator(close).waitFor({ state: 'visible', timeout: 5000 });
  await unchanged();
  const scan = await page.evaluate(async () => {
    const { getSelectionScanState, tickSelectionScan } = await import('/js/selection-scan.js');
    return { id: getSelectionScanState().id, moving: tickSelectionScan() };
  });
  assert.deepEqual(scan, { id, moving: false }, 'bound model has a static highlight');
  await dialog.locator(close).click();
  await dialog.waitFor({ state: 'hidden' });
  await unchanged();
  assert.equal(await page.evaluate(async () => (await import('/js/selection-scan.js')).getSelectionScanState().active),
    false, 'closing the card clears the highlight');
}

export async function modelFocusFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden' });
      await page.evaluate(async () => {
        const { applyLayout } = await import('/js/floors.js');
        const { state } = await import('/js/state.js');
        const scene = await import('/js/scene.js');
        const { ha } = await import('/js/devices-panel.js');
        ha.status = 'connected'; ha.ready = true;
        ha.states.set('cover.focus', { entity_id: 'cover.focus', state: 'closed', attributes: { supported_features: 15, current_position: 0 } });
        ha.states.set('light.focus', { entity_id: 'light.focus', state: 'off', attributes: { supported_color_modes: ['onoff'] } });
        ha.callService = async () => { throw new Error('selection must not send commands'); };
        applyLayout({ version: 5, activeFloorId: 'focus', floors: [{
          id: 'focus', name: 'Focus', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
          furniture: [{ id: 'curtain', type: 'curtain', x: -1.5, z: 0, entityId: 'cover.focus', label: { visible: false } }],
          devices: [{ id: 'lamp', name: '灯', type: 'light', layerId: 'lighting', modelId: 'ceiling-light',
            x: 1.5, y: 1.4, z: 0, entityId: 'light.focus', label: { visible: false } }],
        }] });
        window.previewPose = () => {
          const { camera, orbit } = scene;
          return { mode: state.viewMode, pose: [camera.zoom, ...camera.position.toArray(), ...camera.quaternion.toArray(),
            ...camera.up.toArray(), ...orbit.target.toArray(), ...camera.projectionMatrix.toArray()] };
        };
      });
      for (const mode of ['plan', '3d']) {
        await page.evaluate(async mode => {
          (await import('/js/view.js')).setViewMode(mode, { instant: true, fit: true, forceFit: true, silent: true });
          const { camera, orbit, requestRender } = await import('/js/scene.js');
          // Deliberately use a non-default pose so a silent reset also fails.
          if (mode === 'plan') camera.up.set(.3, 0, -1).normalize();
          else orbit._pan(16, 8);
          camera.zoom = 1.12;
          camera.updateProjectionMatrix();
          orbit.update();
          requestRender();
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
        }, mode);
        await checkSelection(page, mode, 'curtain', '#furniture-control-close');
        await checkSelection(page, mode, 'lamp', '#panel-close');
      }
      const curtains=await page.evaluate(async()=>{
        const f=await import('/js/furniture.js');const {scene}=await import('/js/scene.js');
        const model=f.buildFurnitureParts('curtain');scene.add(model);
        f.setCurtainOpenness(model,0);f.animateCurtainOpenness(model,1);
        f.tickFurnitureAnimations(0.65); const early=-model.getObjectByName('curtainLeft').position.z/0.702;
        f.animateCurtainOpenness(model,1);f.tickFurnitureAnimations(0.85);const half=-model.getObjectByName('curtainLeft').position.z/0.702;
        f.animateCurtainOpenness(model,0);f.tickFurnitureAnimations(0.75);const reverse=-model.getObjectByName('curtainLeft').position.z/0.702;
        f.stopCurtainAnimation(model); f.tickFurnitureAnimations(5);const stopped=model.userData.openness;model.removeFromParent();
        return {early,half,reverse,stopped};
      });
      assert.ok(curtains.early>0&&curtains.early<0.2);
      assert.ok(Math.abs(curtains.half-0.5)<1e-6,'full travel takes three seconds and repeated target does not restart');
      assert.ok(Math.abs(curtains.reverse-0.25)<1e-6);assert.equal(curtains.stopped,curtains.reverse);
      assert.deepEqual(errors, []);
      console.log(`Model clicks preserve preview pose and highlight; curtain duration/reversal/stop passed ${viewport.width}x${viewport.height}`);
    } finally { await context.close(); }
  }
}
