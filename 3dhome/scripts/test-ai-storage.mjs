import assert from 'node:assert/strict';

// Install guards before importing storage so even a silently caught startup
// read (for instance, a previous page's task ID) fails this regression test.
const browserAccesses = [];
for (const name of ['localStorage', 'sessionStorage']) {
  Object.defineProperty(globalThis, name, { configurable: true, get() {
    browserAccesses.push(name);
    throw new Error('Browser storage is disabled in this fixture');
  } });
}
const { appendAiFloor, hasPendingAiAppend, loadLayoutFromSqlite, persistLayout,
  hasUnresolvedLayoutConflict } = await import('../js/storage.js');

// Match floors.serializeLayout(): edit snapshots deliberately have no revision
// or updatedAt. These values belong to persistence, not the live scene.
const snapshotOf = layout => {
  const { revision, updatedAt, ...snapshot } = structuredClone(layout);
  assert.equal(Object.hasOwn(snapshot, 'revision'), false);
  return snapshot;
};
let remote = { version: 5, revision: 7, idSeq: 20, activeFloorId: 'kept', floors: [
  { id: 'kept', name: 'Existing', walls: [{ id: 'kept-wall', x1: 0, z1: 0, x2: 3, z2: 0 }],
    devices: [{ id: 'kept-light', type: 'light', entityId: 'light.fixture', x: 1, z: 1 }],
    sceneTags: [{ id: 'kept-scene', name: 'Evening', entityId: 'scene.fixture' }] },
  { id: 'second', name: 'Second floor', walls: [{ id: 'second-wall', x1: 0, z1: 0, x2: 4, z2: 0 }] },
] };
const requests = [], puts = [], appends = [];
globalThis.fetch = async (url, options = {}) => {
  requests.push({ url, method: options.method || 'GET' });
  assert.equal(url, './api/layout');
  if (!options.method || options.method === 'GET') return Response.json(remote);
  assert.equal(options.method, 'PUT');
  const body = JSON.parse(options.body), header = new Headers(options.headers).get('If-Match');
  assert.ok(header, 'layout writes must supply If-Match');
  const expected = Number(header.replaceAll('"', ''));
  puts.push({ body, expected });
  if (expected !== remote.revision) return Response.json({ ok: false, layout: remote }, { status: 409 });
  remote = { ...body, revision: expected + 1 };
  return Response.json({ ok: true, revision: remote.revision });
};
const commit = (id, expected, snapshot) => {
  appends.push({ id, expected, snapshot: structuredClone(snapshot) });
  if (expected !== remote.revision) throw Object.assign(new Error('fixture revision mismatch'), { status: 409, code: 'layout_conflict' });
  assert.equal(snapshot.revision, expected, 'the accepted edits carry the last acknowledged revision');
  remote = { ...structuredClone(snapshot), revision: expected + 1, activeFloorId: id,
    floors: [...structuredClone(snapshot.floors), { id, name: 'AI', walls: [] }] };
  return { ok: true, floorId: id, layout: structuredClone(remote) };
};
let scene = null;
const applyScene = value => { scene = structuredClone(value); };
const append = (current, id) => appendAiFloor(current, (expected, snapshot) => commit(id, expected, snapshot), applyScene, async () => null, id.replace('floor-ai-', ''));

async function assertConflictBlocksWrites(current) {
  assert.equal(hasUnresolvedLayoutConflict(), true);
  const before = requests.length;
  const save = await persistLayout(current);
  assert.equal(save.sqlite, false);
  assert.equal(save.conflict, true);
  assert.equal(requests.length, before, 'a stale page must not attempt another request');
}

async function reloadProject() {
  const loaded = await loadLayoutFromSqlite();
  assert.deepEqual(loaded, remote);
  assert.equal(hasUnresolvedLayoutConflict(), false, 'loading the project acknowledges the SQLite version');
  return loaded;
}

