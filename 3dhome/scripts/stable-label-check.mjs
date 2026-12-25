import assert from 'node:assert/strict';

async function waitForStableSlots(page) {
  await page.evaluate(async () => {
    const deadline = performance.now() + 15000;
    let last = '', stable = 0;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const elements = [...document.querySelectorAll('.device-label.expanded-light')];
      const signature = elements.map(el => [el.dataset.id, el.style.visibility, el.style.translate].join(':')).join('|');
      if (signature && signature === last && elements.every(el => !el.getAnimations().length)) {
        if (++stable >= 4) return;
      } else stable = 0;
      last = signature;
    }
    throw new Error('member slots failed to settle');
  });
}

export async function stableLabelFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'no-preference' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const THREE = await import('three');
        const { state } = await import('/js/state.js');
        const { camera } = await import('/js/scene.js');
        const { defaultWallHeight } = await import('/js/floor-height.js');
        const { refreshDeviceViews } = await import('/js/device-state.js');
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(0, 0.1), camera);
        const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -defaultWallHeight(state)), new THREE.Vector3());
        state.deviceCollections = [{ id: 'stable-group', layerId: 'lighting', name: 'Stable', x: p.x, y: 1.2, z: p.z }];
        state.devices = Array.from({ length: 7 }, (_, i) => ({
          id: `stable-${i}`, type: 'light', layerId: 'lighting', collectionId: i < 6 ? 'stable-group' : null,
          name: `Stable ${i}`, room: 'Stable', x: p.x + i * 0.03, y: 1.2, z: p.z,
          on: false, brightness: 50, kelvin: 4000,
        }));
        state.expandedCollectionId = null;
        refreshDeviceViews({ rebuildLabels: true, save: false });
      });
      const group = page.locator('.device-label[data-id="stable-group"]');
      await group.focus();
      await page.keyboard.press('Enter');
      await page.locator('#device-card-dialog[open] #collection-control-panel').waitFor();
      if (viewport.width <= 520) await page.locator('#collection-card-close').click();
      await waitForStableSlots(page);
      assert.equal(await page.locator('.device-label[data-id="stable-6"]').count(), 0, 'expanded collection hides unrelated labels');

      // The camera traverses both sides of the viewport center. Pairwise offsets
      // must remain fixed even when the entire member cloud shifts at an edge.
      const result = await page.evaluate(async () => {
        const THREE = await import('three');
        const { state } = await import('/js/state.js');
        const { camera, orbit, wrap, requestRender } = await import('/js/scene.js');
        const { defaultWallHeight } = await import('/js/floor-height.js');
        const { projectLabels } = await import('/js/overlays.js');
        const { refreshDeviceViews } = await import('/js/device-state.js');
        const originalTarget = orbit.target.clone();
        const originalOffset = camera.position.clone().sub(originalTarget);
        const nodes = new Map([...document.querySelectorAll('.expanded-light')].map(el => [el.dataset.id, el]));
        const read = () => {
          const rect = wrap.getBoundingClientRect();
          const group = state.deviceCollections[0];
          const projected = new THREE.Vector3(group.x, defaultWallHeight(state), group.z).project(camera);
          const anchor = document.querySelector('.device-label[data-id="stable-group"]').getBoundingClientRect();
          return {
            anchorError: Math.hypot(anchor.x + anchor.width / 2 - rect.x - (projected.x * 0.5 + 0.5) * rect.width,
              anchor.y + anchor.height / 2 - rect.y - (-projected.y * 0.5 + 0.5) * rect.height),
            anchorX: projected.x,
            members: [...document.querySelectorAll('.expanded-light')].filter(el => getComputedStyle(el).visibility !== 'hidden').map(el => {
              const box = el.getBoundingClientRect();
              const leader = document.querySelector(`.device-label-leader[data-id="${el.dataset.id}"]`);
              return { id: el.dataset.id, x: box.x + box.width / 2, y: box.y + box.height / 2,
                leaderError: Math.hypot(parseFloat(leader.style.left) + rect.x - box.x - box.width / 2,
                  parseFloat(leader.style.top) + rect.y - box.y - box.height / 2) };
            }),
          };
        };
        const frames = [];
        let sameNodes = true;
        for (let i = 0; i < 30; i += 1) {
          await new Promise(requestAnimationFrame);
          const angle = -0.55 + i / 29 * 1.1;
          const offset = originalOffset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
          const right = new THREE.Vector3().crossVectors(camera.getWorldDirection(new THREE.Vector3()), camera.up).normalize();
          orbit.target.copy(originalTarget).addScaledVector(right, (i / 29 - 0.5) * originalOffset.length() * 0.35);
          camera.position.copy(orbit.target).add(offset);
          orbit.update();
          camera.updateMatrixWorld();
          if (i === 15) {
            state.devices[0].on = true;
            refreshDeviceViews({ rebuildLabels: true, save: false });
            sameNodes = [...nodes].every(([id, node]) => document.querySelector(`.expanded-light[data-id="${id}"]`) === node);
          }
          projectLabels();
          requestRender();
          frames.push(read());
        }
        window.readStableLabels = read;
        return { frames, sameNodes };
      });
      assert.ok(result.sameNodes, 'state refresh preserves member DOM identity');
      assert.ok(result.frames.some(frame => frame.anchorX < 0) && result.frames.some(frame => frame.anchorX > 0), 'fixture crosses screen center');
      const initial = result.frames[0].members;
      assert.ok(initial.length >= 2, 'fixture exposes multiple members');
      for (const frame of result.frames) {
        assert.ok(frame.anchorError < .1, `parent stays on its projection during rotation and pan: ${frame.anchorError}px`);
        assert.deepEqual(frame.members.map(item => item.id), initial.map(item => item.id), 'rotation keeps the visible member set stable');
        for (let i = 0; i < frame.members.length; i += 1) {
          const member = frame.members[i];
          assert.ok(member.leaderError < 0.1, 'leader starts at the current member label');
          assert.ok(Math.abs((member.x - frame.members[0].x) - (initial[i].x - initial[0].x)) < 0.5
            && Math.abs((member.y - frame.members[0].y) - (initial[i].y - initial[0].y)) < 0.5,
          `member ${member.id} keeps its slot during camera motion`);
        }
      }
      await waitForStableSlots(page);
      assert.ok((await page.evaluate(() => window.readStableLabels())).anchorError < .1, 'parent stays fixed as children settle');
      const boxes = await page.locator('.expanded-light').evaluateAll(els => els.filter(el => getComputedStyle(el).visibility !== 'hidden')
        .map(el => el.getBoundingClientRect().toJSON()));
      for (let i = 0; i < boxes.length; i += 1) {
        for (const b of boxes.slice(i + 1)) {
          const a = boxes[i];
          assert.ok(!(a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y), 'settled members avoid each other');
        }
      }
      assert.equal(await group.getAttribute('aria-expanded'), 'true', 'camera movement does not collapse the collection');
      await group.focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(700);
      assert.equal(await page.locator('.expanded-light').count(), 0, 'members disappear after closing');
      assert.equal(await page.locator('.device-label[data-id="stable-6"]').count(), 1, 'closing restores other labels');
      assert.deepEqual(errors, []);
      console.log(`Stable labels ${viewport.width}x${viewport.height}: fixed anchor, rigid member motion, stable DOM, leaders and settling passed`);
    } finally {
      await context.close();
    }
  }
}
