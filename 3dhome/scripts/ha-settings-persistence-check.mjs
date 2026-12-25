import assert from 'node:assert/strict';
import { LayoutStore } from '../server/database.mjs';

export async function haSettingsPersistenceFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(() => {
    window.haStorageAccesses = [];
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function (key, ...args) {
        if (key === '3dhome-settings-v1' || key === '3dhome-ha-token') window.haStorageAccesses.push(method);
        return original.call(this, key, ...args);
      };
    }
  });
  const page = await context.newPage();
  const store = new LayoutStore(':memory:');
  const fixture = { haUrl: 'http://ha.example.invalid:8123', autoConnect: false, token: 'isolated-test-credential' };
  store.saveSettings(fixture);
  let offline = false, socketCount = 0;
  const writes = [];
  await page.routeWebSocket('**/*', () => { socketCount += 1; });
  await page.route('**/api/settings', route => {
    if (offline) return route.fulfill({ status: 503, json: {} });
    if (route.request().method() === 'GET') return route.fulfill({ json: store.loadSettings() });
    const data = route.request().postDataJSON();
    writes.push(data.autoConnect);
    return route.fulfill({ json: store.saveSettings(data) });
  });
  async function checkNoBrowserStorage() {
    assert.deepEqual(await page.evaluate(() => window.haStorageAccesses), [], 'HA settings never touch browser storage');
  }
  const saved = () => page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '已保存到服务端');
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#mode-tabs #btn-edit-toggle').click();
    await page.locator('#editor-bottom-actions #btn-settings').waitFor({ state: 'visible' });
    // Catalog callers can still open the settings dialog directly in the editor.
    await page.evaluate(async () => (await import('/js/utils.js')).openExclusivePanel('settings-panel'));
    await page.locator('#editor-settings-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ha-url').inputValue(), fixture.haUrl);
    assert.equal(await page.locator('#ha-token').evaluate((input, expected) => input.value === expected, fixture.token), true,
      'alternate settings entry is hydrated before its first save');
    assert.deepEqual(writes, [], 'opening settings does not write to SQLite');
    await page.locator('#ha-token').fill('');
    await page.locator('#btn-ha-save').click();
    await saved();
    assert.equal(store.loadSettings().token === fixture.token, true, 'blank field preserves the stored credential');
    offline = true;
    const updatedToken = 'isolated-updated-credential';
    await page.locator('#ha-token').fill(updatedToken);
    await page.locator('#btn-ha-save').click();
    await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '保存失败，可重试');
    assert.equal(await page.locator('#btn-ha-save').isEnabled(), true);
    assert.equal(store.loadSettings().token === fixture.token, true);
    await checkNoBrowserStorage();
    offline = false;
    await page.locator('#btn-ha-save').click();
    await saved();
    assert.equal(store.loadSettings().token === updatedToken, true);
    await checkNoBrowserStorage();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#mode-tabs #btn-edit-toggle').click();
    await page.locator('#editor-bottom-actions #btn-settings').click();
    await page.locator('#editor-settings-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ha-url').inputValue(), fixture.haUrl);
    assert.equal(await page.locator('#ha-token').evaluate((input, expected) => input.value === expected, updatedToken), true,
      'editor settings entry restores the retried save from SQLite');
    assert.equal(socketCount, 0, 'disabled auto-connect does not contact HA');
    await page.evaluate(() => {
      const button = document.getElementById('btn-ha-connect');
      button.click();
      button.click();
    });
    await saved();
    assert.deepEqual(writes, [false, false, true, false], 'connect and disconnect save in order');
    assert.equal(store.loadSettings().autoConnect, false);
    store.saveSettings({ ...fixture, autoConnect: true });
    const draft = await page.evaluate(async () => {
      const panel = await import('/js/devices-panel.js');
      const loading = panel.hydrateSettingsFromSqlite();
      const input = document.getElementById('ha-url');
      input.value = 'http://draft.example.invalid';
      input.dispatchEvent(new Event('input'));
      await loading;
      return { url: input.value, status: panel.ha.status };
    });
    assert.deepEqual(draft, { url: 'http://draft.example.invalid', status: 'disconnected' },
      'late settings response cannot overwrite a draft or connect an older configuration');
    await checkNoBrowserStorage();
    console.log('HA settings: SQLite only, blank credential, retry, reload and connection preferences passed');
  } finally {
    await context.close();
    store.close();
  }
}