await assert.rejects(() => append(snapshotOf(remote), 'floor-ai-not-loaded'), /尚未读取/);
assert.equal(appends.length, 0, 'the first append needs an acknowledged project revision');
await reloadProject();
let current = snapshotOf(remote);
const untouched = structuredClone(current.floors[1]);
current.floors[0].name = 'Edited before AI';
current.floors[0].walls[0].x2 = 3.5;
const result = await append(current, 'floor-ai-first');
assert.equal(puts.length, 0, 'AI append does not require or issue a preliminary layout PUT');
assert.equal(appends.length, 1, 'one request saves edits and creates the new floor');
assert.equal(appends[0].expected, 7);
assert.deepEqual(scene.floors[0], current.floors[0], 'unsaved names, geometry, device binding and scene survive the atomic append');
assert.deepEqual(scene.floors[1], untouched, 'the other existing floor is unchanged');
assert.equal(scene.floors.length, 3);
assert.equal(result.layout.revision, 8);
assert.equal(hasPendingAiAppend(), false);

// A queued append must wait for ordinary SQLite saves and use their returned
// revision, regardless of any stale revision in the submitted layout.
current = snapshotOf(remote); current.floors[0].name = 'Queued edit';
const regularSave = persistLayout({ ...current, revision: 9999 });
const queuedAppend = append(current, 'floor-ai-queued');
assert.equal((await regularSave).sqlite, true);
await queuedAppend;
assert.equal(puts.length, 1, 'only the explicit save sent a layout PUT');
assert.equal(puts[0].expected, 8, 'the previous append supplied the acknowledged revision');
assert.equal(Object.hasOwn(puts[0].body, 'revision'), false, 'the client does not assign its own next revision');
assert.equal(appends.at(-1).expected, 9, 'the next append uses the server-issued revision');
assert.equal(remote.revision, 10);
assert.equal(remote.floors[0].name, current.floors[0].name);

await assert.rejects(() => appendAiFloor(snapshotOf(remote), () => {
  throw Object.assign(new Error('fixture draft changed'), { status: 409, code: 'draft_conflict' });
}, applyScene), /draft changed/);
assert.equal(hasPendingAiAppend(), false);
assert.equal(hasUnresolvedLayoutConflict(), false, 'a draft-only conflict does not lock unrelated layout writes');

current = snapshotOf(remote); current.floors[0].name = 'Unsaved local conflict';
remote = { ...remote, revision: remote.revision + 1, floors: structuredClone(remote.floors) };
remote.floors[0].name = 'Other page edit';
const remoteBefore = structuredClone(remote), beforeConflictCount = appends.length;
await assert.rejects(() => append(current, 'floor-ai-conflict'), /另一页面修改/);
assert.equal(appends.length, beforeConflictCount + 1);
assert.deepEqual(remote, remoteBefore, 'a real revision conflict changes neither existing data nor floor count');
assert.equal(hasPendingAiAppend(), false, 'a definitive 409 does not leave an uncertain commit');
assert.equal(current.floors[0].name, 'Unsaved local conflict', 'the stale edit is still available in the page');
await assertConflictBlocksWrites(current);
await assert.rejects(() => append(current, 'floor-ai-conflict-retry'), /另一页面修改/);
assert.equal(appends.length, beforeConflictCount + 1, 'unresolved conflict cannot blindly repeat the mutation');
await append(snapshotOf(await reloadProject()), 'floor-ai-resolved');
assert.equal(remote.activeFloorId, 'floor-ai-resolved', 'append resumes after reading the SQLite version');
assert.equal(remote.floors[0].name, 'Other page edit');

