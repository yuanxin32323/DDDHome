/** SQLite storage shared by the HTTP API and atomic AI floor application. */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { normalizeModelPalette } from '../js/model-palette.js';
import { FLOOR_ARRAY_FIELDS, LAYOUT_FORMAT_MESSAGE, LAYOUT_VERSION, validateLayout } from '../js/layout-schema.js';

export { validateLayout };
export const EMPTY_LAYOUT = Object.freeze({ version: LAYOUT_VERSION, floors: [], activeFloorId: null,
  showDims: true, idSeq: 1, revision: 0, updatedAt: null });
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const invalid = message => { throw new RangeError(message); };
const json = value => JSON.stringify(value);
const parse = (raw, fallback) => { if (!raw) return fallback; try { return JSON.parse(raw); } catch { return fallback; } };
const integer = (value, fallback) => /^-?\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : fallback;

export class LayoutConflictError extends Error {
  constructor(message) { super(message); this.name = 'LayoutConflictError'; this.status = 409; }
}

function readPayload(raw) {
  const payload = parse(raw, null);
  if (payload == null) return null;
  validateLayout(payload);
  return payload;
}

// Missing or malformed recovery columns are not empty geometry. Never let a
// partial recovery become the next autosaved project.
function recoveryValue(raw) {
  if (typeof raw !== 'string') throw new Error('Missing SQLite recovery column');
  return JSON.parse(raw);
}

