import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testApplication } from './server-test-helpers.mjs';

const wallSegment = id => ({ id, x1: 0, z1: 0, x2: 2, z2: 0 });

test('fresh database is an empty v5 layout', async t => {
  const { store } = await testApplication(t);
  assert.deepEqual(store.loadLayout().floors, []); assert.equal(store.loadLayout().version, 5);
  assert.ok(!store.db.prepare('PRAGMA table_info(floors)').all().some(row => row.name === 'rooms'));
});

test('SQLite preferences merge only supported fields and survive layout deletion', async t => {
  const { request } = await testApplication(t);
  const get = async () => (await request('/api/preferences')).json();
  assert.deepEqual(await get(), {});
  const saved = { guided: true, deckExpanded: false, labelStyle: 'leader', editorPreviewExpanded: true };
  assert.equal((await request('/api/preferences', 'PUT', { guided: true })).status, 200);
  assert.equal((await request('/api/preferences', 'PUT', { deckExpanded: false, labelStyle: 'leader' })).status, 200);
  assert.equal((await request('/api/preferences', 'PUT', { editorPreviewExpanded: true })).status, 200);
  for (const patch of [{ token: 'fixture' }, { guided: 'true' }, { labelStyle: {} }, { deckExpanded: 1 }, { editorPreviewExpanded: 1 }]) {
    assert.equal((await request('/api/preferences', 'PUT', patch)).status, 400);
  }
  assert.deepEqual(await get(), saved);
  assert.equal((await request('/api/layout', 'DELETE')).status, 200);
  assert.deepEqual(await get(), saved);
  assert.deepEqual((await request('/api/settings')).json(), {});
});

