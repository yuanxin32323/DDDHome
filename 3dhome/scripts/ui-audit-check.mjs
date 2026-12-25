import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { clickEditor, tapEditor } from './editor-ui-helpers.mjs';
import { assertFloorHeightControlsReachable } from './floor-height-check.mjs';

// Screenshots supplement the behavioral flows; fixtures never use business SQLite or HA.
export async function uiAuditFlow(browser, baseUrl) {
  const outputArg = process.argv.find(arg => arg.startsWith('--ui-output='));
  const output = path.resolve(outputArg?.slice('--ui-output='.length) || `docs/verification/tablet-ui-audit-${Date.now()}`);
  await mkdir(output, { recursive: true });
  const shots = [], failures = [];
  const profileArg = process.argv.find(arg => arg.startsWith('--ui-profile='))?.slice('--ui-profile='.length);
  const profiles = [
    { width: 1024, height: 768, touch: true },
    { width: 1280, height: 800, touch: true },
    { width: 768, height: 1024, touch: true },
    { width: 1440, height: 900, touch: false },
    { width: 844, height: 390, touch: true, compact: true },
    { width: 390, height: 844, touch: true, compact: true },
  ].filter(profile => !profileArg || `${profile.width}x${profile.height}-${profile.touch ? 'touch' : 'mouse'}` === profileArg);
  assert.ok(profiles.length, `Unknown UI profile: ${profileArg}`);
  for (const profile of profiles) {
    const key = `${profile.width}x${profile.height}-${profile.touch ? 'touch' : 'mouse'}`;
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Observe the private floor transition without advancing it or changing
    // production behavior. Edit mode can re-enable orbit before it settles.
    await page.route('**/js/floors.js', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nexport function __uiAuditFloorTransitionActive() { return floorTween !== null || pendingPlanFloor !== null || planFadeTimer !== null; }\n` });
    });
    const tap = selector => profile.touch ? tapEditor(page, selector) : clickEditor(page, selector);
    const shot = async (id, title, target = '') => {
      if (target) await page.locator(target).first().waitFor({ state: 'visible' });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { orbit } = await import('/js/scene.js');
        const { __uiAuditFloorTransitionActive } = await import('/js/floors.js');
        window.__uiAuditSceneReady = () => !state.viewTweening && orbit.enabled && !__uiAuditFloorTransitionActive();
      });
      await page.waitForFunction(() => window.__uiAuditSceneReady());
      await page.waitForTimeout(100);
      const file = `${key}-${id}.png`;
      await page.screenshot({ path: path.join(output, file) });
      const metrics = await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { home, camera, orbit, floorsGroup, wallsGroup, furnitureGroup } = await import('/js/scene.js');
        const visible = el => el.checkVisibility() && el.getBoundingClientRect().width > 0;
        const within = rect => rect.left >= -.5 && rect.top >= -.5 && rect.right <= innerWidth + .5 && rect.bottom <= innerHeight + .5;
        const surfaces = [...document.querySelectorAll('#editor-topbar,#edit-toolbar,#panel-dock,.entity-picker-dialog[open],#floor-height-dialog[open],#modal-overlay:not(.hidden) .modal')]
          .filter(visible).map(el => ({ id: el.id || el.className, rect: el.getBoundingClientRect().toJSON(), inViewport: within(el.getBoundingClientRect()) }));
        const overflow = [...document.querySelectorAll('#panel-dock .panel-header,#panel-dock .panel-body,#panel-dock .field,.entity-picker-dialog[open],.floor-scene-row')]
          .filter(visible).filter(el => el.scrollWidth > el.clientWidth + 2)
          .map(el => ({ id: el.id, className: el.className, client: el.clientWidth, scroll: el.scrollWidth }));
        const targets = [...document.querySelectorAll('#editor-topbar button,#editor-topbar summary,#edit-toolbar button,#editor-more-menu > summary,.mode-btn,.view-btn,.floor-btn,#btn-edit-toggle,#btn-settings,#selection-actions button,#drawing-actions button,.panel-header button,.panel-footer button,.field-error button,.entity-picker-dialog button,#floor-height-dialog button,#modal-overlay .modal-actions button,.floor-scene-drag,.floor-scene-delete,.floor-sort-handle,.panel input[type=range],.panel .switch')]
          .filter(visible).map(el => ({ id: el.id || el.className || el.dataset.action, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }));
        const scene = {
          editMode: state.editMode, showAllFloors: state.showAllFloors, activeFloorId: state.activeFloorId,
          stacked: home.children.filter(child => child.userData?.isStackedFloor).map(child => ({
            id: child.userData.floorId, y: child.position.y, visible: child.visible, opacity: child.userData.animOpacity,
          })),
          liveVisible: [floorsGroup, wallsGroup, furnitureGroup].map(group => group.visible),
          camera: camera.position.toArray(), target: orbit.target.toArray(),
        };
        return { pageOverflow: document.documentElement.scrollWidth > innerWidth + 1, surfaces, overflow, targets, scene };
      });
      shots.push({ profile: key, id, title, file, target, metrics });
      if (metrics.pageOverflow || metrics.surfaces.some(surface => !surface.inViewport) || metrics.overflow.length) failures.push({ profile: key, id, kind: 'layout', metrics });
      const small = metrics.targets.filter(t => t.width < 43.5 || t.height < 43.5);
      if (small.length) failures.push({ profile: key, id, kind: 'touch-target', small });
      if (metrics.scene.editMode && !metrics.scene.showAllFloors && metrics.scene.stacked.length) {
        failures.push({ profile: key, id, kind: 'floor-state', scene: metrics.scene });
      }
      console.log(`UI capture ${key}: ${title}`);
    };
    const closePanels = () => page.evaluate(async () => {
      const { hidePanel } = await import('/js/utils.js');
      for (const el of document.querySelectorAll('.panel:not(.hidden)')) hidePanel(el.id);
    });
    const selectModel = async (kind, type) => {
      await page.evaluate(async ({ kind, type }) => {
        const { entities } = await import('/js/scene.js');
        const { setEditorWorkspace } = await import('/js/editor-menu.js');
        const { setEditorLayer, setTool, selectEntity } = await import('/js/editor.js');
        setEditorWorkspace('layout'); setTool('select'); setEditorLayer('layout');
        const obj = [...entities.values()].find(item => item.userData.kind === kind && (!type || item.userData.type === type));
        if (!obj) throw new Error(`Missing audit model ${kind}/${type}`);
        selectEntity(obj);
      }, { kind, type });
    };
    const mockStatus = connected => page.evaluate(async connected => {
      const { ha } = await import('/js/devices-panel.js');
      ha.ready = connected; ha._setStatus(connected ? 'connected' : 'disconnected');
    }, connected);
    try {
      const response = await page.goto(baseUrl, { waitUntil: 'networkidle' });
      assert.equal(response.status(), 200);
      await page.locator('#scene').waitFor({ state: 'visible' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await shot('01-preview-local', '预览首页 · 本地模拟');
      await page.evaluate(async () => {
        const { serializeLayout, applyLayout } = await import('/js/floors.js');
        const { ha } = await import('/js/devices-panel.js');
        const fixture = serializeLayout();
        const floor = fixture.floors[0];
        floor.name = '一层 · 客厅与主卧';
        floor.doors.push({ id: 'audit-door', name: '入户门', x: -3.5, z: 2.6, rotY: 0, width: .9, height: 2.1, wallId: floor.walls[0].id });
        floor.windows.push({ id: 'audit-window', name: '客厅窗户', x: 1.3, z: 2.6, rotY: 0, width: 1.2, height: 1, sillHeight: .8, wallId: floor.walls[0].id });
        floor.furniture.push({ id: 'audit-ac', name: '靠窗壁挂空调', type: 'wallAc', x: 3.8, y: 1.8, z: -.7, rotY: Math.PI / 2, entityId: 'climate.audit_ac' });
        floor.furniture.find(item => item.type === 'fan').entityId = 'fan.audit_fan';
        floor.furniture.find(item => item.type === 'curtain').entityId = 'cover.audit_curtain';
        const longDeviceName = '客厅测试灯 0 · 靠窗阅读照明的超长中文设备名称';
        floor.devices[0].name = longDeviceName;
        floor.devices[0].entityId = 'light.audit_00';
        floor.devices.push(
          { id: 'audit-switch', name: '插座', type: 'switch', layerId: 'devices', x: 1, y: 1, z: 1, entityId: 'switch.audit_socket', on: false },
          { id: 'audit-scene', name: '晚间场景', type: 'scene', layerId: 'devices', x: 2, y: 1, z: 1, entityId: 'scene.audit_evening' },
          { id: 'audit-cover', name: '窗帘控制点', type: 'cover', layerId: 'curtains', x: -2, y: 1, z: -3, entityId: 'cover.audit_curtain' },
          { id: 'audit-fan-device', name: '风扇控制点', type: 'fan', layerId: 'devices', x: 3, y: 1, z: 1, entityId: 'fan.audit_fan' });
        floor.sceneTags = [{ id: 'audit-evening-tag', name: '晚间阅读与客厅照明的长名称场景', entityId: 'scene.audit_evening' }, { id: 'audit-sleep-tag', name: '睡前准备', entityId: 'script.audit_sleep' }];
        fixture.floors.push({ ...structuredClone(floor), id: 'audit-second', name: '二层 · 超长中文名称的卧室及书房楼层' });
        applyLayout(fixture);
        const entities = [
          ...Array.from({ length: 60 }, (_, i) => ({ entity_id: `light.audit_${String(i).padStart(2, '0')}`, state: i % 2 ? 'off' : 'on', attributes: { friendly_name: i === 0 ? longDeviceName : `客厅测试灯 ${i}`, brightness: 160, color_temp_kelvin: 4000, supported_color_modes: ['color_temp'], min_color_temp_kelvin: 2700, max_color_temp_kelvin: 6500 } })),
          { entity_id: 'fan.audit_fan', state: 'on', attributes: { friendly_name: '客厅智能落地风扇', percentage: 50, supported_features: 1 } },
          { entity_id: 'cover.audit_curtain', state: 'open', attributes: { friendly_name: '客厅电动窗帘', current_position: 45, supported_features: 15 } },
          { entity_id: 'climate.audit_ac', state: 'cool', attributes: { friendly_name: '客厅智能壁挂空调', temperature: 24, min_temp: 16, max_temp: 30, target_temp_step: .5, temperature_unit: '°C', supported_features: 1, hvac_modes: ['off', 'cool', 'heat', 'auto'] } },
          { entity_id: 'switch.audit_socket', state: 'off', attributes: { friendly_name: '客厅插座' } },
          { entity_id: 'scene.audit_evening', state: 'unknown', attributes: { friendly_name: '晚间阅读模式' } },
          { entity_id: 'script.audit_sleep', state: 'off', attributes: { friendly_name: '睡前准备脚本' } },
          { entity_id: 'sensor.audit_temperature', state: '24', attributes: { friendly_name: '客厅温度', unit_of_measurement: '°C', device_class: 'temperature' } },
          { entity_id: 'binary_sensor.audit_motion', state: 'off', attributes: { friendly_name: '客厅人体', device_class: 'motion' } },
        ];
        for (const entity of entities) ha.states.set(entity.entity_id, entity);
        window.auditCalls = []; ha.callService = async (...args) => { window.auditCalls.push(args); };
        ha.ready = true; ha._setStatus('connected');
        for (const listener of ha.listeners) listener(null, null, null, { full: true });
      });
      await tap('#btn-edit-toggle');
      await shot('02-editor', '编辑首页 · 导出与常驻历史');
      await tap('#editor-floor-menu summary');
      await shot('03-floors', '楼层下拉 · 长名称与排序手柄', '#editor-floor-popup');
      await tap('#editor-floor-menu summary');
      await tap('#btn-new-floor');
      await shot('04-new-floor', '新建楼层 · 固定确认区', '#new-floor-panel');
      await tap('#new-floor-close');
      await tap('#btn-floor-height');
      await shot('05-floor-height', '层高 · 居中对话框', '#floor-height-dialog');
      await page.locator('#floor-height-input').fill('2.85');
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 253 });
        Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 12 });
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await assertFloorHeightControlsReachable(page);
      assert.equal(await page.locator('#floor-height-input').inputValue(), '2.85');
      await shot('05-floor-height-keyboard', '层高 · 模拟软键盘输入与确认可达', '#floor-height-dialog');
      await page.evaluate(() => {
        delete window.visualViewport.height; delete window.visualViewport.offsetTop;
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      assert.equal(await page.locator('#floor-height-dialog').evaluate(element => {
        const box = element.getBoundingClientRect();
        return Math.abs(box.x + box.width / 2 - innerWidth / 2) < 1
          && Math.abs(box.y + box.height / 2 - innerHeight / 2) < 1;
      }), true, 'floor height returns to centered placement after the keyboard closes');
      await page.locator('#floor-height-input').fill('1.2');
      await tap('#floor-height-apply');
      await shot('06-floor-height-error', '层高 · 门窗冲突错误', '#floor-height-error');
      await tap('#floor-height-cancel');
      await tap('[data-workspace="furnish"]');
      await page.waitForFunction(() => [...document.querySelectorAll('.catalog-item:not([hidden]) img')].every(img => img.complete && img.naturalWidth > 0));
      await shot('07-furniture-catalog', '家具目录 · 模型缩略图与搜索', '#catalog-panel');
      await page.locator('#furniture-search').fill('风扇');
      await shot('08-furniture-single', '单项家具 · 固定卡片尺寸');
      await page.locator('#furniture-search').fill('无匹配模型xyz');
      await shot('09-furniture-empty', '家具目录 · 无搜索结果', '.catalog-empty');
      await page.locator('#furniture-search').fill('风扇');
      await tap('.catalog-item:visible');
      await shot('10-selection', '点击中心添加 · 轻量操作条', '#selection-actions');
      await tap('#selection-actions [data-action="properties"]');
      await shot('11-furniture-properties', '智能家具 · 常用属性及绑定', '#edit-panel');
      await tap('#edit-panel-close');
      await tap('#selection-actions [data-action="more"]');
      await shot('13-transform-more', '对象更多 · 变换约束', '#gizmo-bubble');
      await tap('#selection-actions [data-action="more"]');
      if (!profile.compact) {
        for (const [kind, id, title] of [['wall', '14-wall', '墙体属性'], ['door', '15-door', '门洞尺寸属性'], ['window', '16-window', '窗户尺寸与窗台属性']]) {
          await selectModel(kind);
          await shot(id, title, '#edit-panel');
        }
        await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          (await import('/js/overlays.js')).openZonePanel(state.zones[0].id);
        });
        await shot('17-area', '区域属性 · 名称与快捷命名', '#zone-panel');
        await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          (await import('/js/overlays.js')).openZonePanel(state.zones[0].id);
        });
        await shot('18-zone', '安防区域属性 · 实体绑定', '#zone-panel');
      }
      await closePanels();
      await tap('[data-workspace="devices"]');
      await shot('19-device-catalog', 'HA设备目录 · 长名称与状态', '#device-catalog-panel');
      await page.locator('#device-catalog-search').fill('没有设备xyz');
      await shot('20-device-empty', '设备目录 · 无匹配结果', '#device-catalog-empty');
      await page.locator('#device-catalog-search').fill('');
      await tap('[data-editor-layer="lighting"]');
      await tap('#btn-workspace-devices');
      await shot('21-device-list', '设备与合集 · 已有设备列表', '#device-list-panel');
      await tap('.existing-device-row[data-id="lr-main"]');
      await shot('22-device-properties', '设备属性 · 长名称及当前绑定', '#control-panel');
      await tap('#control-panel .property-advanced > summary');
      await shot('23-device-advanced', '设备高级属性 · 预览分类与合集');
      await page.locator('#dev-y').fill('');
      await tap('#device-name');
      await page.locator('#dev-y-error').scrollIntoViewIfNeeded();
      await shot('24-draft-error', '无效输入 · 保留草稿与还原', '#dev-y-error');
      await tap('#dev-y-error button');
      await tap('#entity-select-picker-button');
      assert.ok(await page.locator('.entity-picker-option').count() >= 50, 'binding screenshot actually contains the large compatible light list');
      await shot('25-binding-list', '绑定选择器 · 60个兼容实体', '.entity-picker-dialog');
      await page.locator('.entity-picker-search').fill('audit_42');
      await tap('.entity-picker-option');
      await shot('26-binding-search', '绑定 · 搜索与待确认候选');
      await page.locator('.entity-picker-search').fill('没有实体xyz');
      await shot('27-binding-empty', '绑定 · 空结果');
      await mockStatus(false);
      await shot('28-binding-offline', '绑定 · 离线保留现有绑定');
      await mockStatus(true);
      await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: Math.min(420, innerHeight * .65) });
        Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 12 });
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      for (const selector of ['.entity-picker-search', '.entity-picker-dialog [data-action="confirm"]']) {
        assert.equal(await page.locator(selector).evaluate(el => {
          const r = el.getBoundingClientRect(), v = window.visualViewport;
          return r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height
            && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), true, 'binding search and confirm remain reachable above the simulated keyboard');
      }
      await shot('29-binding-keyboard', '绑定 · 模拟软键盘可视区域');
      await page.evaluate(() => {
        delete window.visualViewport.height; delete window.visualViewport.offsetTop;
        window.visualViewport.dispatchEvent(new Event('resize'));
      });
      await tap('.entity-picker-dialog [data-action="close"]');
      await closePanels();
      if (!profile.compact) {
        await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          (await import('/js/collection-panel.js')).openCollectionPanel(state.deviceCollections[0].id);
        });
        await shot('30-collection', '合集属性 · 名称与解散', '#collection-panel');
        await tap('#collection-panel .property-advanced > summary');
        await shot('31-collection-advanced', '合集高级属性 · 标签高度');
        await closePanels();
        await tap('#btn-floor-scenes');
        await shot('32-scene-manager', '本层场景 · 长名称、排序与绑定', '#floor-scene-manager');
        await closePanels();
        await tap('[data-workspace="layout"]');
        await tap('[data-tool="wall"]');
        await shot('33-wall-drawing', '画墙 · 常驻绘制操作与提示', '#drawing-actions');
        await tap('[data-tool="zone"]');
        await shot('34-zone-drawing', '区域绘制 · 闭合撤点与取消', '#drawing-actions');
        await tap('[data-tool="select"]');
        await tap('#editor-more-menu > summary');
        await shot('35-workspace-more', '编辑更多 · 重置入口');
        await tap('#btn-reset');
        await shot('36-reset-confirm', '重置 · 居中确认', '#modal-overlay');
        await tap('#modal-cancel');
      }
      await tap('#btn-settings');
      await shot('37-settings', 'HA设置 · 连接状态与光照', '#settings-panel');
      await page.route('**/api/settings', route => route.fulfill({ json: { ok: true } }));
      await tap('#btn-ha-save');
      await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '已保存到服务端');
      await shot('38-settings-server', '设置保存 · 服务端成功');
      await page.unroute('**/api/settings');
      await page.route('**/api/settings', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
      await tap('#btn-ha-save');
      await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '保存失败，可重试');
      await shot('39-settings-error', '设置保存 · 服务端失败可重试');
      await page.unroute('**/api/settings');
      await page.route('**/api/settings', route => route.fulfill({ json: { ok: true } }));
      await tap('#btn-ha-save');
      await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '已保存到服务端');
      await shot('40-settings-retry', '设置保存 · 重试成功');
      const exported = page.waitForEvent('download');
      await tap('#btn-layout-export');
      const download = await exported;
      assert.match(download.suggestedFilename(), /\.json$/);
      const stream = await download.createReadStream(), chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const exportedBuffer = Buffer.concat(chunks);
      assert.equal(JSON.parse(exportedBuffer.toString('utf8')).version, 5);
      if (!profile.compact) {
        await page.locator('#layout-file').setInputFiles({ name: 'audit-layout.json', mimeType: 'application/json', buffer: exportedBuffer });
        await shot('56-import-confirm', '导入布局 · 替换确认', '#modal-overlay');
        await tap('#modal-confirm');
        await page.waitForFunction(() => !document.getElementById('btn-layout-import').disabled);
        await tap('#btn-layout-restore');
        await shot('57-restore-confirm', '恢复导入前布局 · 确认', '#modal-overlay');
        await tap('#modal-cancel');
        await page.locator('#layout-file').setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{invalid json') });
        await page.waitForFunction(() => !document.getElementById('btn-layout-import').disabled);
        await shot('58-import-error', '导入失败 · 原布局保留');
      }
      await tap('#settings-close');
      await tap('#btn-edit-toggle');
      await shot('41-preview-connected', '预览 · 模拟HA与设备标签');
      if (!profile.compact) {
        for (const [layer, id, title] of [['lighting', '43-lighting', '照明控制与统计'], ['devices', '44-devices', '设备与窗帘'], ['env', '45-environment', '环境传感器'], ['security', '46-security', '安防状态及区域']]) {
          await tap(`[data-mode="${layer}"]`);
          await shot(id, title);
        }
        for (const [type, id, title] of [['fan', '48-fan-control', '预览风扇 · 启停与转速'], ['curtain', '49-curtain-control', '预览窗帘 · 开度与控制'], ['wallAc', '50-ac-control', '预览空调 · 模式与温度']]) {
          await page.evaluate(async type => {
            const { entities } = await import('/js/scene.js');
            const object = [...entities.values()].find(obj => obj.userData.type === type && obj.userData.entityId);
            (await import('/js/furniture-controls.js')).openFurnitureControls(object);
          }, type);
          await shot(id, title, '#furniture-control-panel');
        }
        await mockStatus(false);
        await shot('51-control-offline', '预览控制 · 离线保留状态');
        await closePanels();
        await tap('[data-mode="lighting"]');
        await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          (await import('/js/devices-panel.js')).openPanel(state.devices[0].id);
        });
        await mockStatus(true);
        await shot('52-light-control', '预览灯光 · 开关亮度与色温', '#control-panel');
        for (const [type, title] of [['switch', '开关控制'], ['cover', '窗帘控制点'], ['fan', '风扇控制点'], ['scene', '场景控制点'], ['sensor', '环境传感器读数'], ['binary_sensor', '二元传感器状态']]) {
          await page.evaluate(async type => {
            const { state } = await import('/js/state.js');
            const device = state.devices.find(item => item.type === type);
            (await import('/js/devices-panel.js')).openPanel(device.id);
          }, type);
          await shot(`61-control-${type}`, `预览设备 · ${title}`, '#control-panel');
        }
        await closePanels();
        await page.evaluate(async () => (await import('/js/floors.js')).showAllFloorsView());
        await shot('53-all-floors', '全楼层预览');
        await tap('#btn-edit-toggle');
        await tap('#editor-more-menu > summary');
        await tap('#btn-editor-help');
        await page.waitForFunction(() => !document.querySelector('#toast-container .toast-item'), null, { timeout: 60000 });
        await shot('55-guide', '打开首次使用引导', '#guide-overlay .guide-card');
      }
      assert.deepEqual(errors, [], `${key}: no page exceptions`);
    } finally { await context.close(); }
    const onboarding = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch, guided: false });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await onboarding.route('**/api/layout', async route => {
      if (route.request().method() === 'GET') await gate;
      await route.fallback().catch(() => {});
    });
    const guide = await onboarding.newPage();
    const captureGuide = async (id, title, selector) => {
      await guide.locator(selector).waitFor({ state: 'visible' });
      await guide.evaluate(async () => {
        const overlay = document.getElementById('guide-overlay');
        const animations = overlay.getAnimations({ subtree: true }).filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity);
        await Promise.all(animations.map(animation => animation.finished.catch(() => {})));
      });
      await guide.waitForTimeout(100);
      const file = `${key}-${id}.png`;
      await guide.screenshot({ path: path.join(output, file) });
      assert.equal(await guide.locator(selector).evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), true, `${title} fits ${key}`);
      shots.push({ profile: key, id, title, file, target: selector, metrics: { auxiliary: true } });
    };
    try {
      await guide.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await captureGuide('59-loading', '加载进度 · 等待隔离布局', '#boot-loader');
      release();
      await guide.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await captureGuide('60-guide', '首次使用引导', '#guide-overlay .guide-card');
      if (profile.touch) await guide.locator('#guide-skip').tap(); else await guide.locator('#guide-skip').click();
      await guide.locator('#guide-overlay').waitFor({ state: 'hidden' });
    } finally { release(); await onboarding.close(); }
  }
  await writeFile(path.join(output, 'metrics.json'), JSON.stringify({ generatedAt: new Date().toISOString(), shots, failures }, null, 2));
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  await writeFile(path.join(output, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DDDHome 界面验收截图</title><style>body{margin:0;background:#22272b;color:#eee;font:16px/1.5 system-ui}header{position:sticky;top:0;padding:14px 20px;background:#292e33;z-index:1}h1{font-size:20px;margin:0 0 8px}select,input{padding:10px;border:1px solid #687079;border-radius:6px;background:#373d43;color:#fff;font-size:16px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px;padding:20px}article{background:#30353b;border:1px solid #50565c;border-radius:8px;overflow:hidden}img{display:block;width:100%}h2,p{margin:10px 14px;font-size:15px}a{color:#ffe74a}article[hidden]{display:none}@media(max-width:440px){main{grid-template-columns:1fr;padding:8px}}</style><header><h1>DDDHome · 最新界面截图验收</h1><select id="profile"><option value="">全部视口</option>${profiles.map(p => `<option>${p.width}x${p.height}-${p.touch ? 'touch' : 'mouse'}</option>`).join('')}</select> <input id="search" placeholder="搜索功能界面" aria-label="搜索功能界面"><p>${shots.length} 张截图；隔离布局与模拟 HA。触摸与键盘为浏览器模拟，不代表真机验收。</p></header><main>${shots.map(s => `<article data-profile="${s.profile}" data-title="${escape(s.title)}"><a href="${s.file}" target="_blank"><img loading="lazy" src="${s.file}" alt="${escape(s.title)}"></a><h2>${escape(s.title)}</h2><p>${s.profile} · <a href="${s.file}" target="_blank">查看原图</a></p></article>`).join('')}</main><script>function filter(){const p=document.getElementById('profile').value,q=document.getElementById('search').value.toLowerCase();document.querySelectorAll('article').forEach(a=>a.hidden=!!(p&&a.dataset.profile!==p)||!a.dataset.title.toLowerCase().includes(q));}document.getElementById('profile').onchange=filter;document.getElementById('search').oninput=filter;</script></html>`);
  console.log(`UI audit: ${shots.length} captures, ${failures.length} geometry/target observations; gallery ${output}`);
  // Geometry observations are preserved for visual triage; do not silently discard them.
  return { output, shots: shots.length, failures };
}