export class LayoutStore {
  constructor(dbPath) {
    this.dbPath = dbPath === ':memory:' ? dbPath : path.resolve(dbPath);
    if (this.dbPath !== ':memory:') mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.depth = 0; this.closed = false;
    try {
      this.db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS layout_history (
          revision INTEGER PRIMARY KEY, saved_at TEXT NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS floors (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_index INTEGER NOT NULL,
          walls TEXT NOT NULL DEFAULT '[]', furniture TEXT NOT NULL DEFAULT '[]',
          doors TEXT NOT NULL DEFAULT '[]', windows TEXT NOT NULL DEFAULT '[]',
          devices TEXT NOT NULL DEFAULT '[]', device_collections TEXT NOT NULL DEFAULT '[]',
          zones TEXT NOT NULL DEFAULT '[]', floor_bounds TEXT);`);
    } catch (error) { this.db.close(); throw error; }
  }

  getMeta(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value ?? null; }
  setMeta(key, value) { this.db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value)); }

  transaction(callback) {
    if (this.depth) return callback();
    this.db.exec('BEGIN IMMEDIATE'); this.depth++;
    try {
      const value = callback();
      if (value && typeof value.then === 'function') throw new TypeError('SQLite transaction callbacks must be synchronous');
      this.db.exec('COMMIT'); return value;
    } catch (error) { try { this.db.exec('ROLLBACK'); } catch {} throw error; }
    finally { this.depth--; }
  }

  saveLayout(data, expectedRevision = null) { return this.transaction(() => this.saveLayoutInTransaction(data, expectedRevision)); }

  importLayout({ layout, previous }, expectedRevision) {
    validateLayout(previous);
    return this.transaction(() => {
      const saved = this.saveLayoutInTransaction(layout, expectedRevision);
      // Include accepted edits from this page that haven't reached autosave yet.
      this.setMeta('layout_import_backup', json(previous));
      return saved;
    });
  }

  loadImportBackup() { return readPayload(this.getMeta('layout_import_backup')); }
  listVersions() {
    return this.db.prepare('SELECT revision, saved_at AS savedAt FROM layout_history ORDER BY revision DESC').all();
  }
  loadVersion(revision) {
    const row = this.db.prepare('SELECT payload FROM layout_history WHERE revision=?').get(revision);
    return readPayload(row?.payload);
  }
  hasImportBackup() { return !!this.db.prepare("SELECT 1 FROM meta WHERE key='layout_import_backup'").get(); }

  saveLayoutInTransaction(input, expectedRevision = null) {
    validateLayout(input);
    const data = { ...input }, { floors } = data;
    if (data.modelPalette !== undefined) data.modelPalette = normalizeModelPalette(data.modelPalette);
    const metadataRevision = integer(this.getMeta('revision'), 0);
    const rawCurrent = this.getMeta('payload_json'), payload = readPayload(rawCurrent);
    // Recover v5 rows when the JSON snapshot is unreadable; keep the revision guard.
    const current = payload ?? this.loadFloorRows();
    const candidateRevision = payload?.revision ?? metadataRevision;
    const currentRevision = Number.isSafeInteger(candidateRevision) ? candidateRevision : 0;
    if (expectedRevision != null && expectedRevision !== currentRevision) throw new LayoutConflictError('layout changed; synchronize before applying');
    const revision = data.revision ?? currentRevision + 1;
    if (!Number.isSafeInteger(revision)) invalid('layout revision limit reached');
    if (revision < currentRevision) throw new LayoutConflictError(`stale revision ${revision}; current revision is ${currentRevision}`);
    if (revision === currentRevision && rawCurrent && !payload) {
      throw new LayoutConflictError(`revision ${revision} conflicts with an unreadable stored layout`);
    }
    if (revision === currentRevision && (payload || current.floors.length)) {
      const { updatedAt: _old, ...oldContent } = current, { updatedAt: _new, ...newContent } = data;
      if (!isDeepStrictEqual(oldContent, newContent)) throw new LayoutConflictError(`revision ${revision} conflicts with the stored layout`);
    }
    if (revision > currentRevision && current.floors.length) {
      this.db.prepare('INSERT OR IGNORE INTO layout_history VALUES(?,?,?)')
        .run(currentRevision, current.updatedAt || new Date().toISOString(), json(current));
      this.db.exec('DELETE FROM layout_history WHERE revision NOT IN (SELECT revision FROM layout_history ORDER BY revision DESC LIMIT 20)');
    }
    data.revision = revision; data.updatedAt ||= new Date().toISOString();
    this.db.exec('DELETE FROM floors');
    const insert = this.db.prepare('INSERT INTO floors(id,name,sort_index,walls,furniture,doors,windows,devices,device_collections,zones,floor_bounds) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    floors.forEach((floor, index) => insert.run(floor.id, String(floor.name || `${index + 1}F`), index,
      ...FLOOR_ARRAY_FIELDS.map(key => json(floor[key] || [])), floor.floorBounds ? json(floor.floorBounds) : null));
    this.setMeta('version', LAYOUT_VERSION);
    this.setMeta('active_floor_id', data.activeFloorId || floors[0]?.id || '');
    this.setMeta('show_dims', data.showDims ? '1' : '0'); this.setMeta('id_seq', data.idSeq || 1);
    this.setMeta('model_palette', json(data.modelPalette ?? null));
    this.setMeta('floor_display_order', json(Object.fromEntries(floors.filter(f => finite(f.displayOrder)).map(f => [String(f.id), f.displayOrder]))));
    this.setMeta('floor_options', json(Object.fromEntries(floors.map(f => [String(f.id), Object.fromEntries(['floorHeight', 'sceneTags'].filter(key => key in f).map(key => [key, f[key]]))]))));
    this.setMeta('revision', revision); this.setMeta('updated_at', data.updatedAt); this.setMeta('payload_json', json(data));
    return { ok: true, floors: floors.length, revision, updatedAt: data.updatedAt };
  }

  loadLayout() {
    return readPayload(this.getMeta('payload_json')) ?? this.loadFloorRows();
  }

  loadFloorRows() {
    const version = this.getMeta('version');
    if (version != null && integer(version) !== LAYOUT_VERSION) invalid(LAYOUT_FORMAT_MESSAGE);
    const rows = this.db.prepare('SELECT * FROM floors ORDER BY sort_index,name').all();
    const revision = integer(this.getMeta('revision'), 0);
    if (!rows.length) {
      if (this.getMeta('payload_json') != null || version != null) throw new Error('No readable layout or recovery rows');
      return { ...structuredClone(EMPTY_LAYOUT), revision };
    }
    if (version == null) invalid(LAYOUT_FORMAT_MESSAGE);
    const rawDisplay = parse(this.getMeta('floor_display_order'), {}), rawOptions = parse(this.getMeta('floor_options'), {});
    const display = record(rawDisplay) ? rawDisplay : {}, options = record(rawOptions) ? rawOptions : {};
    const floors = rows.map(row => {
      const savedOptions = record(options[row.id]) ? options[row.id] : {};
      return { id: row.id, name: row.name,
        ...(Object.hasOwn(display, row.id) ? { displayOrder: display[row.id] } : {}),
        ...Object.fromEntries(['floorHeight', 'sceneTags'].filter(key => Object.hasOwn(savedOptions, key)).map(key => [key, savedOptions[key]])),
        ...Object.fromEntries(FLOOR_ARRAY_FIELDS.map(key => [key, recoveryValue(row[key === 'deviceCollections' ? 'device_collections' : key])])),
        floorBounds: row.floor_bounds === null ? null : recoveryValue(row.floor_bounds) };
    });
    const palette = parse(this.getMeta('model_palette'), null);
    const layout = { version: LAYOUT_VERSION, floors, activeFloorId: this.getMeta('active_floor_id') || floors[0].id,
      ...(palette ? { modelPalette: normalizeModelPalette(palette) } : {}),
      showDims: this.getMeta('show_dims') === '1', idSeq: integer(this.getMeta('id_seq'), 1),
      revision, updatedAt: this.getMeta('updated_at') };
    validateLayout(layout);
    return layout;
  }

  clearLayout(expectedRevision = null) {
    return this.transaction(() => {
      const current = this.loadLayout().revision;
      if (expectedRevision != null && expectedRevision !== current) throw new LayoutConflictError('layout changed');
      // A tab opened before the reset must never match a subsequent project.
      if (!Number.isSafeInteger(current + 1)) invalid('layout revision limit reached');
      this.db.exec("DELETE FROM floors; DELETE FROM layout_history; DELETE FROM meta WHERE key NOT IN ('app_settings', 'app_preferences')");
      this.setMeta('revision', current + 1);
    });
  }

  loadPreferences() { return parse(this.getMeta('app_preferences'), {}); }
  savePreferences(patch) {
    if (!record(patch)) invalid('invalid preferences');
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'guided' || key === 'deckExpanded' || key === 'editorPreviewExpanded') {
        if (typeof value !== 'boolean') invalid('invalid boolean preference');
      } else if (key !== 'labelStyle' || typeof value !== 'string' || !/^[a-z-]{1,32}$/.test(value)) {
        invalid('invalid preference');
      }
    }
    return this.transaction(() => {
      this.setMeta('app_preferences', json({ ...this.loadPreferences(), ...patch }));
      return { ok: true };
    });
  }

  loadSettings() { return parse(this.getMeta('app_settings'), {}); }
  saveSettings(data) {
    if (!record(data) || typeof (data.haUrl ?? '') !== 'string' || typeof (data.token ?? '') !== 'string') invalid('invalid settings');
    return this.transaction(() => {
      const previous = this.loadSettings();
      this.setMeta('app_settings', json({ haUrl: (data.haUrl || '').trim(), token: data.token || previous?.token || '', autoConnect: !!data.autoConnect }));
      return { ok: true };
    });
  }
  close() { if (!this.closed) { this.closed = true; this.db.close(); } }
}
