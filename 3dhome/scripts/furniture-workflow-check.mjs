import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { clickEditor, fillEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';

export async function furnitureWorkflowFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const layout = {
    version: 5, revision: 1, activeFloorId: 'furniture-test', idSeq: 100,
    floors: [{ id: 'furniture-test', name: 'Furniture test', walls: [], furniture: [], doors: [], windows: [],
      devices: [], zones: [], floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } }],
  };
  seedSQLite(context, layout);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#btn-edit-toggle').click();
    await page.getByRole('button', { name: '\u5e73\u9762', exact: true }).click();
    await clickEditor(page, '[data-tool="furniture"]');
    await page.getByRole('button', { name: '\u58c1\u6302\u7a7a\u8c03', exact: true }).click();
    await page.waitForTimeout(400);
    const canvas = await page.locator('canvas').boundingBox();
    assert.ok(canvas && canvas.width > 400);
    const target = { x: canvas.x + canvas.width * 0.5, y: canvas.y + canvas.height * 0.5 };
    assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, target), 'CANVAS');
    const readFurniture = () => page.evaluate(async () => {
      const { entities } = await import('/js/scene.js');
      return [...entities.values()].filter(obj => obj.userData.kind === 'furniture').map(obj => ({
        id: obj.userData.id, type: obj.userData.type, name: obj.userData.name,
        position: obj.position.toArray(), rotation: obj.rotation.toArray(), scale: obj.scale.toArray(),
      }));
    });
    const placed = await readFurniture();
    assert.equal(placed.length, 1, 'catalog click adds one furniture entity without an extra canvas click');
    assert.equal(await page.locator('#edit-panel').evaluate(el => el.classList.contains('hidden')), true, 'adding does not open full properties');
    assert.equal(placed[0].type, 'wallAc');
    await page.locator('#btn-undo').click();
    assert.deepEqual(await readFurniture(), [], 'wall AC placement is undoable');
    await page.locator('#btn-redo').click();
    assert.deepEqual(await readFurniture(), placed, 'redo restores the same wall AC ID and transform');

    await clickEditor(page, '[data-tool="select"]');
    await page.waitForTimeout(350);
    const mountedCenter = await page.evaluate(async (id) => {
      const THREE = await import('three');
      const { entities, camera, canvas } = await import('/js/scene.js');
      const object = entities.get(id);
      const point = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).project(camera);
      const box = canvas.getBoundingClientRect();
      return { x: box.x + (point.x + 1) * box.width / 2, y: box.y + (1 - point.y) * box.height / 2 };
    }, placed[0].id);
    await page.mouse.click(mountedCenter.x, mountedCenter.y);
    const frame = page.locator('#selection-frame .selection-frame-box');
    await frame.hover();
    assert.equal(await page.locator('#ep-x, #ep-y, #ep-z, #ep-sx, #ep-sy, #ep-sz').count(), 0);
    const box = await frame.boundingBox();
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 55, box.y + box.height / 2 - 35, { steps: 8 });
    await page.mouse.up();
    await fillEditor(page, '#ep-rot', '90');
    await page.locator('#ep-rot').press('Tab');
    const beforeResize = await readFurniture();
    assert.ok(Math.abs(beforeResize[0].position[0] - placed[0].position[0]) > .1);
    assert.ok(Math.abs(beforeResize[0].position[2] - placed[0].position[2]) > .1);
    // After a quarter turn, the top plan-view handle stretches local X.
    const handle = frame.locator('[data-resize-handle="n"][title="拉伸宽度"]');
    await handle.hover();
    const edge = await handle.boundingBox();
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2 - 15, { steps: 5 });
    await page.mouse.up();
    const edited = await readFurniture();
    assert.ok(Math.abs(edited[0].rotation[1] - Math.PI / 2) < 1e-9);
    assert.ok(edited[0].scale[0] > beforeResize[0].scale[0]);
    assert.deepEqual(edited[0].scale.slice(1), beforeResize[0].scale.slice(1));
    await page.locator('#btn-undo').click();
    assert.deepEqual(await readFurniture(), beforeResize, 'undo restores both size and the anchored position');
    await page.locator('#btn-redo').click();
    assert.deepEqual(await readFurniture(), edited);
    await page.locator('#btn-save').click();
    await page.locator('#btn-edit-toggle').click();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    assert.deepEqual(await readFurniture(), edited, 'saved wall AC type, ID and transform survive reload');

    const models = await page.evaluate(async () => {
      const THREE = await import('three');
      const { FURNITURE_CATALOG } = await import('/js/defaults.js');
      const { buildFurnitureParts, animatedFurniture, tickFurnitureAnimations, setCurtainOpenness } = await import('/js/furniture.js');
      const geometry = FURNITURE_CATALOG.map(({ type }) => {
        const model = buildFurnitureParts(type);
        let vertices = 0;
        let finite = true;
        model.traverse(part => {
          const p = part.geometry?.attributes.position;
          if (!p) return;
          vertices += p.count;
          finite &&= Array.from(p.array).every(Number.isFinite);
        });
        const box = new THREE.Box3().setFromObject(model);
        return { type, vertices, finite, min: box.min.toArray(), max: box.max.toArray() };
      });
      const dining = buildFurnitureParts('diningSet');
      dining.updateMatrixWorld(true);
      const chairs = dining.children.filter(part => part.isGroup).map(chair => {
        const back = chair.children[1].getWorldPosition(new THREE.Vector3());
        return { seatZ: chair.position.z, backZ: back.z };
      });
      const fan = buildFurnitureParts('fan');
      fan.userData.type = 'fan';
      const blades = fan.getObjectByName('fanBlades');
      animatedFurniture.add(fan);
      const stopped = blades.rotation.z;
      tickFurnitureAnimations(0.1);
      const whileOff = blades.rotation.z;
      fan.userData.running = true;
      fan.userData.fanSpeed = 0.2;
      tickFurnitureAnimations(0.1);
      const slow = Math.abs(blades.rotation.z - whileOff);
      const beforeFast = blades.rotation.z;
      fan.userData.fanSpeed = 1;
      tickFurnitureAnimations(0.1);
      const fast = Math.abs(blades.rotation.z - beforeFast);
      animatedFurniture.delete(fan);
      const curtain = buildFurnitureParts('curtain');
      setCurtainOpenness(curtain, 0);
      const closed = curtain.getObjectByName('curtainLeft').scale.z;
      setCurtainOpenness(curtain, 1);
      const left = curtain.getObjectByName('curtainLeft');
      const right = curtain.getObjectByName('curtainRight');
      return { geometry, chairs, fan: { stopped, whileOff, slow, fast },
        curtain: { closed, open: left.scale.z, left: left.position.z, right: right.position.z, openness: curtain.userData.openness } };
    });
    for (const model of models.geometry) {
      assert.ok(model.vertices > 0 && model.finite, `${model.type} must have nonempty finite geometry`);
      assert.ok([...model.min, ...model.max].every(Number.isFinite), `${model.type} has finite world bounds`);
    }
    const wallAc = models.geometry.find(model => model.type === 'wallAc');
    assert.ok(wallAc.min[1] > 1.8 && wallAc.max[1] < 2.4, 'wall AC geometry sits at mounting height, not on the floor');
    assert.equal(models.chairs.length, 4);
    for (const chair of models.chairs) assert.ok(Math.abs(chair.backZ) > Math.abs(chair.seatZ), 'dining chair backs face away from the table');
    assert.equal(models.fan.stopped, models.fan.whileOff, 'stopped fan blades must stay still');
    assert.ok(models.fan.slow > 0 && models.fan.fast > models.fan.slow, 'fan animation preserves running and speed controls');
    assert.ok(models.curtain.open < models.curtain.closed && models.curtain.left < 0 && models.curtain.right > 0);
    assert.equal(models.curtain.openness, 1, 'curtain openness contract remains intact');
    assert.deepEqual(errors, []);
    console.log(`Furniture workflow: ${models.geometry.length} finite catalog models, inward dining chairs, fan/curtain animation, wall AC placement/history/persistence passed`);
  } finally {
    await context.close();
  }
}
