/** v5 layout parsing and revision-guarded persistence. */
import { strict as check } from 'node:assert';
import {
  layoutContentCount, loadLayoutFromSqlite, persistLayout, resolveSavedLayout,
  loadPreferences, savePreference, loadSettingsFromSqlite, saveSettingsToSqlite,
} from "../js/storage.js";
import { normalizeModelPalette } from "../js/model-palette.js";
import { LAYOUT_FORMAT_MESSAGE } from '../js/layout-schema.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  PASS ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL ${msg}`);
  }
}

const sampleWalls = [{ id: "w1", x1: -4, z1: -3, x2: 4, z2: -3 }];
const sampleFurn = [{ id: "f1", type: "sofa", x: 0, z: 0, rotY: 0 }];
const samplePalette = { wall: { color: '#00ab12', transparency: 0 }, floor: { color: '#cd23ab', transparency: 100 } };

{
  const defaults = normalizeModelPalette();
  assert(defaults.wall.color === '#668EB2' && defaults.floor.color === '#9DAFCD' &&
    defaults.wall.transparency === 70 && defaults.floor.transparency === 70, 'new layout palette defaults');
  const recovered = resolveSavedLayout({ version: 5, floors: [{ id: 'a', walls: sampleWalls }], modelPalette: { wall: { color: 'red', transparency: 100.5 } } });
  assert(JSON.stringify(recovered.modelPalette) === JSON.stringify(defaults), 'malformed finishes fall back to defaults');
  const saved = { version: 5, floors: [{ id: 'f', walls: sampleWalls }], modelPalette: samplePalette };
  const palette = resolveSavedLayout(saved).modelPalette;
  assert(palette.wall.color === '#00AB12' && palette.floor.color === '#CD23AB' &&
    palette.wall.transparency === 0 && palette.floor.transparency === 100, 'layout palette preserves both endpoints');
  palette.wall.color = '#111111';
  assert(samplePalette.wall.color === '#00ab12' && normalizeModelPalette().floor !== defaults.floor, 'palette snapshots are detached');
  assert(!resolveSavedLayout({ floors: [{}], modelPalette: samplePalette }), 'a palette alone cannot restore an empty layout');
}

{
  const floor = { id: 'current', walls: sampleWalls, furniture: sampleFurn };
  for (const bad of [null, {}, { floors: [floor] }, { version: 2, walls: sampleWalls },
    { version: 4, floors: [floor] }, { version: 5, floors: [{ ...floor, rooms: [{ id: 'old' }] }] }]) {
    check.equal(resolveSavedLayout(bad), null);
    check.equal(layoutContentCount(bad), 0);
  }
  const data = { version: 5, floors: [floor, { id: 'new', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } }], activeFloorId: 'new' };
  const loaded = resolveSavedLayout(data);
  check.equal(loaded.activeFloorId, 'new');
  check.equal(loaded.floors[1].floorBounds.maxX, 5);
  check.equal(layoutContentCount(data), 2);
  check.deepEqual(resolveSavedLayout({ version: 5, ...loaded }), loaded);
}