test('import and previous unsaved edits commit together, or both roll back', async t => {
  const { request, store } = await testApplication(t);
  const layout = { version: 5, floors: [{ id: 'new', walls: [wallSegment('new-wall')] }] };
  const previous = { version: 5, floors: [{ id: 'old', name: '尚未自动保存', walls: [wallSegment('wall')] }] };
  const backup = async () => (await request('/api/layout/import-backup')).json().layout;
  const hasBackup = async () => (await request('/api/layout/import-backup', 'HEAD')).headers['x-has-backup'];
  const submit = (revision, body) => request('/api/layout/import', 'PUT', body, { 'If-Match': String(revision) });
  assert.equal(await hasBackup(), '0');
  assert.equal(await backup(), null);
  assert.equal((await request('/api/layout/import', 'PUT', { layout, previous })).status, 428);
  assert.equal((await submit(0, { layout, previous })).json().revision, 1);
  assert.equal(await hasBackup(), '1');
  assert.deepEqual(await backup(), previous);
  const committed = store.loadLayout();
  assert.deepEqual(committed.floors, layout.floors);
  assert.equal((await submit(0, { layout: previous, previous: layout })).status, 409);
  assert.equal((await submit(1, { layout: previous, previous: { floors: 'invalid' } })).status, 400);
  assert.equal((await request('/api/layout', 'DELETE', undefined, { 'If-Match': '0' })).status, 409);
  store.db.exec("CREATE TRIGGER reject_backup BEFORE UPDATE ON meta WHEN NEW.key='layout_import_backup' BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await submit(1, { layout: previous, previous: layout })).status, 500);
  assert.deepEqual(await backup(), previous);
  assert.deepEqual(store.loadLayout(), committed);
  store.db.exec("DROP TRIGGER reject_backup");
  assert.equal((await submit(1, { layout: previous, previous: layout })).json().revision, 2);
  assert.deepEqual(await backup(), layout);
  assert.deepEqual(store.loadLayout().floors, previous.floors);
  assert.equal((await request('/api/layout', 'DELETE', undefined, { 'If-Match': '2' })).status, 200);
  assert.equal(await backup(), null);
});

test('Chinese names, floor geometry and metadata round-trip', async t => {
  const { store } = await testApplication(t);
  const payload = { version: 5, activeFloorId: 'f2', showDims: true, idSeq: 9, floors: [
    { id: 'f1', name: '1F', walls: [{ id: 'w1', x1: 0, z1: 0, x2: 1, z2: 0 }],
      zones: [{ id: 'z1', name: '客厅', x: 0, z: 0, points: [{ x: 0, z: 0 }] }],
      floorBounds: { minX: -1, maxX: 1, minZ: -1, maxZ: 1 } },
    { id: 'f2', name: '2F', walls: [{ id: 'w2', x1: -5, z1: -4, x2: 5, z2: -4 }], floorBounds: null },
  ] };
  assert.equal(store.saveLayout(payload).floors, 2);
  const actual = store.loadLayout();
  assert.deepEqual({ ...actual, revision: undefined, updatedAt: undefined }, { ...payload, revision: undefined, updatedAt: undefined });
  assert.equal(actual.revision, 1); assert.ok(Date.parse(actual.updatedAt));
  assert.equal(store.db.prepare('SELECT name FROM floors WHERE id=?').get('f2').name, '2F');
});

test('only v5 projects with floors and zones are accepted, including backups and history', async t => {
  const { store, request } = await testApplication(t, { dbPath: ':memory:' });
  const floor = { id: 'home', zones: [{ id: 'office', points: [] }] };
  const layout = { version: 5, floors: [floor] };
  store.saveLayout(layout);
  const before = store.loadLayout();
  for (const unsupported of [
    { version: 2, walls: [] }, { version: 4, floors: [floor] }, { floors: [floor] },
    { version: 6, floors: [floor] }, { version: 5, walls: [] },
    { version: 5, floors: [{ id: 'old', rooms: [{ id: 'pin' }] }] },
  ]) {
    assert.equal((await request('/api/layout', 'PUT', unsupported)).status, 400);
    assert.throws(() => store.importLayout({ layout, previous: unsupported }, 1), /v5/);
    assert.deepEqual(store.loadLayout(), before);
    assert.equal(store.loadImportBackup(), null);
  }
  const raw = JSON.stringify({ version: 4, floors: [floor], revision: 1 });
  store.setMeta('layout_import_backup', raw);
  store.db.prepare('INSERT INTO layout_history VALUES(?,?,?)').run(1, 'fixture', raw);
  store.setMeta('payload_json', raw);
  for (const path of ['/api/layout', '/api/layout/import-backup', '/api/layout/history/1']) {
    const result = await request(path);
    assert.equal(result.status, 400);
    assert.match(result.json().error, /v5/);
  }
  assert.throws(() => store.saveLayout(layout, 1), /v5/);
  assert.equal(store.getMeta('payload_json'), raw, 'reading or saving cannot silently replace an old project');
});

test('layout palette validates and survives structured recovery without leaking into later saves', async t => {
  const { store } = await testApplication(t, { dbPath: ':memory:' });
  const layout = { version: 5, floors: [{ id: 'a', walls: [wallSegment('w')] }] };
  const wall = { color: '#123ABC', transparency: 0 }, floor = { color: '#89ABCD', transparency: 100 };
  store.saveLayout({ ...layout, modelPalette: { wall, floor } });
  for (const modelPalette of [null, { wall }, { wall: { ...wall, color: 'red' }, floor },
    ...[-1, 101, 12.5, '70'].map(transparency => ({ wall, floor: { ...floor, transparency } }))]) {
    assert.throws(() => store.saveLayout({ ...layout, modelPalette }), /modelPalette/);
  }
  assert.deepEqual(store.loadLayout().modelPalette, { wall, floor });
  const dropPayload = () => store.db.prepare("DELETE FROM meta WHERE key='payload_json'").run();
  dropPayload();
  assert.deepEqual(store.loadLayout().modelPalette, { wall, floor });
  store.saveLayout(layout);
  dropPayload();
  assert.equal(store.loadLayout().modelPalette, undefined);
});

test('missing layout data cannot erase a project, history or its import backup', async t => {
  const { store, request } = await testApplication(t, { dbPath: ':memory:' });
  const previous = { version: 5, floors: [{ id: 'original' }] };
  const layout = { version: 5, floors: [{ id: 'current' }] };
  store.saveLayout(previous);
  store.importLayout({ layout, previous }, 1);
  const snapshot = () => [store.loadLayout(), store.listVersions(), store.loadImportBackup()];
  const before = snapshot();
  const headers = { 'If-Match': '2' };
  for (const invalid of [
    {}, { version: 5, floors: null }, { version: 5, floors: [] }, { showDims: true },
    { version: 5, floors: [], walls: [wallSegment('misplaced')] },
    { version: 5, floors: [{ id: 'a', walls: [wallSegment('x')] }, { id: 'b', zones: [{ id: 'x', points: [] }] }] },
    { version: 5, floors: [{ id: 'a', walls: [{ id: 'partial', x1: 2 }] }] },
    { version: 5, floors: [{ id: 'a', devices: [{ id: 'lamp', x: '3', z: 1 }] }] },
    { version: 5, floors: [{ id: 'a', zones: [{ id: 'z', points: [{ x: null, z: 1 }] }] }] },
    { version: 5, floors: [{ id: 'a', floorBounds: { minX: 3, maxX: 1, minZ: 0, maxZ: 5 } }] },
  ]) {
    assert.equal((await request('/api/layout', 'PUT', invalid, headers)).status, 400);
    for (const body of [{ layout, previous: invalid }, { layout: invalid, previous }]) {
      assert.equal((await request('/api/layout/import', 'PUT', body, headers)).status, 400);
    }
    assert.deepEqual(snapshot(), before);
  }
});

test('clearing layout preserves settings and never reuses a stale page revision', async t => {
  const { store, ai } = await testApplication(t);
  const old = { version: 5, floors: [{ id: 'a', walls: [wallSegment('w')] }] };
  const saved = store.saveLayout(old);
  store.saveSettings({ haUrl: 'https://ha.example.invalid', token: 'fixture-ha', autoConnect: false });
  ai.saveSettings({ baseUrl: 'https://ai.example.invalid/v1', model: 'fixture', apiKey: 'fixture-key' });
  store.clearLayout(saved.revision);
  const empty = store.loadLayout();
  assert.deepEqual(empty.floors, []);
  assert.equal(empty.revision, saved.revision + 1);
  assert.throws(() => store.saveLayout(old, 0), { name: 'LayoutConflictError' });
  store.saveLayout({ version: 5, floors: [{ id: 'replacement' }] }, empty.revision);
  assert.throws(() => store.saveLayout(old, saved.revision), { name: 'LayoutConflictError' });
  assert.equal(store.loadLayout().floors[0].id, 'replacement');
  assert.equal(store.loadSettings().token, 'fixture-ha'); assert.equal(ai.settings().hasApiKey, true);
});

test('corrupt JSON falls back to structured rows without losing metadata', async t => {
  const { store } = await testApplication(t);
  store.saveLayout({ version: 5, revision: 7, updatedAt: '2026-09-03T12:00:00Z',
    floors: [{ id: 'a', name: '1F', walls: [wallSegment('w')], zones: [{ id: 'z', points: [{ x: 1, z: 2 }] }] }] });
  store.db.prepare("UPDATE meta SET value='broken' WHERE key='payload_json'").run();
  const actual = store.loadLayout();
  assert.equal(actual.floors[0].zones[0].id, 'z'); assert.equal(actual.revision, 7);
  assert.equal(actual.updatedAt, '2026-09-03T12:00:00Z');
});

test('unreadable v5 recovery data blocks both reads and replacement writes', async t => {
  const { store } = await testApplication(t, { dbPath: ':memory:' });
  const layout = { version: 5, floors: [{ id: 'home', walls: [wallSegment('wall')] }] };
  store.saveLayout(layout);
  store.setMeta('payload_json', 'broken');
  for (const bad of ['broken', 'null', '[{"id":"incomplete"}]']) {
    store.db.prepare('UPDATE floors SET walls=?').run(bad);
    assert.throws(() => store.loadLayout());
    assert.throws(() => store.saveLayout(layout, 1));
    assert.equal(store.getMeta('revision'), '1');
    assert.equal(store.db.prepare('SELECT walls FROM floors').get().walls, bad);
    assert.deepEqual(store.listVersions(), []);
  }
});

test('structured recovery does not reinterpret older rows as v5', async t => {
  const { store } = await testApplication(t);
  store.saveLayout({ version: 5, floors: [{ id: 'kept' }] });
  store.db.exec("DELETE FROM meta WHERE key='payload_json'");
  store.setMeta('version', 4);
  assert.throws(() => store.loadLayout(), /v5/);
  assert.equal(store.db.prepare('SELECT id FROM floors').get().id, 'kept');
});

test('v5 collections, display order and active floor survive structured recovery', async t => {
  const { store } = await testApplication(t);
  const group = { id: 'c1', name: '混合集', layerId: 'curtains', x: 1, y: 2, z: 3, useAnchorHeight: true };
  const devices = [{ id: 'd1', x: 1, z: 0, type: 'light', layerId: 'curtains', collectionId: 'c1', entityId: 'light.mock', label: { useModelHeight: true, offsetY: .4 } },
    { id: 'd2', x: 1, z: 0, type: 'cover', layerId: 'curtains', collectionId: 'c1' }];
  store.saveLayout({ version: 5, activeFloorId: 'b', floors: [
    { id: 'a', displayOrder: 1, devices, deviceCollections: [group] },
    { id: 'b', displayOrder: 0, devices: [], deviceCollections: [] },
  ] });
  assert.deepEqual(store.loadLayout().floors[0].deviceCollections, [group]);
  store.db.prepare("DELETE FROM meta WHERE key='payload_json'").run();
  const actual = store.loadLayout();
  assert.equal(actual.version, 5); assert.equal(actual.activeFloorId, 'b');
  assert.deepEqual(actual.floors[0].deviceCollections, [group]); assert.deepEqual(actual.floors[0].devices, devices);
  assert.deepEqual(actual.floors.map(f => [f.id, f.displayOrder]), [['a', 1], ['b', 0]]);
});

test('zone environment bindings survive recovery independently of security and reject invalid imports', async t => {
  const { store, request } = await testApplication(t, { dbPath: ':memory:' });
  const zones = [
    { id: 'living', points: [], entityId: 'binary_sensor.motion', environment: {
      temperature: 'sensor.living_temp', humidity: 'sensor.rh', pm25: 'sensor.pm2_5', co2: 'sensor.co2', floorHeating: 'climate.floor',
    } },
    { id: 'bath', points: [], environment: { floorHeating: 'switch.valve' } },
    { id: 'study', points: [], environment: { floorHeating: 'input_boolean.heat' } },
    { id: 'security', points: [], entityId: 'switch.security' },
  ];
  const layout = { version: 5, floors: [{ id: 'a', zones }] };
  store.saveLayout(layout);
  const before = store.loadLayout();
  assert.deepEqual(before.floors[0].zones, zones);
  for (const environment of [null, [], {}, 'sensor.temp', { humidity: 42 }, { co2: '' }, { temperature: 'sensor.' },
    { pm25: 'sensor.a.b' }, { temperature: 'climate.room' }, { humidity: 'sensor.bad id' }, { co2: 'binary_sensor.co2' },
    { floorHeating: 'sensor.power' }, { bogus: 'sensor.foo' }, { constructor: 'sensor.foo' }]) {
    const invalid = { zones: [{ id: 'z', points: [], environment }] };
    assert.throws(() => store.saveLayout({ version: 5, floors: [{ id: 'a', ...invalid }] }), /environment/);
  }
  const bad = { version: 5, floors: [{ id: 'a', zones: [{ id: 'z', points: [], environment: { floorHeating: 'light.invalid' } }] }] };
  for (const body of [{ layout: bad, previous: layout }, { layout, previous: bad }]) {
    assert.equal((await request('/api/layout/import', 'PUT', body, { 'If-Match': String(before.revision) })).status, 400);
  }
  assert.equal(store.loadImportBackup(), null);
  assert.deepEqual(store.loadLayout(), before);
  store.db.prepare("DELETE FROM meta WHERE key='payload_json'").run();
  assert.deepEqual(store.loadLayout().floors[0].zones, zones);
});

test('invalid shapes, IDs, bounds and metadata are rejected without modifying layout', async t => {
  const { store } = await testApplication(t), before = store.loadLayout();
  for (const bad of [
    { version: 5, deviceCollections: [{ id: 'c', useAnchorHeight: 'false' }] },
    { version: 5, floors: [{ id: 'a', deviceCollections: [{ id: 'c', x: 0, y: 1, z: 0, useAnchorHeight: 1 }] }] },
    { version: 5, floors: [{ id: 'a', devices: [{ id: 'd', x: 0, z: 0, label: { useModelHeight: 'true' } }] }] },
    { version: 5, floors: [{ id: 'a', furniture: [{ id: 'f', x: 0, z: 0, label: { useModelHeight: 0 } }] }] },
    { version: 5, floors: 'bad' }, { version: 5, floors: [{ id: 'a', walls: {} }] },
    { version: 5, floors: [{ id: 'a' }, { id: 'a' }] }, { version: 5, updatedAt: 'not-a-date', floors: [{ id: 'a' }] },
    { version: 5, activeFloorId: 'missing', floors: [{ id: 'a' }] }, { version: 5, floors: [{ id: 'a', walls: [{}] }] },
    { version: 5, floors: [{ id: 'a', floorBounds: { minX: 0 } }] },
    { version: 5, floors: [{ id: 'a', walls: [wallSegment('same')], rooms: [{ id: 'same' }] }] },
    { version: 5, floors: [{ id: 'a', zones: [{ id: 'same' }] }], rooms: [{ id: 'same' }] },
    { version: 5, floors: [{ id: 'a', rooms: [{ id: 'same', name: '客厅', x: 1, z: 1 }],
      zones: [{ id: 'same', name: '客厅', points: [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 0, z: 3 }] }] }] },
  ]) assert.throws(() => store.saveLayout(bad));
  assert.deepEqual(store.loadLayout(), before);
});

