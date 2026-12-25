import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function loadingScreenFlow(browser, baseUrl) {
  const directory = path.join(tmpdir(), 'loading-screen');
  await mkdir(directory, { recursive: true });
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    const context = await browser.newContext({ viewport });
    let releaseLayout;
    const layoutGate = new Promise(resolve => { releaseLayout = resolve; });
    let layoutRequested;
    const requestSeen = new Promise(resolve => { layoutRequested = resolve; });
    await context.route('**/api/layout', async route => {
      if (route.request().method() === 'GET') {
        layoutRequested();
        await layoutGate;
      }
      await route.fallback();
    });
    const page = await context.newPage();
    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await Promise.race([
        requestSeen,
        page.waitForTimeout(10000).then(() => { throw new Error('Startup did not request the isolated layout'); }),
      ]);
      const loading = await page.evaluate(() => {
        const overlay = document.querySelector('#boot-loader');
        const progress = overlay;
        const rect = overlay.getBoundingClientRect();
        const points = [[1, 1], [innerWidth / 2, innerHeight / 2], [innerWidth - 2, innerHeight - 2]];
        return {
          visible: !overlay.hidden && getComputedStyle(overlay).display !== 'none',
          percent: Number(progress.getAttribute('aria-valuenow')),
          role: progress.getAttribute('role'),
          blocked: points.every(([x, y]) => overlay.contains(document.elementFromPoint(x, y))),
          fullScreen: rect.left <= 0 && rect.top <= 0 && rect.right >= innerWidth && rect.bottom >= innerHeight,
          bodyLoading: document.body.classList.contains('app-loading'),
        };
      });
      assert.equal(loading.visible, true, 'loading screen remains visible while the saved layout is pending');
      assert.equal(loading.role, 'progressbar');
      assert.ok(loading.percent >= 0 && loading.percent < 100, 'pending startup never claims completion');
      assert.equal(loading.fullScreen, true, 'loading screen covers the whole viewport');
      assert.equal(loading.blocked, true, 'the loading screen intercepts pointer hits over the scene and controls');
      assert.equal(loading.bodyLoading, true);
      const pendingFrames = await page.evaluate(async () => {
        const values = [];
        for (let i = 0; i < 12; i++) {
          await new Promise(requestAnimationFrame);
          values.push(Number(document.getElementById('boot-loader').getAttribute('aria-valuenow')));
        }
        window.loadingValues = [...values];
        new MutationObserver(() => window.loadingValues.push(Number(document.getElementById('boot-loader').getAttribute('aria-valuenow'))))
          .observe(document.getElementById('boot-loader'), { attributes: true, attributeFilter: ['aria-valuenow'] });
        return values;
      });
      assert.ok(pendingFrames.at(-1) > pendingFrames[0], 'pending animation advances gradually');
      assert.ok(pendingFrames.every(value => value <= 65), 'pending animation stays below the cap');
      const suffix = `${viewport.width}x${viewport.height}`;
      await page.screenshot({ path: path.join(directory, `loading-${suffix}.png`) });
      await page.evaluate(() => {
        const overlay = document.getElementById('boot-loader');
        // Sample the reveal mutation before the next animation frame: a later
        // visibility check can miss inherited visibility being transitioned.
        const revealObserver = new MutationObserver(() => {
          if (!overlay.hidden) return;
          const controls = [...document.querySelectorAll('.mode-btn, .view-btn, .floor-btn')]
            .filter(button => button.getClientRects().length)
            .map(button => {
              const rect = button.getBoundingClientRect();
              const style = getComputedStyle(button);
              const text = button.querySelector('.text');
              const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return {
                name: button.dataset.mode || button.dataset.view || text?.textContent || button.id,
                kind: button.classList.contains('mode-btn') ? 'mode' : button.classList.contains('view-btn') ? 'view' : 'floor',
                rect: rect.toJSON(),
                visibility: style.visibility,
                labelVisibility: text ? getComputedStyle(text).visibility : style.visibility,
                hit: hit?.id || hit?.className || null,
                reachable: rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0
                  && rect.right <= innerWidth && rect.bottom <= innerHeight && button.contains(hit),
              };
            });
          window.firstReadyControls = {
            bodyLoading: document.body.classList.contains('app-loading'),
            controls,
          };
          revealObserver.disconnect();
        });
        revealObserver.observe(overlay, { attributes: true, attributeFilter: ['hidden'] });
      });
      releaseLayout();
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const firstReady = await page.evaluate(() => window.firstReadyControls);
      assert.ok(firstReady, 'the ready controls are sampled in the loading reveal mutation');
      assert.equal(firstReady.bodyLoading, false, 'the reveal removes loading visibility in the same mutation turn');
      for (const kind of ['mode', 'view', 'floor']) {
        assert.ok(firstReady.controls.some(control => control.kind === kind), `${kind} controls are present in the first ready frame`);
      }
      assert.ok(firstReady.controls.every(control => control.visibility === 'visible'
        && control.labelVisibility === 'visible' && control.reachable),
        `all navigation controls and floor names are visible and reachable in the first ready frame: ${JSON.stringify(firstReady)}`);
      assert.equal(await page.locator('#boot-loader').getAttribute('aria-valuenow'), '100');
      assert.match(await page.locator('#boot-progress-value').textContent(), /100/);
      const values = await page.evaluate(() => window.loadingValues);
      assert.ok(values.every((value, i) => i === 0 || (value >= values[i - 1] && value - values[i - 1] <= 13)), 'progress stays monotonic without stage jumps');
      assert.equal(await page.evaluate(() => document.body.classList.contains('app-loading')), false);
      assert.equal(await page.locator('#canvas-wrap canvas').isVisible(), true, 'the ready 3D canvas is revealed');
      const rendered = await page.evaluate(async () => {
        const { renderer } = await import('/js/scene.js');
        return renderer.info.render.frame > 0 && renderer.info.render.calls > 0;
      });
      assert.equal(rendered, true, 'completion happens after rendering the loaded scene');
      await page.screenshot({ path: path.join(directory, `ready-${suffix}.png`) });
    } finally {
      releaseLayout();
      await context.close();
    }
  }
  console.log(`Loading screen checks passed at three viewports; screenshots: ${directory}`);
}