{
  const attempts = [];
  for (const key of ['localStorage', 'sessionStorage', 'indexedDB']) {
    Object.defineProperty(globalThis, key, { configurable: true, get() {
      attempts.push(key);
      throw new Error('Browser persistence disabled');
    } });
  }
  const layout = { version: 5, floors: [{ id: 'f', walls: sampleWalls }], modelPalette: samplePalette };
  assert(layoutContentCount(layout) === 1, 'saved floor content counted');
  const writes = [];
  const response = (data, status = 200) => ({ ok: status === 200, status, json: async () => data });
  globalThis.fetch = async () => response({ error: LAYOUT_FORMAT_MESSAGE }, 400);
  await check.rejects(loadLayoutFromSqlite, { message: LAYOUT_FORMAT_MESSAGE });
  globalThis.fetch = async () => response({ error: 'untrusted proxy details' }, 400);
  await check.rejects(loadLayoutFromSqlite, { message: 'SQLite request failed', status: 400 });
  let remote = { ...layout, revision: 40 };
  let mode = 'fail';
  globalThis.fetch = async (url, options) => {
    if (!options.method) return mode === 'invalid' ? response({}) : response(remote, mode === 'fail' ? 503 : 200);
    const expected = Number(options.headers['If-Match']);
    const body = JSON.parse(options.body);
    writes.push({ expected, body, url });
    if (mode === 'hang') {
      mode = 'ok';
      return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
    }
    if (mode === 'fail') return response({}, 503);
    if (mode === 'invalid') return response({});
    if (expected !== remote.revision) return response({ layout: remote }, 409);
    remote = { ...(body.layout || body), revision: remote.revision + 1 };
    return response({ ok: true, revision: remote.revision });
  };
  for (mode of ['fail', 'invalid']) {
    await check.rejects(loadLayoutFromSqlite);
    assert(!(await persistLayout(layout)).sqlite && !writes.length, 'startup failure prevents unguarded writes');
  }
  mode = 'ok';
  check.deepEqual(await loadLayoutFromSqlite(), remote);
  assert(!writes.length, 'reading does not trigger a write');
  for (mode of ['fail', 'invalid']) {
    const result = await persistLayout(layout);
    assert(!result.sqlite && !('local' in result), 'no fallback on a failed or malformed save response');
  }
  mode = 'hang';
  const [timeout, first, second] = await Promise.all([
    persistLayout(layout, { timeoutMs: 20 }),
    persistLayout({ ...layout, revision: 999, updatedAt: 'ignored' }),
    persistLayout({ ...layout, idSeq: 20 }),
  ]);
  assert(!timeout.sqlite && first.sqlite && second.sqlite, 'hung request releases queue for retry');
  check.deepEqual(writes.map(x => x.expected), [40, 40, 40, 40, 41]);
  assert(writes.every(x => !('revision' in x.body) && !('updatedAt' in x.body)), 'server assigns revision and time');
  assert(remote.revision === 42 && remote.idSeq === 20, 'only confirmed saves advance the revision');
  check.deepEqual(remote.modelPalette, layout.modelPalette);
  check.equal((await persistLayout(layout, { previous: remote })).revision, 43);
  check.equal(writes.at(-1).url, './api/layout/import');
  check.equal(writes.at(-1).body.previous.revision, 42);
  remote = { ...remote, revision: 44 };
  assert((await persistLayout(layout)).conflict, 'other page update triggers conflict');
  const count = writes.length;
  assert(!(await persistLayout(layout)).sqlite && writes.length === count, 'stale page cannot overwrite SQLite');
  await loadLayoutFromSqlite();
  check.equal((await persistLayout(layout)).revision, 45);

  const updates = [];
  globalThis.fetch = async (url, { method, body }) => {
    if (method === 'PUT') updates.push({ url, body: JSON.parse(body) });
    return response(method ? { ok: true } : { guided: true });
  };
  check.deepEqual(await loadPreferences(), { guided: true });
  await Promise.all([savePreference('deckExpanded', false), savePreference('deckExpanded', true)]);
  assert(await saveSettingsToSqlite({ haUrl: 'http://fixture.invalid', autoConnect: false }), 'HA settings use SQLite');
  check.deepEqual(updates.map(item => item.url), ['./api/preferences', './api/preferences', './api/settings']);
  check.deepEqual(updates.slice(0, 2).map(item => item.body.deckExpanded), [false, true]);
  globalThis.fetch = async () => response({}, 503);
  check.equal(await loadSettingsFromSqlite(), null);
  check.equal(await saveSettingsToSqlite({}), false);
  check.equal(await savePreference('guided', true), false);
  check.deepEqual(attempts, [], 'no browser storage access even during failures');
}

console.log(`\nLayout storage: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