test('stale, divergent and mismatched expected revisions do not overwrite', async t => {
  const { store } = await testApplication(t);
  store.saveLayout({ version: 5, revision: 3, floors: [{ id: 'a', walls: [wallSegment('w')] }] });
  for (const revision of [2, 3]) assert.throws(() => store.saveLayout({ version: 5, revision, floors: [{ id: 'b', walls: [wallSegment('x')] }] }));
  assert.throws(() => store.saveLayout({ ...store.loadLayout(), revision: 4 }, 2));
  assert.equal(store.loadLayout().floors[0].id, 'a'); assert.equal(store.loadLayout().revision, 3);
});

test('floor options and model root elevation survive fallback recovery', async t => {
  const { store } = await testApplication(t);
  const tags = [{ id: 'scene-tag', name: '晚安', entityId: 'scene.goodnight', zoneId: 'bedroom' }];
  store.saveLayout({ version: 5, floors: [{ id: 'a', floorHeight: 3.1, sceneTags: tags,
    zones: [{ id: 'bedroom', name: '卧室', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }] }],
    furniture: [{ id: 'f', x: 0, z: 0, y: .8 }, { id: 'ac', x: 1, z: 2, type: 'wallAc', y: -1.9, scale: { x: 1, y: 2, z: 1 } }] }] });
  for (const fallback of [false, true]) {
    if (fallback) store.db.prepare("DELETE FROM meta WHERE key='payload_json'").run();
    const floor = store.loadLayout().floors[0];
    assert.equal(floor.floorHeight, 3.1); assert.deepEqual(floor.sceneTags, tags);
    assert.equal(floor.furniture[0].y, .8); assert.equal(floor.furniture[1].y, -1.9);
  }
});