current = snapshotOf(remote); current.floors[0].name = 'Edits committed with lost reply';
let receipt;
await assert.rejects(() => appendAiFloor(current, (expected, snapshot) => {
  receipt = { ...commit('floor-ai-lost', expected, snapshot), alreadyApplied: true };
  throw new Error('fixture connection lost after commit');
}, applyScene, async () => null, 'lost'), /connection lost/);
assert.equal(hasPendingAiAppend(), true);
const uncertainPuts = puts.length, committedAppends = appends.length;
assert.equal((await persistLayout(current)).pendingAi, true, 'autosave pauses while commit status is uncertain');
assert.equal(puts.length, uncertainPuts, 'an old scene cannot erase the committed floor');
const freshPage = await import('../js/storage.js?after-lost-reply');
assert.equal(freshPage.hasPendingAiAppend(), false, 'a pending task ID belongs only to the page that submitted it');
assert.deepEqual(await freshPage.loadLayoutFromSqlite(), receipt.layout, 'a new page reads the committed floor directly from SQLite');
assert.equal(hasPendingAiAppend(), true, 'the original page still needs its own receipt');
await appendAiFloor(current, () => { throw new Error('must not append twice'); }, applyScene, async () => receipt, 'lost');
assert.equal(appends.length, committedAppends);
assert.equal(puts.length, uncertainPuts, 'receipt recovery requires no preliminary layout PUT');
assert.deepEqual(scene, receipt.layout);
assert.equal(hasPendingAiAppend(), false);
await appendAiFloor(snapshotOf(scene), () => { throw new Error('must not append twice'); }, applyScene, async () => receipt, 'lost');
assert.deepEqual(scene, receipt.layout, 'an already refreshed scene can resolve the same receipt idempotently');
const changed = snapshotOf(scene); changed.floors[0].name = 'Different unsaved edit';
await assert.rejects(() => appendAiFloor(changed, () => {}, applyScene, async () => receipt, 'lost'), /当前页面还有不同的修改/);
assert.equal(scene.floors[0].name, 'Edits committed with lost reply');
await assertConflictBlocksWrites(changed);

// Resolve the preceding deliberate mismatch by choosing the database version,
// then test a real uncertain commit followed by a separate page's newer edit.
await reloadProject();
current = snapshotOf(remote); current.floors[0].name = 'Local edit awaiting receipt';
await assert.rejects(() => appendAiFloor(current, (expected, snapshot) => {
  commit('floor-ai-late-conflict', expected, snapshot);
  throw new Error('fixture second lost reply');
}, applyScene, async () => null, 'late-conflict'), /second lost reply/);
assert.equal(hasPendingAiAppend(), true);
remote = { ...remote, revision: remote.revision + 1, floors: structuredClone(remote.floors) };
remote.floors[0].name = 'External follow-up';
const latestDatabase = structuredClone(remote), appendCountBeforeReceipt = appends.length;
await assert.rejects(() => appendAiFloor(current, () => { throw new Error('must not append twice'); }, applyScene,
  async () => ({ floorId: 'floor-ai-late-conflict', layout: structuredClone(remote), alreadyApplied: true }), 'late-conflict'), /当前页面还有不同的修改/);
assert.equal(hasPendingAiAppend(), false, 'a known applied receipt leaves uncertain mode so the wizard can close for export');
assert.equal(appends.length, appendCountBeforeReceipt, 'receipt conflict creates no additional floor');
assert.deepEqual(remote, latestDatabase, 'receipt conflict does not modify the latest database');
assert.equal(current.floors[0].name, 'Local edit awaiting receipt');
await assertConflictBlocksWrites(current);
assert.deepEqual(remote, latestDatabase, 'ordinary autosave cannot erase the committed floor or newer edits');
applyScene(await reloadProject());

const recoverySave = await persistLayout(snapshotOf(scene));
assert.equal(recoverySave.sqlite, true, 'ordinary saves resume after receipt resolution');
assert.equal(puts.at(-1).expected, latestDatabase.revision);
assert.equal(remote.floors.length, scene.floors.length);
assert.deepEqual(browserAccesses, [], 'initialization, AI appends and recovery never access browser storage');
console.log('AI storage: SQLite-only atomic append, queued revision checks, conflict guards, receipt recovery and idempotence passed');
