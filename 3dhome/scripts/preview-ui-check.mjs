import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Exercise relocated controls against an isolated layout, including touch preview.
export async function previewUiFlow(browser, baseUrl, screenshotDirectory) {
  const output = screenshotDirectory || await mkdtemp(path.join(tmpdir(), '3dhome-preview-ui-'));
  await mkdir(output, { recursive: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 360, height: 740 }]) {
    const touch = viewport.width !== 1440;
    const context = await browser.newContext({ viewport, hasTouch: touch, reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const holdForCard = async selector => {
      const button = page.locator(selector);
      const card = page.locator('#device-card-dialog #control-panel');
      if (touch) {
        const session = await context.newCDPSession(page);
        const { x, y, width, height } = await button.boundingBox();
        try {
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
          await card.waitFor({ state: 'visible', timeout: 3500 });
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } finally { await session.detach(); }
      } else {
        await button.hover();
        await page.mouse.down();
        try { await card.waitFor({ state: 'visible', timeout: 3500 }); }
        finally { await page.mouse.up(); }
      }
      assert.ok(await card.isVisible(), 'releasing a held device leaves its card open');
    };
    const screenshot = name => page.screenshot({ path: path.join(output, `${viewport.width}-${name}.png`), animations: 'disabled' });
    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { entities, renderer } = await import('/js/scene.js');
        window.previewUiState = state;
        window.previewUiRenderer = renderer;
        window.previewUiGeometry = () => JSON.stringify([...entities.values()].map(object => ({
          id: object.userData.id, type: object.userData.type, kind: object.userData.kind,
          position: object.position.toArray(), scale: object.scale.toArray(), rotation: object.rotation.toArray(),
        })));
        window.previewUiBefore = window.previewUiGeometry();
      });
      const assertReachable = async selectors => {
        await page.waitForFunction(selectors => selectors.every(selector => {
          const element = document.querySelector(selector);
          if (!element) return false;
          const rect = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }), selectors, { timeout: 5000 });
        const result = await page.evaluate(selectors => selectors.map(selector => {
          const element = document.querySelector(selector), rect = element.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return { selector, reachable: element.checkVisibility() && rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && element.contains(hit) };
        }), selectors);
        assert.ok(result.every(item => item.reachable), JSON.stringify(result));
      };
      const modes = ['lighting', 'devices', 'env', 'security'];
      const shortcuts = [...modes.map(mode => `#mode-tabs [data-mode="${mode}"]`),
        '#mode-tabs > #scene-deck-toggle', '#mode-tabs > #btn-edit-toggle'];
      const checkPreviewChrome = async () => {
        await assertReachable(['#ui-stage-actions #btn-view-plan', '#ui-stage-actions #btn-view-3d', ...shortcuts,
          '#floor-switcher .floor-btn.active', '#floor-switcher .all-btn']);
        assert.equal(await page.locator('#btn-device-list, #btn-scenes-toggle, #home-panel-group, #scene-selector, #room-deck-toggle').count(), 0);
        assert.equal(await page.locator('.top-bar:visible, .title-bar:visible, #btn-settings:visible, #preview-palette-toggle:visible').count(), 0);
        assert.equal(await page.locator('#device-list-panel:visible, #device-label-overflow:visible').count(), 0);
        const navigation = await page.evaluate(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const rail = rect('#floor-rail'), views = rect('#view-switcher');
          const current = rect('#floor-switcher .floor-btn.active'), all = rect('#floor-switcher .all-btn');
          const colors = selector => getComputedStyle(document.querySelector(selector));
          return {
            topCenter: rail.bottom < innerHeight / 5 && Math.abs(rail.x + rail.width / 2 - innerWidth / 2) < 2,
            oneRow: Math.abs(current.y - all.y) < 1 && current.right <= all.left,
            transparent: ['#floor-rail', '#floor-switcher', '#floor-switcher .floor-btn.active', '#floor-switcher .all-btn']
              .every(s => colors(s).backgroundColor === 'rgba(0, 0, 0, 0)' && colors(s).backgroundImage === 'none'),
            topRight: views.bottom < innerHeight / 4 && views.x + views.width / 2 > innerWidth * .6,
            bottomEdit: rect('#btn-edit-toggle').top > innerHeight * .75 && rect('#btn-edit-toggle').left >= rect('#scene-deck-toggle').right,
          };
        });
        assert.deepEqual(navigation, { topCenter: true, oneRow: true, transparent: true, topRight: true, bottomEdit: true });
      };
      const previewGrids = new Map();
      const checkGrid = async view => {
        const grid = await page.locator('#canvas-wrap').evaluate(async wrap => {
          const style = getComputedStyle(wrap, '::before');
          // Verify the WebGL surface actually lets the background show through.
          const { renderer, renderFrame } = await import('/js/scene.js');
          renderFrame(true);
          const gl = renderer.getContext(), pixel = new Uint8Array(4);
          gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          return {
            alpha: pixel[3],
            backdrop: getComputedStyle(wrap).backgroundImage,
            shown: style.content !== 'none' && style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0,
            lines: style.backgroundImage, size: style.backgroundSize, opacity: style.opacity,
            transform: style.transform,
            pointerEvents: style.pointerEvents,
          };
        });
        assert.equal(grid.alpha, 0, `${view}: transparent canvas reveals the background`);
        assert.match(grid.backdrop, /radial-gradient\(/);
        assert.ok(grid.shown && grid.lines.includes('linear-gradient('), `${view}: grid lines are visible`);
        assert.equal(grid.transform !== 'none', view === '3d', `${view}: only the 3D grid is tilted`);
        assert.equal(grid.pointerEvents, 'none', 'grid cannot intercept model gestures');
        if (!previewGrids.has(view)) previewGrids.set(view, grid);
        else assert.deepEqual(grid, previewGrids.get(view), `${view}: editor and preview use the same grid and backdrop`);
      };
      const switchAndCheckGrid = async view => {
        await click('#btn-view-' + view);
        await page.waitForFunction(mode => window.previewUiState.viewMode === mode && !window.previewUiState.viewTweening &&
          document.getElementById('btn-view-' + mode).classList.contains('active'), view);
        await checkGrid(view);
      };
      await checkPreviewChrome();
      await checkGrid('3d');
      const palette = () => page.evaluate(() => {
        const style = getComputedStyle(document.body);
        const variables = ['--bg', '--chrome', '--surface', '--panel', '--text', '--muted', '--accent', '--ui-lit', '--ui-expanded'];
        const active = getComputedStyle(document.querySelector('#view-switcher .view-btn.active'));
        return [...variables.map(name => style.getPropertyValue(name).trim()), active.color, active.backgroundImage];
      });
      const previewPalette = await palette();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal page overflow');
      const checkEditorButtons = async () => {
        const appearance = await page.evaluate(() => {
          const active = getComputedStyle(document.getElementById('btn-edit-toggle'));
          const idle = getComputedStyle(document.getElementById('btn-save'));
          const label = getComputedStyle(document.getElementById('edit-toggle-label'));
          return {
            rounded: [active, idle].every(style => style.clipPath === 'none' && parseFloat(style.borderRadius) >= 6),
            accent: active.getPropertyValue('--accent').trim(),
            highlighted: active.backgroundColor === 'rgb(115, 228, 194)' && idle.backgroundColor !== active.backgroundColor,
            contrast: active.color === label.color && active.color !== idle.color,
          };
        });
        assert.deepEqual(appearance, { rounded: true, accent: '#73e4c2', highlighted: true, contrast: true });
      };
      const dock = page.locator('#mode-tabs');
      const buttons = dock.locator('.tab-item:visible');
      assert.equal(await buttons.count(), shortcuts.length);
      const appearance = await buttons.evaluateAll(elements => elements.map(button => {
        const style = getComputedStyle(button), icon = button.querySelector('.tab-icon');
        const { x, width, height } = button.getBoundingClientRect();
        return {
          x, width, height,
          radius: style.borderRadius, clip: style.clipPath, active: button.classList.contains('active'),
          color: icon.checkVisibility() && getComputedStyle(icon).color,
          name: button.querySelector('.tab-name').textContent.trim(),
          // Chromium serializes translucent colors as rgba(...) or color(srgb ... / alpha).
          alpha: Number(style.backgroundColor.match(/(?:,|\/)\s*([\d.]+)\)$/)?.[1] ?? 1),
        };
      }));
      assert.deepEqual(appearance.map(button => button.name), ['照明', '设备', '环境', '安防', '场景', '编辑']);
      assert.ok(appearance.every((button, i) => !i || button.x > appearance[i - 1].x), 'visible order matches keyboard order');
      assert.ok(appearance.every(button => button.width >= 44 && button.height >= 44), 'every shortcut retains a 44px touch target');
      assert.ok(appearance.every(button => Math.abs(button.width - appearance[0].width) < 1), 'six shortcuts share the dock evenly');
      if (viewport.width >= 768) {
        assert.equal(await dock.evaluate(el => getComputedStyle(el).borderRadius), '18px');
        assert.ok(appearance.every(button => button.radius === '11px' && button.clip === 'none'), 'rounded shortcut buttons');
      } else {
        for (const { name } of appearance) {
          assert.ok(name && await dock.getByRole('button', { name }).isVisible(), `icon-only shortcut retains its accessible name: ${name}`);
        }
      }
      assert.ok(appearance.every(button => button.color) && new Set(appearance.map(button => button.color)).size >= 3, 'shortcut icons keep their individual tones');
      const active = appearance.filter(button => button.active);
      assert.equal(active.length, 1);
      assert.ok(active[0].alpha > 0 && active[0].alpha < .3, 'selected shortcut uses a light tint');
      assert.equal(await page.locator('#floor-switcher .floor-btn.active .text').evaluate(el => getComputedStyle(el).color),
        'rgb(141, 232, 195)', 'active floor uses the preview accent');
      const canvas = await page.evaluate(() => {
        const rect = window.previewUiRenderer.domElement.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      assert.deepEqual(canvas, { x: 0, y: 0, ...viewport }, 'UI does not resize or offset the 3D canvas');
      const checkFaces = async (selector, style) => {
        // A spatial pile is a reveal button, not a device or a named collection.
        const labels = page.locator('#labels ' + selector + ':not(.smart-label-pile):visible');
        await labels.locator(`.label-face[data-style="${style}"]`).first().waitFor({ timeout: 5000 });
        const faces = await labels.evaluateAll(nodes => nodes.map(node => {
          const face = node.querySelector(':scope > .label-face');
          return { id: node.dataset.id, style: face?.dataset.style, visible: face?.checkVisibility({ visibilityProperty: true }),
            name: face?.querySelector('.name')?.textContent, value: face?.querySelector('.value')?.textContent };
        }));
        assert.ok(faces.length && faces.every(f => f.style === style && f.visible && f.name && f.value),
          `3D ${selector} uses ${style}: ${JSON.stringify(faces)}`);
      };
      await checkFaces('.device-label[data-kind=device]', 'smart');
      await checkFaces('.device-label.cluster', 'smart');
      await screenshot('preview');
      await click('#scene-deck-toggle');
      await page.locator('#scene-deck').waitFor({ state: 'visible' });
      await page.locator('#room-deck').waitFor({ state: 'hidden' });
      await assertReachable(['#scene-deck-close']);
      await click('#scene-deck-close');
      await page.locator('#scene-deck').waitFor({ state: 'hidden' });
      if (viewport.width >= 1024) await page.locator('#room-deck').waitFor({ state: 'visible' });
      const checkSpacing = async style => {
        const overlaps = await page.locator('#labels .device-label:visible').evaluateAll(labels => {
          const rects = labels.map(el => el.getBoundingClientRect());
          const pairs = [];
          for (const [i, a] of rects.entries()) for (let j = i + 1; j < rects.length; j++) {
            const b = rects[j];
            if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top)
              pairs.push([labels[i].title, labels[j].title]);
          }
          return pairs;
        });
        assert.deepEqual(overlaps, [], style + ' 3D labels on ' + viewport.width + 'px preview');
      };
      await checkSpacing('smart');
      const living = '#labels .device-label.cluster[aria-label^="客厅，"]';
      const collectionPanel = page.locator('#device-card-dialog[open] #collection-control-panel');
      const members = page.locator('#labels .device-label.expanded-light');
      const openLiving = async () => {
        await click(living);
        await collectionPanel.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await collectionPanel.getAttribute('data-card-id'), await page.getAttribute(living, 'data-id'));
        if (viewport.width <= 520) {
          await screenshot('collection-card');
          await click('#collection-card-close');
          await collectionPanel.waitFor({ state: 'hidden' });
        }
        assert.equal(await page.getAttribute(living, 'aria-expanded'), 'true');
        await members.first().waitFor();
      };
      const collapseLiving = async () => {
        await click(living);
        await collectionPanel.waitFor({ state: 'hidden' });
        await members.first().waitFor({ state: 'hidden' });
      };
      await openLiving();
      await checkFaces('.device-label.cluster.expanded', 'smart');
      await checkFaces('.device-label.expanded-light', 'smart');
      await checkSpacing('expanded smart');
      await screenshot('expanded');
      await collapseLiving();
      await click('#scene-tags-toggle');
      await page.locator('#labels').waitFor({ state: 'hidden' });
      if (viewport.width >= 1024) {
        const tile = '.room-tile[data-device="lr-main"]';
        await assertReachable([tile, '#room-deck-handle']);
        assert.equal(await page.locator('#room-deck .room-details').count(), 0, 'device cards have no separate details icon');
        // A nonzero visibility transition on boot can leave the cards painted
        // without their text until the first pointer action in reduced motion.
        assert.equal(await page.locator(tile + ' span').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
        const testPower = async on => {
          await page.waitForFunction(on => {
            const light = window.previewUiState.devices.find(d => d.id === 'lr-main');
            return light.on === on && document.querySelector('.room-tile[data-device="lr-main"]').getAttribute('aria-pressed') === String(on);
          }, on, { timeout: 3500 });
        };
        await click(tile);
        await testPower(true);
        assert.equal(await page.locator(tile + ' small').evaluate(el => getComputedStyle(el).color), 'rgb(141, 232, 195)', 'on-state uses the mint accent');
        await click(tile);
        await testPower(false);
        const projection = () => page.evaluate(async () => {
          const { perspCamera, orbit } = await import('/js/scene.js');
          // OrbitControls normalizes and rescales the target during update().
          const coordinates = vector => vector.toArray().map(value => Number(value.toFixed(10)));
          return { offset: !!perspCamera.view?.enabled, target: coordinates(orbit.target), position: coordinates(perspCamera.position) };
        });
        const original = await projection();
        assert.equal(original.offset, true);
        await click('#room-deck-handle');
        await page.locator('#room-deck').waitFor({ state: 'hidden' });
        assert.deepEqual(await projection(), { ...original, offset: false });
        await click('#room-deck-handle');
        await page.locator('#room-deck').waitFor({ state: 'visible' });
        assert.deepEqual(await projection(), original);
        assert.ok(await page.locator('#labels').isHidden(), 'hold the tile while scene markers are disabled');
        await holdForCard(tile);
        assert.equal(await page.evaluate(() => window.previewUiState.selectedDeviceId), 'lr-main');
        assert.equal(await page.isChecked('#toggle-power'), false, 'opening details leaves the light off');
        await screenshot('deck-control');
        await click('#panel-close');
        await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
        await testPower(false);
        await click('#mode-tabs [data-mode="env"]');
        await click('.room-tile[data-device="temp-lr"]');
        await page.locator('#control-panel').waitFor({ state: 'visible' });
        assert.equal(await page.evaluate(() => window.previewUiState.selectedDeviceId), 'temp-lr');
        await click('#panel-close');
        await click('#mode-tabs [data-mode="lighting"]');
      } else {
        assert.equal(await page.locator('#room-deck').isVisible(), false);
        await assertReachable(['#room-deck-handle']);
        await click('#room-deck-handle');
        await assertReachable(['#room-deck-close', '#room-deck-dialog .room-tile[data-device="lr-main"]']);
        await screenshot('deck-fullscreen');
        await click('#room-deck-close');
        await page.locator('#room-deck').waitFor({ state: 'hidden' });
      }
      await click('#scene-tags-toggle');
      await page.locator('#labels').waitFor({ state: 'visible' });

      const styles = ['smart', 'pill', 'tile', 'bubble', 'edge', 'split', 'leader', 'badge', 'scale', 'bare'];
      const styleMenu = page.locator('#label-style-menu');
      const chosenStyle = () => styleMenu.locator('[data-label-style][aria-checked="true"]').getAttribute('data-label-style');
      const openStyles = async () => {
        await click('#label-style-toggle');
        await styleMenu.waitFor({ state: 'visible' });
        assert.equal(await page.getAttribute('#label-style-toggle', 'aria-expanded'), 'true');
      };
      await assertReachable(['#scene-tags-toggle', '#label-style-toggle']);
      await openStyles();
      const previews = await styleMenu.locator('[data-label-style]').evaluateAll(options => options.map(option => {
        const sample = option.querySelector('.label-face');
        return sample?.checkVisibility({ visibilityProperty: true }) && sample.dataset.style === option.dataset.labelStyle
          ? sample.dataset.style : null;
      }));
      assert.deepEqual(previews, styles, 'each option previews its own label, in the requested order');
      assert.equal(await chosenStyle(), 'smart', 'a new SQLite profile starts with smart labels');
      assert.equal(await styleMenu.locator('[data-label-style]').first().getAttribute('aria-label'), '11 智能微标');
      const menuBox = await styleMenu.boundingBox(), dockBox = await dock.boundingBox();
      assert.ok(menuBox.y + menuBox.height <= dockBox.y || menuBox.x >= dockBox.x + dockBox.width,
        'the tenth style must remain clear of the bottom toolbar: ' + JSON.stringify({ viewport, menuBox, dockBox }));
      await screenshot('label-styles');
      await page.keyboard.press('Escape');
      await styleMenu.waitFor({ state: 'hidden' });
      assert.equal(await page.getAttribute('#label-style-toggle', 'aria-expanded'), 'false');
      if (!touch) {
        await page.keyboard.press('ArrowDown');
        assert.equal(await styleMenu.locator(':focus').getAttribute('data-label-style'), 'smart');
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
        await checkFaces('.device-label', 'bare');
        await openStyles();
        await click('#ui-device-count');
        assert.ok(await styleMenu.isHidden(), 'outside press dismisses the menu');
        await page.locator('#home-hub').waitFor({ state: 'visible' });
        await page.keyboard.press('Escape');
        await page.locator('#home-hub').waitFor({ state: 'hidden' });
      }
      await click('#scene-tags-toggle');
      await page.locator('#labels').waitFor({ state: 'hidden' });
      // A style choice restores hidden labels. The last option must also work on a small touch screen.
      for (const style of !touch || viewport.width === 390 ? styles : ['pill', 'smart', 'bare']) {
        await openStyles();
        const option = `#label-style-menu [data-label-style="${style}"]`;
        await page.locator(option).scrollIntoViewIfNeeded();
        await assertReachable([option]);
        await click(option);
        await styleMenu.waitFor({ state: 'hidden' });
        await checkFaces('.device-label', style);
        assert.equal(await page.getAttribute('#scene-tags-toggle', 'aria-pressed'), 'true');
        if (viewport.width === 390) await checkSpacing(style);
        if (!touch || viewport.width === 390) await screenshot('label-' + style);
        if (!touch && ['leader', 'badge'].includes(style)) {
          await openLiving();
          await checkFaces('.device-label.expanded-light', style);
          await assertReachable(['#labels .cluster.expanded', '#labels .collection-label-controls:not([hidden]) .collection-label-actions button']);
          await screenshot('expanded-' + style);
          await collapseLiving();
        }
      }
      await screenshot('bare-labels');

      await page.evaluate(async () => {
        const { openDeviceList } = await import('/js/device-list.js');
        openDeviceList();
        openDeviceList({ scope: 'scenes' });
        await new Promise(requestAnimationFrame);
      });
      await checkPreviewChrome();
      const device = await page.evaluate(() => {
        for (const label of document.querySelectorAll('#labels .device-label:not(.cluster)')) {
          const dev = window.previewUiState.devices.find(item => item.id === label.dataset.id);
          const r = label.getBoundingClientRect();
          if (dev?.type === 'light' && !dev.entityId && label.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
            return { id: dev.id, on: !!dev.on };
          }
        }
      });
      assert.ok(device, 'an individual light is reachable via its label');
      await holdForCard(`#labels .device-label[data-id="${device.id}"]`);
      assert.equal(await page.evaluate(() => window.previewUiState.selectedDeviceId), device.id);
      assert.equal(await page.isChecked('#toggle-power'), device.on, 'opening the label card leaves power unchanged');
      assert.equal(await page.locator('#device-list-back:visible').count(), 0);
      await assertReachable(['#panel-close']);
      if (viewport.width < 768) {
        const panel = await page.locator('#panel-dock').boundingBox();
        assert.equal(Math.round(panel.width), viewport.width - 16, 'phone sheet uses the available width');
      }
      await click('#power-row .switch');
      assert.equal(await page.evaluate(id => !!window.previewUiState.devices.find(item => item.id === id).on, device.id), !device.on, 'original local device control still works');
      await click('#power-row .switch');
      assert.equal(await page.isChecked('#toggle-power'), device.on, 'the second tap restores the original light state');
      await screenshot('control');
      await page.keyboard.press('Escape');
      await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
      await checkPreviewChrome();

      for (const mode of [...modes].reverse()) {
        await click(`#mode-tabs [data-mode="${mode}"]`);
        assert.equal(await page.evaluate(() => window.previewUiState.currentMode), mode);
      }
      await switchAndCheckGrid('plan');
      await page.locator('#label-style-toggle').waitFor({ state: 'hidden' });
      assert.ok(await styleMenu.isHidden());
      await switchAndCheckGrid('3d');
      await checkFaces('.device-label', 'bare');
      if (viewport.width >= 768) {
        for (let cycle = 0; cycle < 2; cycle++) {
          await click('#mode-tabs > #btn-edit-toggle');
          await page.waitForFunction(() => window.previewUiState.editMode);
          await checkGrid('3d');
          assert.equal(await page.locator('#room-deck').isVisible(), false);
          assert.ok(await page.locator('#room-deck-handle').isHidden());
          assert.ok(await page.locator('#label-style-toggle').isHidden() && await styleMenu.isHidden());
          if (viewport.width < 960) await click('#editor-inspector-toggle[aria-expanded=false]');
          await assertReachable(['#editor-view #btn-view-plan', '#editor-view #btn-view-3d', '#editor-bottom-actions #btn-settings',
            '#editor-topbar #btn-edit-toggle', '#editor-inspector-header #preview-palette-toggle']);
          await checkEditorButtons();
          assert.deepEqual(await palette(), [...previewPalette.slice(0, -2), 'rgb(115, 228, 194)', 'none'],
            'only the editor navigation changes the selected view style');
          if (!cycle) {
            await screenshot('editor');
            await switchAndCheckGrid('plan');
            await screenshot('editor-plan');
            await switchAndCheckGrid('3d');
            await click('#btn-settings');
            await page.locator('#editor-settings-dialog #settings-panel').waitFor({ state: 'visible' });
            await assertReachable(['#settings-close', '#btn-ha-save']);
            await screenshot('settings');
            await click('#settings-close');
            await page.locator('#editor-settings-dialog').waitFor({ state: 'hidden' });
          }
          await click('#editor-topbar #btn-edit-toggle');
          await page.waitForFunction(() => !window.previewUiState.editMode);
          await checkPreviewChrome();
          await checkGrid('3d');
          assert.deepEqual(await palette(), previewPalette, 'leaving edit restores the preview button style');
        }
      }
      assert.equal(await page.evaluate(() => window.previewUiGeometry()), await page.evaluate(() => window.previewUiBefore), 'UI navigation does not alter model transforms');
      assert.ok(await page.evaluate(() => window.previewUiRenderer.info.render.triangles > 0), '3D remains rendered after navigation');
      if (!touch) {
        const reloadStyle = async style => {
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
          await checkFaces('.device-label', style);
          await openStyles();
          assert.equal(await chosenStyle(), style, 'the selected label style survives reload');
        };
        await reloadStyle('bare');
        for (const style of ['pill', 'smart']) {
          // An explicitly selected former default must not be treated as a missing preference.
          await page.keyboard.press('Home');
          if (style === 'pill') await page.keyboard.press('ArrowDown');
          assert.equal(await styleMenu.locator(':focus').getAttribute('data-label-style'), style);
          const saved = page.waitForResponse(r => r.url().endsWith('/api/preferences') &&
            r.request().method() === 'PUT' && r.request().postDataJSON().labelStyle === style);
          await page.keyboard.press('Enter');
          assert.ok((await saved).ok(), 'selected style is persisted');
          await styleMenu.waitFor({ state: 'hidden' });
          await checkFaces('.device-label', style);
          await reloadStyle(style);
        }
      }
      assert.deepEqual(errors, []);
      console.log(`Preview UI ${viewport.width}x${viewport.height}: six shortcuts, 3D label styles, press controls, keyboard, layout isolation and canvas passed`);
    } finally { await context.close(); }
  }
  console.log(`Preview UI screenshots: ${output}`);
}