test('appliance power source survives recovery without adding a binding or requiring a live switch', async t => {
  const { store } = await testApplication(t);
  const devices = [{ id: 'plug', x: 1, z: 0, type: 'switch', on: true }];
  const furniture = ['tv', 'tvOak', 'tvWhite', 'fridge', 'fridgeWhite', 'treadmill', 'treadmillWhite']
    .map(type => ({ id: type, x: 0, z: 0, type, feedbackDeviceId: 'plug' }));
  furniture.push({ id: 'orphan', x: 0, z: 1, type: 'tv', feedbackDeviceId: 'removed' });
  store.saveLayout({ version: 5, floors: [{ id: 'a', devices, furniture }] });
  store.db.prepare("DELETE FROM meta WHERE key='payload_json'").run();
  const floor = store.loadLayout().floors[0];
  assert.deepEqual(floor.furniture, furniture);
  assert.deepEqual(floor.devices, devices);
  for (const item of [{ type: 'sofa', feedbackDeviceId: 'plug' }, { type: 'tv', feedbackDeviceId: true },
    { type: 'tv', feedbackDeviceId: ' ' }]) {
    assert.throws(() => store.saveLayout({ version: 5, floors: [{ id: 'a', furniture: [{ id: 'f', x: 0, z: 0, ...item }] }] }), /feedbackDeviceId/);
  }
});

test('invalid floor heights, scene bindings and nonfinite elevations are rejected', async t => {
  const { store } = await testApplication(t);
  const cases = [{ floorHeight: .9 }, { floorHeight: 10.1 }, { floorHeight: true },
    { sceneTags: [{ id: 's', name: 'Test', entityId: 'switch.bad' }] },
    { sceneTags: [{ id: 's', name: '', entityId: 'scene.good' }] },
    { sceneTags: [{ id: 's', name: 'Test', entityId: 'scene.good', zoneId: true }] },
    ...[true, '-1', NaN, Infinity].map(y => ({ furniture: [{ id: 'f', x: 0, z: 0, y }] }))];
  for (const fields of cases) assert.throws(() => store.saveLayout({ version: 5, floors: [{ id: 'a', ...fields }] }));
});

test('a failed SQL write rolls back both rows and metadata', async t => {
  const { store } = await testApplication(t);
  store.saveLayout({ version: 5, floors: [{ id: 'kept', name: 'Original', walls: [wallSegment('w')] }] });
  const before = store.loadLayout();
  store.db.exec("CREATE TRIGGER fail_floor BEFORE INSERT ON floors BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END");
  assert.throws(() => store.saveLayout({ version: 5, floors: [{ id: 'new', name: 'New', walls: [wallSegment('x')] }] }));
  assert.deepEqual(store.loadLayout(), before); assert.equal(store.db.prepare('SELECT id FROM floors').get().id, 'kept');
});
