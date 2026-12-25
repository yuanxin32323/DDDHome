/** Node AI gateway integration: fake provider + temporary SQLite, never real HA or keys. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { inflateSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { testApplication } from './server-test-helpers.mjs';
import { AIService, MAX_JOB_LOGS, visionProbe } from '../server/ai-service.mjs';
import { validateRecognition, validateFloor } from '../server/ai-geometry.mjs';
import { qualityFixtures } from './ai-quality-fixtures.mjs';
import { compileFloorDraft } from '../js/ai-floor-plan.js';
import { furnitureMetrics } from '../js/ai-preview.js';

function recognition() {
  return { version: 1, walls: [['a', 5, 5, 59, 5], ['b', 59, 5, 59, 27], ['c', 59, 27, 5, 27], ['d', 5, 27, 5, 5]]
    .map(([id, x1, y1, x2, y2]) => ({ id, x1, y1, x2, y2 })), openings: [],
  rooms: [{ id: 'r', name: '测试区域', x: 30, y: 15 }], furniture: [], dimensions: [], warnings: [] };
}
function floor() {
  return { name: 'AI 新楼层', floorHeight: 2.4,
    walls: [['a', 0, 0, 8, 0], ['b', 8, 0, 8, 5], ['c', 8, 5, 0, 5], ['d', 0, 5, 0, 0]]
      .map(([id, x1, z1, x2, z2]) => ({ id, x1, z1, x2, z2, height: 2.4, thickness: .12 })),
    doors: [{ id: 'door', wallId: 'a', x: 3, z: 0, width: .9, height: 2.05, rotY: 0 }], windows: [],
    zones: [{ id: 'room', name: '客厅', x: 4, z: 2, entityId: null,
      points: [[0,0],[8,0],[8,5],[0,5]].map(([x,z]) => ({x,z})) }],
    furniture: [{ id: 'sofa', type: 'sofa', x: 4, z: 3, rotY: 0, scale: { x: 1, y: 1, z: 1 } }] };
}
const calibration = { a: { x: 5, y: 5 }, b: { x: 59, y: 5 }, metres: 8, confirmed: true };

async function fixture(t, options = {}) {
  const provider = { mode: 'normal', responses: [], seen: [], release: null };
  provider.server = createServer(async (req, res) => {
    provider.seen.push(req.url);
    const send = (status, value) => { if (!res.destroyed) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); } };
    if (req.method === 'GET') return send(provider.mode === 'models_unavailable' ? 404 : 200,
      { data: [{ id: 'fixture-vision' }, { id: 'fixture-vision' }, { id: 'fixture-other' }] });
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()); provider.lastBody = body;
    provider.started?.(body.messages[0].content[0].text);
    const mode = provider.responses.shift() ?? provider.mode;
    if (mode === 'wait') await new Promise(resolve => { provider.release = resolve; });
    if (mode === 'timeout') await new Promise(resolve => setTimeout(resolve, 200));
    if (['401', '403', '429', '502', '503', '504'].includes(mode)) return send(Number(mode), { error: 'DO_NOT_ECHO_PROVIDER_SECRET' });
    if (mode === 'no_stream' && body.stream) return send(422, { error: 'streaming not supported' });
    if (mode.startsWith?.('sse')) {
      const data = recognition();
      data.rooms[0].name = '客餐厅';
      const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({choices:[{index:0, delta, finish_reason}]}) + '\r\n\r\n';
      const text = JSON.stringify(data);
      const stream = Buffer.from(': keepalive\r\n\r\n' + chunk({ reasoning_content: 'DO_NOT_ECHO_REASONING' })
        + chunk({ content: text.slice(0, 50) }) + chunk({ content: [
          { type: 'reasoning', text: 'DO_NOT_ECHO_REASONING' }, { type: 'text', text: text.slice(50) },
        ] }));
      const cut = stream.indexOf('客') + 1;
      res.writeHead(200, {'content-type': 'text/event-stream; charset=utf-8'});
      res.write(stream.subarray(0,cut));
      await new Promise(resolve => setTimeout(resolve, 5));
      res.write(stream.subarray(cut));
      if (mode === 'sse_short') return res.end();
      if (mode === 'sse_malformed') return res.end('data: {"choices":{"find":true}}\n\n');
      if (mode === 'sse_stop') return res.end(chunk({}, 'stop'));
      if (mode === 'sse_error') return res.end('data: {"error":{"message":"DO_NOT_ECHO_PROVIDER_SECRET"}}\n\n');
      if (mode === 'sse_wait') await new Promise(resolve => { provider.release = resolve; });
      res.end(chunk({}, mode === 'sse_length' ? 'length' : 'stop') + 'data: {"choices":[]}\n\ndata: [DONE]\n\n');
      return;
    }
    if (mode === 'redirect') { res.writeHead(302, { location: `http://127.0.0.1:${provider.server.address().port}/leak-target` }); res.end(); return; }
    if (mode === 'no_json_mode' && 'response_format' in body) return send(400, { error: 'unsupported response_format' });
    let result = typeof mode === 'object' ? mode : recognition();
    if (mode === 'invalid_geometry') result.walls[0].x1 = null;
    if (body.messages[0].content[0].text.includes('two-color rectangle')) {
      const bytes = Buffer.from(body.messages[0].content[1].image_url.url.split(',')[1], 'base64'), compressed = [];
      for (let offset = 8; offset < bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        if (bytes.subarray(offset + 4, offset + 8).toString() === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
        offset += length + 12;
      }
      const raw = inflateSync(Buffer.concat(compressed));
      const palette = { '240,20,20': 'red', '20,40,240': 'blue', '20,200,30': 'green', '245,220,20': 'yellow' };
      result = { colors: mode === 'no_vision' ? [] : [palette[[...raw.subarray(1, 4)].join(',')], palette[[...raw.subarray(97, 100)].join(',')]] };
    }
    send(200, { choices: [{ finish_reason: mode === 'truncated' ? 'length' : 'stop',
      message: { content: mode === 'invalid_json' ? '{broken' : JSON.stringify(result) } }] });
  });
  await new Promise(resolve => provider.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { provider.release?.(); provider.server.closeAllConnections(); await new Promise(resolve => provider.server.close(resolve)); });
  const app = await testApplication(t, options);
  const base = `http://127.0.0.1:${provider.server.address().port}/gateway/v1`;
  await app.ai.saveSettings({ baseUrl: base, apiKey: 'fixture-key-only', model: 'fixture-vision' });
  const image = visionProbe().image;
  return { ...app, provider, providerBase: base, image,
    async newJob(wait = true, mode) {
      const job = await app.ai.createJob({ image, width: 64, height: 32, ...(mode ? { mode } : {}) });
      if (wait) await app.ai.worker;
      return app.ai.job(job.id);
    } };
}

function seedLayout(store) {
  store.saveLayout({ version: 5, activeFloorId: 'existing-one', idSeq: 1, floors: [
    { id: 'existing-one', name: '保留楼层', walls: [{ id: 'wall-1', x1: 0, z1: 0, x2: 3, z2: 0 }],
      devices: [{ id: 'kept-device', type: 'light', entityId: 'light.fixture', x: 1, z: 1 }],
      sceneTags: [{ id: 'kept-scene', name: '测试场景', entityId: 'scene.fixture' }] },
    { id: 'existing-two', name: '第二层', walls: [], floorBounds: { minX: 0, maxX: 4, minZ: 0, maxZ: 4 } },
  ] }); return store.loadLayout();
}

test('AI settings stay masked, blank key retains it and host changes require a new choice', async t => {
  const { ai, store, providerBase } = await fixture(t);
  assert.ok(!JSON.stringify(ai.settings()).includes('fixture-key-only'));
  ai.saveSettings({ baseUrl: providerBase, apiKey: '', model: 'fixture-other' });
  assert.equal(ai.settings({ secret: true }).apiKey, 'fixture-key-only');
  assert.throws(() => ai.saveSettings({ baseUrl: 'http://localhost:9999/v1', model: 'other' }));
  store.clearLayout(); assert.equal(ai.settings().hasApiKey, true);
  ai.saveSettings({ baseUrl: providerBase, model: 'fixture-vision', clearApiKey: true });
  assert.equal(ai.settings().hasApiKey, false);
});

test('AI validates URL and submitted image before making a request', async t => {
  const { ai, image, provider } = await fixture(t);
  for (const baseUrl of ['file:///etc/passwd', 'https://user:secret@example.invalid/v1', 'https://example.invalid?key=secret',
    'https://example.invalid/v1/chat/completions', 'http://host:invalid']) {
    assert.throws(() => ai.saveSettings({ baseUrl, model: 'fixture', apiKey: 'fixture-key' }));
  }
  for (const body of [{ image: 'https://example.invalid/private.png', width: 64, height: 32 },
    { image, width: 5000, height: 32 }, { image, width: 65, height: 32 }]) await assert.rejects(async () => ai.createJob(body));
  assert.equal(provider.seen.length, 0);
});

test('model catalog, actual color-image probe and JSON-option fallback', async t => {
  const { ai, provider } = await fixture(t);
  assert.deepEqual((await ai.models()).models, ['fixture-other', 'fixture-vision']);
  assert.equal((await ai.test()).visionVerified, true);
  assert.ok(provider.seen.every(route => route.startsWith('/gateway/v1/')));
  provider.mode = 'no_json_mode'; assert.equal((await ai.test()).visionVerified, true);
  assert.equal('response_format' in provider.lastBody, false);
  provider.mode = 'no_vision'; await assert.rejects(() => ai.test(), error => error.code === 'vision_not_verified');
  provider.mode = 'models_unavailable'; await assert.rejects(() => ai.models());
  assert.equal(ai.settings().model, 'fixture-vision');
});

test('streamed recognition joins UTF-8 deltas and never accepts interrupted JSON or logs reasoning', async t => {
  const app = await fixture(t);
  app.provider.mode = 'sse';
  const success = await app.newJob(true, 'structure');
  assert.equal(app.provider.lastBody.stream, true);
  assert.equal(success.recognition.rooms[0].name, '客餐厅');
  assert.ok(success.logs.some(l => l.message.includes('流式')));
  assert.ok(!JSON.stringify(success).includes('DO_NOT_ECHO'));
  app.provider.mode = 'sse_stop';
  assert.equal((await app.newJob()).status, 'ready');
  for (const [mode, code] of [['sse_short', 'stream_interrupted'], ['sse_error', 'stream_interrupted'],
    ['sse_length', 'truncated_output'], ['sse_malformed', 'invalid_response'], ['502', 'gateway_error']]) {
    app.provider.mode = mode;
    const before = app.provider.seen.length;
    const job = await app.newJob();
    assert.equal(job.code, code);
    assert.equal(job.recognition,null);
    assert.equal(app.provider.seen.length, before+1);
    assert.ok(!JSON.stringify(job).includes('DO_NOT_ECHO'));
    if (mode === '502') assert.match(job.error,/HTTP 502/);
  }
});

test('only recover unambiguous sibling lists in model structure, never relax item validation', async t => {
  const app = await fixture(t);
  const { version, walls, rooms } = recognition();
  const packed = { version, walls, openings: [[], 'rooms', rooms, 'dimensions:[]', 'warnings:[]}'] };
  app.provider.responses.push(packed, { version, furniture: [] });
  const job = await app.newJob(true, 'layered');
  assert.equal(job.status, 'ready');
  assert.deepEqual(job.recognition.rooms, rooms);
  assert.deepEqual(job.recognition.openings, []);
  assert.ok(job.logs.some(l => l.message.includes('误嵌套')));
  assert.throws(() => validateRecognition(packed, 64, 32));
  for (const invalid of [{ ...packed, rooms }, ...[
    [[], 'rooms', rooms, 'rooms:[]'], [[], 'rooms'], [[], 'unknown:[]'], [[], 'furniture', []],
    [[], 'rooms', [{ ...rooms[0], x: 1000 }]], [[{ id: 'bad' }], 'rooms', rooms],
  ].map(openings => ({ version, walls, openings }))]) {
    app.provider.responses.push(invalid);
    assert.equal((await app.newJob(true, 'structure')).code, 'invalid_output');
  }
});

test('stream and JSON mode compatibility downgrade once each on explicit rejection', async t => {
  const app = await fixture(t);
  app.provider.responses.push('no_stream','no_json_mode','normal');
  const job = await app.newJob();
  assert.equal(job.status,'ready');
  assert.equal(app.provider.seen.length,3);
  assert.equal(app.provider.lastBody.stream,false);
  assert.equal('response_format' in app.provider.lastBody,false);
});

test('failed furniture transport identifies the cause and preserves the first response without resending it', async t => {
  const app = await fixture(t);
  for (const [mode, reason] of [['sse_short', '响应流提前中断'], ['502', '网关']]) {
    app.provider.responses.push('sse', mode);
    const before = app.provider.seen.length;
    const job = await app.newJob(true, 'layered');
    assert.equal(job.status, 'ready');
    assert.equal(job.recognition.rooms[0].name, '客餐厅');
    assert.deepEqual(job.recognition.furniture, []);
    assert.equal(app.provider.seen.length, before + 2);
    assert.ok(job.logs.some(l => l.stage === 'furniture' && l.message.includes(reason)));
  }
});

test('deadline covers reading the stream, not just the initial response headers', async t => {
  const app = await fixture(t,{requestTimeoutMs:200});
  app.provider.mode = 'sse_wait';
  const job = await app.newJob();
  assert.equal(job.code,'timeout');
  assert.equal(job.recognition,null);
});

test('provider errors are sanitized and redirects do not receive credentials', async t => {
  const { ai, provider } = await fixture(t);
  for (const mode of ['401', '403', '429', '503', 'invalid_json', 'truncated', 'redirect']) {
    provider.mode = mode;
    await assert.rejects(() => ai.test(), error => {
      assert.ok(!error.message.includes('DO_NOT_ECHO') && !error.message.includes('fixture-key-only')); return true;
    });
  }
  assert.ok(!provider.seen.includes('/leak-target'));
});

test('latest task restores SQLite corrections and does not revive a superseded task', async t => {
  const app = await fixture(t);
  const latest = async () => {
    const response = await app.request('/api/ai/jobs/latest');
    assert.equal(response.status, 200);
    return response.json().job;
  };
  assert.equal(await latest(), null);
  const first = await app.newJob();
  const job = await app.newJob();
  const draft = { recognition: job.recognition, name: '项目中保存的草稿', floorHeight: 2.8, calibration };
  app.ai.saveDraft(job.id, { draft, draftRevision: 0 });
  app.ai.saveDraft(first.id, { draft, draftRevision: 0 });
  assert.deepEqual(await latest(), app.ai.job(job.id), 'an edit in an older tab does not change the latest task');
  app.ai.cancel(job.id);
  assert.equal(await latest(), null);
  const next = await app.newJob(), original = seedLayout(app.store);
  app.ai.apply(next.id, { expectedRevision: original.revision, floor: floor(), calibration });
  assert.equal(await latest(), null);
});

const chair = { id: 'chair', type: 'officeChair', name: '办公椅', x: 21, y: 12, width: 5, depth: 4 };

test('structure-only and legacy modes each make one call; inferred doors and explicit options survive draft restore', async t => {
  const app = await fixture(t), { ai, provider } = app;
  const upload = { image: app.image, width: 64, height: 32 };
  assert.deepEqual((await app.request('/api/ai/jobs/latest')).json(), { job: null, supportsLayered: true });
  for (const mode of [null, 'legacy', true, 'invalid']) {
    assert.equal((await app.request('/api/ai/jobs', 'POST', { ...upload, mode })).status, 400);
  }
  const stale = await app.request('/api/ai/jobs', 'POST', { ...upload, mode: 'layered',
    expectedConnection: { baseUrl: 'http://provider.example.invalid/v1', model: 'stale' } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json().code, 'connection_changed');
  assert.equal(provider.seen.length, 0);
  const plan = recognition();
  plan.furniture.push(chair);
  plan.openings.push({ id: 'd1', wallId: 'a', type: 'door', inferred: true, x: 19, y: 5, width: 8 });
  provider.responses.push(plan, plan);
  const legacy = await app.newJob();
  assert.equal(legacy.mode, undefined); assert.equal(legacy.recognition.furniture.length, 1);
  const response = await app.request('/api/ai/jobs', 'POST', { ...upload, mode: 'structure' });
  assert.equal(response.status, 202); assert.equal(response.json().mode, 'structure');
  await ai.worker;
  const job = ai.job(response.json().id);
  assert.equal(provider.seen.length, 2); assert.equal(job.status, 'ready');
  assert.match(provider.lastBody.messages[0].content[0].text, /STRUCTURE ONLY/);
  assert.deepEqual(job.recognition.furniture, []); assert.match(job.recognition.openings[0].name, /推测/);
  assert.equal((await app.request(`/api/ai/jobs/${job.id}/skip-furniture`, 'POST', {})).status, 409);
  const draft = { recognition: job.recognition, autoRepair: true, includeFurniture: false };
  ai.saveDraft(job.id, { draftRevision: 0, draft });
  const saved = ai.latestJob().draft;
  assert.equal(saved.autoRepair, true); assert.equal(saved.includeFurniture, false);
  assert.equal(saved.recognition.openings[0].inferred, true);
  for (const key of ['autoRepair', 'includeFurniture']) {
    assert.throws(() => ai.saveDraft(job.id, { draftRevision: 1, draft: { ...draft, [key]: 'false' } }));
  }
  assert.equal(ai.job(job.id).draftRevision, 1);
});

test('layered recognition keeps structural authority, snapshots settings, handles conflicting IDs and isolates bad optional items', async t => {
  const app = await fixture(t), { provider, ai } = app;
  const first = { ...recognition(), furniture: [{ width: null }] };
  const second = { version: 1, walls: [], rooms: ['DO_NOT_ECHO'], warnings: ['DO_NOT_ECHO'], devices: [{}],
    furniture: [{ ...chair, id: 'a', entityId: 'DO_NOT_ECHO' }, { ...chair, id: 'ai-furniture-1', type: 'unknown' },
      { ...chair, id: 'bad', height: 0 }, { ...chair, x: 90 }, null] };
  provider.responses.push(first, second);
  const prompts = [];
  provider.started = prompt => {
    prompts.push(prompt);
    if (prompts.length === 1) ai.saveSettings({ baseUrl: app.providerBase, model: 'next-job' });
  };
  const job = await app.newJob(true, 'layered');
  assert.equal(job.status, 'ready'); assert.equal(job.mode, 'layered');
  assert.equal(prompts.length, 2); assert.match(prompts[0], /STRUCTURE ONLY/); assert.match(prompts[1], /FURNITURE ONLY/);
  assert.equal(provider.lastBody.model, 'fixture-vision'); assert.equal(provider.lastBody.messages[0].content[1].image_url.url, app.image);
  assert.deepEqual(job.recognition.walls, validateRecognition(recognition(), 64, 32).walls);
  assert.deepEqual(job.recognition.rooms, first.rooms);
  assert.equal(job.recognition.furniture.length, 2);
  assert.equal(job.recognition.furniture[0].type, chair.type);
  assert.equal(job.recognition.furniture[1].type, 'unknown');
  assert.match(job.recognition.warnings[0], /跳过/);
  assert.deepEqual(validateRecognition(job.recognition, 64, 32), job.recognition);
  assert.equal(job.logs.filter(entry => entry.stage === 'request').length, 2);
  assert.equal(job.logs.at(-1).stage, 'ready');
  assert.doesNotMatch(JSON.stringify(job), /DO_NOT_ECHO|fixture-key-only|data:image/);
  provider.responses.push('invalid_geometry');
  assert.equal((await app.newJob(true, 'layered')).status, 'failed');
  assert.equal(provider.seen.length, 3, 'no furniture request after invalid structure');
});

test('both furniture prompts use model-local axes and neither accepts provider-facing locks', async t => {
  const app = await fixture(t);
  const input = { ...recognition(), autoOrient: false, furniture: [
    { ...chair, rotation: 270, facingLocked: true },
    { ...chair, id: 'cabinet', type: 'wardrobe', width: 4, depth: 11, rotation: 90, facingLocked: 'injected' },
  ] };
  app.provider.responses.push(input, recognition(), { version: 1, furniture: input.furniture });
  for (const mode of [undefined, 'layered']) {
    const job = await app.newJob(true, mode);
    assert.equal(job.status, 'ready');
    assert.equal(Object.hasOwn(job.recognition, 'autoOrient'), false);
    assert.deepEqual(job.recognition.furniture, input.furniture.map(({ facingLocked, ...item }) => item));
    const prompt = app.provider.lastBody.messages[0].content[0].text;
    assert.match(prompt, /wardrobe, sideboard, rack: RIGHT \/ DOWN \/ LEFT \/ UP/);
    const down = prompt.split('\n').find(row => row.includes(': DOWN / LEFT / UP / RIGHT'));
    for (const type of ['counter', 'fridge', 'sink', 'toilet', 'desk', 'tv', 'bed', 'sofa', 'officeChair', 'wallAc']) {
      assert.ok(down?.slice(2).split(':')[0].split(', ').includes(type), type + ' should face down at 0°');
    }
    assert.match(prompt, /Local X \(width\) is cabinet depth/);
    assert.match(prompt, /freestanding island independent of walls/);
    assert.match(prompt, /desk and chair face each other/);
  }
});

test('orientation options are strictly boolean, draft-only and round-trip without changing the recognition', async t => {
  const app = await fixture(t);
  const layout = seedLayout(app.store);
  const input = { ...recognition(), furniture: [chair, { ...chair, id: 'chair2' }, { ...chair, id: 'chair3' }] };
  app.provider.responses.push(input);
  const job = await app.newJob();
  const route = '/api/ai/jobs/' + job.id;
  const save = (draft, draftRevision) => app.request(route + '/draft', 'PUT', { draft, draftRevision });
  const draft = { recognition: structuredClone(job.recognition), autoOrient: false };
  draft.recognition.furniture[0].facingLocked = true;
  draft.recognition.furniture[1].facingLocked = false;
  draft.recognition.walls[0].facingLocked = true;
  assert.equal((await save(draft, 0)).status, 200);
  const saved = (await app.request(route)).json();
  assert.equal(saved.draft.autoOrient, false);
  assert.deepEqual(saved.draft.recognition.furniture, draft.recognition.furniture);
  assert.equal(Object.hasOwn(saved.draft.recognition.walls[0], 'facingLocked'), false);
  assert.deepEqual(saved.recognition, job.recognition);
  for (const invalid of [0, 1, null, 'false', [], {}]) {
    const bad = structuredClone(draft); bad.recognition.furniture[0].facingLocked = invalid;
    assert.equal((await save(bad, 1)).status, 400);
    assert.equal((await save({ ...draft, autoOrient: invalid }, 1)).status, 400);
  }
  assert.deepEqual(app.ai.latestJob(), saved, 'invalid changes leave the saved draft and revision intact');
  draft.autoOrient = true; draft.recognition.furniture[0].facingLocked = false;
  assert.equal((await save(draft, 1)).status, 200);
  assert.equal(app.ai.latestJob().draft.autoOrient, true);
  assert.equal(app.ai.latestJob().draft.recognition.furniture[0].facingLocked, false);
  const proposed = floor(); proposed.autoOrient = true; proposed.furniture[0].facingLocked = true;
  proposed.furniture[0].rotY = -Math.PI / 2;
  const applied = app.ai.apply(job.id, { draftRevision: 2, expectedRevision: layout.revision, calibration, floor: proposed });
  assert.equal(applied.layout.floors.at(-1).furniture[0].rotY, -Math.PI / 2);
  assert.doesNotMatch(JSON.stringify(app.store.loadLayout()), /facingLocked|autoOrient/);
});

test('failed, malformed, empty and unsupported furniture never discard the first pass', async t => {
  const app = await fixture(t);
  for (const [response, reason] of [
    ['503', /未成功/], ['invalid_json', /不可用/], ['truncated', /不可用/],
    [{ version: 1, furniture: [null] }, /不可用/], [{ version: 1, furniture: Array(301).fill(chair) }, /不可用/],
    [{ version: 1, furniture: [] }, /未识别/], [{ version: 1, furniture: [{ ...chair, type: 'unknown' }] }, /未匹配/],
  ]) {
    app.provider.responses.push('normal', response);
    const job = await app.newJob(true, 'layered');
    assert.equal(job.status, 'ready'); assert.equal(job.error, null);
    assert.equal(job.recognition.walls.length, 4);
    assert.match(job.recognition.warnings[0], reason);
    assert.equal(job.logs.at(-2).level, 'warning'); assert.equal(job.logs.at(-1).stage, 'ready');
    assert.doesNotMatch(JSON.stringify(job), /DO_NOT_ECHO|fixture-key-only|data:image/);
  }
});

test('furniture timeout and compatibility retry are localized to the second pass', async t => {
  const app = await fixture(t, { requestTimeoutMs: 120 });
  app.provider.responses.push('normal', 'timeout');
  const timedOut = await app.newJob(true, 'layered');
  assert.equal(timedOut.status, 'ready'); assert.match(timedOut.recognition.warnings[0], /超时/);
  assert.equal(timedOut.recognition.walls.length, 4);
  app.provider.responses.push('normal', 'no_json_mode', { version: 1, furniture: [chair] });
  const compatible = await app.newJob(true, 'layered');
  assert.equal(compatible.status, 'ready');
  assert.equal(compatible.recognition.furniture[0].type, chair.type);
  assert.equal(compatible.logs.at(-2).level, 'success');
  assert.equal(compatible.logs.filter(entry => entry.stage === 'request' && entry.level === 'info').length, 3);
  assert.equal('response_format' in app.provider.lastBody, false);
});

async function pendingFurniture(app) {
  app.provider.responses.push('normal', 'wait');
  const started = new Promise(resolve => { app.provider.started = prompt => { if (prompt.includes('FURNITURE ONLY')) resolve(); }; });
  const job = await app.newJob(false, 'layered');
  assert.throws(() => app.ai.skipFurniture(job.id), error => error.code === 'not_ready');
  await started;
  return app.ai.job(job.id);
}

test('skip-furniture publishes the checked structure once, keeps the image, and cannot resurrect cancellation', { timeout: 5000 }, async t => {
  const app = await fixture(t), first = await pendingFurniture(app);
  assert.equal(first.status, 'running'); assert.equal(first.recognition.walls.length, 4);
  assert.throws(() => app.ai.saveDraft(first.id, { draftRevision: 0, draft: { recognition: first.recognition } }), error => error.code === 'not_ready');
  const skip = id => app.request(`/api/ai/jobs/${id}/skip-furniture`, 'POST', {});
  const response = await skip(first.id), ready = response.json();
  assert.equal(response.status, 200); assert.equal(ready.status, 'ready');
  assert.match(ready.logs.at(-2).message, /跳过/); assert.deepEqual(ready.recognition, first.recognition);
  app.provider.release(); await app.ai.worker;
  assert.deepEqual(app.ai.job(first.id), ready);
  assert.equal(app.ai.job(first.id, { image: true }).image, app.image);
  const second = await pendingFurniture(app);
  assert.deepEqual((await skip(first.id)).json(), ready, 'repeated skip does not abort a different running job');
  assert.equal(app.ai.job(second.id).status, 'running');
  app.ai.cancel(second.id); app.provider.release(); await app.ai.worker;
  assert.equal((await skip(second.id)).status, 409);
  const cancelled = app.ai.job(second.id);
  assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.recognition, null);
  assert.equal(cancelled.logs.at(-1).stage, 'cancelled');
  assert.throws(() => app.ai.job(second.id, { image: true }), error => error.status === 410);
});

test('shutdown during furniture keeps the first pass available for review', { timeout: 5000 }, async t => {
  const app = await fixture(t), partial = await pendingFurniture(app);
  await app.ai.close(); app.provider.release();
  const ready = app.ai.job(partial.id);
  assert.equal(ready.status, 'ready'); assert.match(ready.recognition.warnings[0], /中断/);
  assert.deepEqual(ready.recognition.walls, partial.recognition.walls);
  assert.equal(ready.logs.at(-1).stage, 'ready');
});

test('draft restore uses revisions and expired images do not erase corrections', async t => {
  const app = await fixture(t), job = await app.newJob();
  assert.equal(job.status, 'ready');
  const draft = { recognition: job.recognition, name: '校正后楼层', floorHeight: 2.8, calibration };
  await app.ai.saveDraft(job.id, { draft, draftRevision: 0 });
  assert.equal(app.ai.job(job.id).draft.name, draft.name);
  await assert.rejects(async () => app.ai.saveDraft(job.id, { draft, draftRevision: 0 }));
  const original = seedLayout(app.store);
  assert.throws(() => app.ai.apply(job.id, { expectedRevision: original.revision, draftRevision: 0, floor: floor(), calibration }),
    error => error.code === 'draft_conflict', 'an older page cannot apply its stale draft after another page saved');
  assert.deepEqual(app.store.loadLayout(), original);
  app.store.db.prepare('UPDATE ai_jobs SET created=? WHERE id=?').run(Date.now() / 1000 - 86401, job.id);
  await assert.rejects(async () => app.ai.job(job.id, { image: true }), error => error.status === 410);
  assert.ok(app.ai.job(job.id).draft);
  assert.equal(app.ai.latestJob().draft.name, draft.name);
});

test('atomic floor append preserves all existing data and repeats return the same floor', async t => {
  const app = await fixture(t), original = seedLayout(app.store), job = await app.newJob();
  const result = await app.ai.apply(job.id, { expectedRevision: original.revision, floor: floor(), calibration });
  const saved = app.store.loadLayout();
  assert.deepEqual(saved.floors.slice(0, -1), original.floors); assert.equal(saved.revision, original.revision + 1);
  assert.equal(saved.floors.length, 3); assert.equal(saved.floors.at(-1).furniture[0].entityId, null);
  const created = saved.floors.at(-1);
  assert.ok(!Object.hasOwn(created, 'rooms'), 'legacy AI client input never persists old labels');
  assert.match(created.zones[0].id, /^zone-\d+$/);
  assert.equal(created.zones[0].name, '客厅');
  assert.equal(created.zones[0].points.length, 4);
  assert.equal(created.zones[0].entityId, null);
  assert.equal(saved.floors.at(-1).doors[0].wallId, saved.floors.at(-1).walls[0].id);
  const repeated = await app.ai.apply(job.id, {});
  assert.equal(repeated.alreadyApplied, true); assert.equal(repeated.floorId, result.floorId);
  assert.deepEqual(app.store.loadLayout(), saved);
  await assert.rejects(async () => app.ai.job(job.id, { image: true }));
});

test('layout conflict and SQL failure preserve both draft and original floors', async t => {
  const app = await fixture(t), original = seedLayout(app.store), job = await app.newJob();
  const body = { expectedRevision: 0, floor: floor(), calibration };
  await assert.rejects(async () => app.ai.apply(job.id, body)); assert.deepEqual(app.store.loadLayout(), original);
  body.expectedRevision = original.revision;
  app.store.db.exec("CREATE TRIGGER fail_apply BEFORE UPDATE OF floor_id ON ai_jobs BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END");
  await assert.rejects(async () => app.ai.apply(job.id, body));
  assert.deepEqual(app.store.loadLayout(), original); assert.equal(app.ai.job(job.id).status, 'ready');
  assert.deepEqual(app.ai.job(job.id).logs, job.logs, 'rolled-back append cannot claim a successful application');
  app.store.db.exec('DROP TRIGGER fail_apply'); assert.equal((await app.ai.apply(job.id, body)).ok, true);
});

test('one running job, cancellation and late results cannot create floors', async t => {
  const app = await fixture(t); app.provider.mode = 'wait';
  const started = new Promise(resolve => { app.provider.started = resolve; });
  const job = await app.newJob(false); await started;
  assert.equal(app.ai.latestJob().id, job.id);
  await assert.rejects(() => app.newJob(false), error => error.code === 'busy');
  await app.ai.cancel(job.id); app.provider.release?.(); await app.ai.worker;
  assert.equal(app.ai.job(job.id).status, 'cancelled');
  assert.equal(app.ai.job(job.id).logs.at(-1).stage, 'cancelled');
  assert.equal(app.ai.job(job.id).logs.some(entry => ['failed', 'ready'].includes(entry.stage)), false, 'cancelled tasks do not log a late completion');
  await assert.rejects(async () => app.ai.job(job.id, { image: true }));
  await assert.rejects(async () => app.ai.apply(job.id, { expectedRevision: 0, floor: floor(), calibration }));
});

test('timeouts settle and reopening marks unfinished Python-compatible jobs interrupted', async t => {
  const app = await fixture(t, { requestTimeoutMs: 50 }); app.provider.mode = 'timeout';
  const job = await app.newJob(); assert.equal(job.code, 'timeout');
  assert.equal(job.logs.at(-1).stage, 'failed'); assert.match(job.logs.at(-1).message, /超时/);
  app.store.db.prepare("UPDATE ai_jobs SET status='running' WHERE id=?").run(job.id);
  await app.ai.close();
  const restarted = new AIService({ db: app.store.db, loadLayout: () => app.store.loadLayout(),
    saveLayout: (layout, expected) => app.store.saveLayoutInTransaction(layout, expected), transaction: fn => app.store.transaction(fn) });
  try { assert.equal(restarted.job(job.id).status, 'interrupted'); }
  finally { await restarted.close(); }
});

test('job logs show only real stages and expose bounded safe records through the API', async t => {
  const app = await fixture(t);
  const queued = app.ai.createJob({ image: app.image, width: 64, height: 32 });
  assert.deepEqual(queued.logs.map(entry => entry.stage), ['queued'], 'submission does not invent response or validation progress');
  await app.ai.worker;
  const response = await app.request('/api/ai/jobs/' + queued.id), job = response.json();
  assert.equal(response.status, 200);
  assert.equal(queued.supportsCurrentLayout, true, 'submission advertises atomic current-layout support');
  assert.equal(job.supportsCurrentLayout, true, 'polling distinguishes this backend from an old running process');
  assert.deepEqual(job.logs.map(entry => entry.stage), ['queued', 'request', 'response', 'validation', 'ready']);
  for (const entry of job.logs) {
    assert.deepEqual(Object.keys(entry), ['at', 'stage', 'level', 'message']);
    assert.equal(new Date(entry.at).toISOString(), entry.at);
    assert.ok(['info', 'success', 'warning', 'error'].includes(entry.level));
  }
  assert.equal(job.logs.at(-1).level, 'success');
  const text = JSON.stringify(job.logs);
  for (const forbidden of ['fixture-key-only', app.providerBase, 'data:image/', 'image_url', '"walls"']) assert.ok(!text.includes(forbidden));
});

test('provider errors, format fallback and structure rejection produce sanitized task logs', async t => {
  const app = await fixture(t);
  for (const mode of ['401', '429', 'invalid_json', 'invalid_geometry', 'no_json_mode']) {
    app.provider.mode = mode;
    const job = await app.newJob(), stages = job.logs.map(entry => entry.stage), text = JSON.stringify(job.logs);
    assert.ok(!text.includes('DO_NOT_ECHO_PROVIDER_SECRET') && !text.includes('fixture-key-only') && !text.includes(app.providerBase));
    assert.equal(stages[0], 'queued'); assert.ok(stages.includes('response'));
    if (mode === 'no_json_mode') {
      assert.equal(job.status, 'ready');
      assert.equal(job.logs.filter(entry => entry.stage === 'request' && entry.level === 'info').length, 2, 'both actual request attempts are logged');
      assert.equal(job.logs.filter(entry => entry.stage === 'request' && entry.level === 'warning').length, 1, 'compatibility retry is explained without provider text');
    } else {
      assert.equal(job.status, 'failed'); assert.equal(stages.at(-1), 'failed'); assert.equal(stages.includes('ready'), false);
      if (mode === 'invalid_geometry') assert.ok(stages.includes('validation'));
      if (mode === '401') assert.equal(stages.includes('validation'), false, 'authentication failure does not claim structure validation');
    }
  }
});

test('draft log history persists across reopen and remains capped and sanitized', async t => {
  const app = await fixture(t), job = await app.newJob();
  for (let revision = 0; revision < MAX_JOB_LOGS + 5; revision++) {
    app.ai.saveDraft(job.id, { draftRevision: revision, draft: { recognition: job.recognition, name: 'DO_NOT_LOG_DRAFT_NAME', floorHeight: 2.4, calibration } });
  }
  const saved = app.ai.job(job.id);
  assert.equal(saved.logs.length, MAX_JOB_LOGS); assert.equal(saved.logs.at(-1).stage, 'draft');
  assert.ok(!JSON.stringify(saved.logs).includes('DO_NOT_LOG_DRAFT_NAME'));
  await app.ai.close();
  const reopened = new AIService({ db: app.store.db, loadLayout: () => app.store.loadLayout(),
    saveLayout: (layout, expected) => app.store.saveLayoutInTransaction(layout, expected), transaction: fn => app.store.transaction(fn) });
  try {
    assert.deepEqual(reopened.job(job.id).logs, saved.logs);
    assert.deepEqual(reopened.latestJob(), saved, 'the service can recover the same draft without a client task ID');
    const tampered = [{ ...saved.logs[0], secret: 'DO_NOT_ECHO_PROVIDER_SECRET' },
      { ...saved.logs[0], message: 'https://provider.invalid/DO_NOT_ECHO_PROVIDER_SECRET' }];
    app.store.db.prepare('UPDATE ai_jobs SET logs=? WHERE id=?').run(JSON.stringify(tampered), job.id);
    const filtered = reopened.job(job.id).logs;
    assert.equal(filtered.length, 1); assert.deepEqual(Object.keys(filtered[0]), ['at', 'stage', 'level', 'message']);
    assert.ok(!JSON.stringify(filtered).includes('DO_NOT_ECHO_PROVIDER_SECRET'));
  } finally { await reopened.close(); }
});

test('old task tables migrate without losing data and interrupted work gets an honest restart entry', async t => {
  const runningId = 'a'.repeat(32), readyId = 'b'.repeat(32), created = Date.now() / 1000;
  const app = await testApplication(t, {}, dbPath => {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`CREATE TABLE ai_settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE ai_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL,
          width INTEGER NOT NULL, height INTEGER NOT NULL, image BLOB, mime TEXT, model TEXT NOT NULL,
          result TEXT, draft TEXT, draft_revision INTEGER NOT NULL DEFAULT 0,
          error TEXT, error_code TEXT, floor_id TEXT, applied_revision INTEGER);`);
      db.prepare('INSERT INTO ai_settings(id,value) VALUES(1,?)').run(JSON.stringify({ baseUrl: 'https://example.invalid/v1', apiKey: 'fixture-old-key', model: 'old-model' }));
      const insert = db.prepare('INSERT INTO ai_jobs(id,status,created,updated,width,height,model,result,draft,draft_revision) VALUES(?,?,?,?,?,?,?,?,?,?)');
      insert.run(runningId, 'running', created, created, 64, 32, 'old-model', null, null, 0);
      insert.run(readyId, 'ready', created, created, 64, 32, 'old-model', JSON.stringify(recognition()), JSON.stringify({ name: '旧草稿' }), 4);
    } finally { db.close(); }
  });
  const ready = app.ai.job(readyId), interrupted = app.ai.job(runningId);
  assert.equal(ready.status, 'ready'); assert.equal(ready.draftRevision, 4); assert.equal(ready.draft.name, '旧草稿');
  assert.deepEqual(ready.logs, [], 'migration does not invent a history for existing ready tasks');
  assert.deepEqual(ready.recognition, recognition());
  assert.equal(app.ai.settings().hasApiKey, true); assert.equal(app.ai.settings().model, 'old-model');
  assert.equal(interrupted.status, 'interrupted'); assert.deepEqual(interrupted.logs.map(entry => entry.stage), ['interrupted']);
  assert.match(interrupted.logs[0].message, /重启/);
});

test('one atomic apply preserves unsaved current edits and uses the database revision', async t => {
  const app = await fixture(t), original = seedLayout(app.store), job = await app.newJob();
  const currentLayout = structuredClone(original);
  currentLayout.floors[0].name = '尚未单独保存的编辑'; currentLayout.floors[0].walls[0].x2 = 4;
  currentLayout.floors[1].name = '同步本次楼层名称'; currentLayout.revision = 'ignored-local-counter'; currentLayout.updatedAt = 'ignored-client-time';
  const response = await app.request('/api/ai/jobs/' + job.id + '/apply', 'POST', { expectedRevision: original.revision, currentLayout, floor: floor(), calibration });
  assert.equal(response.status, 200);
  const result = response.json(), saved = app.store.loadLayout();
  assert.deepEqual(saved.floors.slice(0, -1), currentLayout.floors);
  assert.equal(saved.revision, original.revision + 1); assert.ok(Number.isFinite(Date.parse(saved.updatedAt)));
  assert.equal(saved.floors.length, original.floors.length + 1);
  assert.equal(app.ai.job(job.id).logs.at(-1).stage, 'applied');
  const repeated = app.ai.apply(job.id, { expectedRevision: 0, currentLayout: null });
  assert.equal(repeated.alreadyApplied, true); assert.equal(repeated.floorId, result.floorId);
  assert.deepEqual(app.store.loadLayout(), saved);
  assert.equal(app.ai.job(job.id).logs.filter(entry => entry.stage === 'applied').length, 1, 'idempotent retries do not duplicate the application event');
});

test('invalid snapshots and stale revisions never save edits or apply a task', async t => {
  const app = await fixture(t), original = seedLayout(app.store), job = await app.newJob();
  const duplicate = structuredClone(original); duplicate.floors[1].id = duplicate.floors[0].id;
  const badScale = structuredClone(original); badScale.floors[0].devices[0].scale = { x: -1, y: 1, z: 1 };
  for (const currentLayout of [null, [], {}, { ...original, version: 4 }, { ...original, floors: {} }, duplicate, badScale]) {
    assert.throws(() => app.ai.apply(job.id, { expectedRevision: original.revision, currentLayout, floor: floor(), calibration }), error => error.status === 400);
    assert.deepEqual(app.store.loadLayout(), original); assert.equal(app.ai.job(job.id).status, 'ready');
    assert.deepEqual(app.ai.job(job.id).logs, job.logs);
  }
  const newer = structuredClone(original); newer.floors[0].name = '另一页面更新'; newer.revision++;
  app.store.saveLayout(newer, original.revision);
  const stale = structuredClone(original); stale.floors[0].name = '不能覆盖的新草稿';
  assert.throws(() => app.ai.apply(job.id, { expectedRevision: original.revision, currentLayout: stale, floor: floor(), calibration }), error => error.status === 409);
  assert.deepEqual(app.store.loadLayout(), newer); assert.equal(app.ai.job(job.id).status, 'ready');
});

test('snapshot, generated floor, task receipt and applied log roll back together', async t => {
  const app = await fixture(t), original = seedLayout(app.store), job = await app.newJob();
  const currentLayout = structuredClone(original); currentLayout.floors[0].name = '事务内未保存的修改';
  app.store.db.exec("CREATE TRIGGER fail_applied_log BEFORE UPDATE OF logs ON ai_jobs WHEN NEW.status='applied' BEGIN SELECT RAISE(ABORT, 'fixture rollback'); END");
  assert.throws(() => app.ai.apply(job.id, { expectedRevision: original.revision, currentLayout, floor: floor(), calibration }));
  assert.deepEqual(app.store.loadLayout(), original); assert.equal(app.ai.job(job.id).status, 'ready');
  assert.deepEqual(app.ai.job(job.id).logs, job.logs); assert.equal(app.ai.job(job.id).floorId, null);
  app.store.db.exec('DROP TRIGGER fail_applied_log');
  const result = app.ai.apply(job.id, { expectedRevision: original.revision, currentLayout, floor: floor(), calibration });
  assert.equal(result.layout.floors[0].name, currentLayout.floors[0].name);
  assert.equal(app.ai.job(job.id).logs.at(-1).stage, 'applied');
});

test('server geometry rejects invalid sizes, IDs, bindings, topology and openings', () => {
  const valid = floor(); validateFloor(valid);
  const changes = [
    f => { f.walls[0].x1 = NaN; }, f => { f.doors[0].wallId = 'missing'; }, f => { f.doors[0].width = 50; },
    f => { f.furniture[0].type = 'made-up'; }, f => { f.devices = [{ id: 'injected' }]; }, f => { f.walls[1].id = 'a'; },
    f => { f.walls.pop(); }, f => { f.walls.push({ ...f.walls[0], id: 'crossing', x1: 4, z1: 0, x2: 4, z2: 5 }); },
    f => { f.walls.push({ ...f.walls[0], id: 'outside', x1: 12, z1: 0, x2: 15, z2: 0 }); },
    f => { f.walls.push({ ...f.walls[0], id: 'overlap' }); }, f => { f.doors.push({ ...f.doors[0], id: 'overlap-door' }); },
    f => { f.doors[0].rotY = 1; },
  ];
  for (const change of changes) { const invalid = structuredClone(valid); change(invalid); assert.throws(() => validateFloor(invalid)); }
  const invalid = recognition(); invalid.walls[0].x1 = Infinity; assert.throws(() => validateRecognition(invalid, 64, 32));
});

test('editable import keeps reviewable errors, without bypassing untrusted data or revision checks', async t => {
  const app = await fixture(t), before = seedLayout(app.store), job = await app.newJob();
  const input = structuredClone(job.recognition);
  const save = draftRevision => app.ai.saveDraft(job.id, { draftRevision, draft: { recognition: input, calibration } });
  const walls = input.walls;
  input.walls = []; save(0);
  assert.throws(() => validateRecognition(input, 64, 32));
  input.walls = walls.slice(0, 3);
  input.walls.push({ id: 'short', x1: 9, y1: 10, x2: 9.5, y2: 10 }, { id: 'zero', x1: 25, y1: 10, x2: 25, y2: 10 });
  input.openings = ['one', 'two'].map(id => ({ id, type: 'door', wallId: 'a', x: 20, y: 5, width: 7 }));
  save(1);
  assert.throws(() => validateRecognition(input, 64, 32));
  const draft = compileFloorDraft(app.ai.job(job.id).draft.recognition, { calibration });
  assert.ok(draft.canApply && !draft.validGeometry);
  const body = { expectedRevision: before.revision, draftRevision: 2, calibration, floor: draft.floor, editable: true };
  assert.throws(() => app.ai.apply(job.id, { ...body, editable: false }));
  assert.throws(() => app.ai.apply(job.id, { ...body, draftRevision: 1 }), e => e.code === 'draft_conflict');
  for (const change of [
    f => { f.walls[0].x1 = 999; }, f => { f.devices.push({ id: 'injected' }); },
    f => { f.zones[0].entityId = 'light.injected'; }, f => { f.doors[0].wallId = 'missing'; },
  ]) {
    const bad = structuredClone(body); change(bad.floor);
    assert.throws(() => app.ai.apply(job.id, bad), e => e.code === 'invalid_request');
  }
  assert.deepEqual(app.store.loadLayout(), before);
  const result = app.ai.apply(job.id, body), stored = app.store.loadLayout();
  assert.deepEqual(stored.floors.slice(0, -1), before.floors);
  assert.equal(stored.floors.at(-1).id, result.floorId);
  assert.equal(stored.floors.at(-1).walls.length, 4);
  assert.equal(stored.floors.at(-1).doors.length, 2);
  assert.ok(app.ai.apply(job.id, body).alreadyApplied);
  assert.deepEqual(app.store.loadLayout(), stored);
});

test('AI accepts only unbound areas matching server-derived boundaries', () => {
  const current = validateFloor(floor());
  assert.deepEqual(validateFloor(current).zones, current.zones);
  for (const change of [
    f => { f.zones[0].points[0].x += .2; },
    f => { f.zones[0].points = []; },
    f => { f.zones[0].x = Infinity; },
    f => { f.zones[0].entityId = 'alarm_control_panel.fixture'; },
    f => { f.zones[0].environment = { temperature: 'sensor.fixture' }; },
    f => { f.zones[0].fromWalls = true; },
    f => { f.zones[0].id = f.walls[0].id; },
    f => { f.rooms = []; },
    f => { f.zones = Array.from({ length: 101 }, (_, i) => ({ id: 'pending-' + i, x: -1, z: -1, points: [] })); },
  ]) {
    const invalid = structuredClone(current); change(invalid);
    assert.throws(() => validateFloor(invalid), error => error.code === 'invalid_request');
  }
});

test('generated centers inside nested loops are not interpreted as additional labels', () => {
  const { recognition: input, calibration } = qualityFixtures()[0];
  input.walls.push(...[[250,150,350,150], [350,150,350,250], [350,250,250,250], [250,250,250,150]]
    .map(([x1, y1, x2, y2], i) => ({ id: 'island-' + i, x1, y1, x2, y2 })));
  for (const rooms of [[], [{ id: 'living', name: '客厅', x: 100, y: 200 }]]) {
    const draft = compileFloorDraft({ ...input, rooms }, { calibration, furnitureMetrics });
    assert.equal(draft.canApply, true);
    assert.equal(draft.floor.zones.length, 2);
    assert.equal(draft.floor.zones.filter(zone => zone.fromWalls).length, 2 - rooms.length);
    const verified = validateFloor(draft.floor);
    assert.deepEqual(verified.zones, draft.floor.zones.map(({ fromWalls, ...zone }) => zone));
    const generated = draft.floor.zones.find(zone => zone.fromWalls);
    generated.x += .1;
    assert.throws(() => validateFloor(draft.floor), error => error.code === 'invalid_request');
  }
});

test('a label on a shared wall stays pending without claiming either side', () => {
  const { recognition: input, calibration } = qualityFixtures().find(fixture => fixture.id === 'two-rooms');
  input.rooms = [{ id: 'shared', name: '公共区', x: 300, y: 160 }];
  const draft = compileFloorDraft(input, { calibration, furnitureMetrics });
  assert.equal(draft.canApply, true);
  assert.deepEqual(validateFloor(draft.floor).zones, [{ id: 'shared', name: '公共区', x: 0, z: -.8, entityId: null, points: [] }]);
});

test('v5 snapshots and ambiguous AI labels return the same zones as SQLite', async t => {
  const app = await fixture(t), currentLayout = seedLayout(app.store), job = await app.newJob();
  currentLayout.floors[0].zones = [{ id: 'zone-6', name: '已有区域', x: 1, z: 2, points: [] }];
  const input = recognition();
  input.imageWidth = 64; input.imageHeight = 32;
  input.rooms.push({ id: 'dining', name: '餐厅', x: 34, y: 17 });
  const draft = compileFloorDraft(input, { calibration, furnitureMetrics });
  assert.equal(draft.canApply, true);
  assert.deepEqual(validateFloor(draft.floor).zones, draft.floor.zones);
  const { layout } = app.ai.apply(job.id, { expectedRevision: currentLayout.revision, currentLayout, floor: draft.floor, calibration });
  assert.deepEqual(layout, app.store.loadLayout());
  assert.ok(layout.floors.every(f => !Object.hasOwn(f, 'rooms')));
  assert.equal(layout.floors[0].zones[0].id, 'zone-6');
  const added = layout.floors.at(-1).zones;
  assert.deepEqual(added.map(zone => zone.name), ['测试区域', '餐厅']);
  assert.ok(added.every(zone => /^zone-\d+$/.test(zone.id) && zone.id !== 'zone-6' && !zone.points.length));
});

test('AI append rejects pre-v5 snapshots without applying or losing the draft', async t => {
  const app = await fixture(t);
  const before = seedLayout(app.store), job = await app.newJob();
  const currentLayout = { ...before, version: 4 };
  assert.throws(() => app.ai.apply(job.id, { expectedRevision: before.revision, currentLayout, floor: floor(), calibration }), /v5/);
  assert.deepEqual(app.store.loadLayout(), before);
  assert.equal(app.ai.job(job.id).status, 'ready');
});

test('imported maximum-safe ID counter still allocates distinct finite IDs', async t => {
  const app = await fixture(t); seedLayout(app.store);
  app.store.saveLayout({ ...app.store.loadLayout(), revision: 2, idSeq: Number.MAX_SAFE_INTEGER });
  const job = await app.newJob();
  const result = app.ai.apply(job.id, { expectedRevision: 2, floor: floor(), calibration });
  const ids = result.layout.floors.flatMap(f => ['walls', 'doors', 'windows', 'furniture', 'zones'].flatMap(key => (f[key] || []).map(item => item.id)));
  assert.equal(new Set(ids).size, ids.length); assert.ok(Number.isSafeInteger(result.layout.idSeq));
  assert.ok(result.layout.idSeq < Number.MAX_SAFE_INTEGER);
});

test('Node geometry accepts the browser compiler output for every synthetic reference shape', () => {
  for (const fixture of qualityFixtures()) {
    const draft = compileFloorDraft(fixture.recognition, { calibration: fixture.calibration, furnitureMetrics });
    assert.equal(draft.canApply, true, fixture.id);
    const validated = validateFloor(draft.floor);
    assert.equal(validated.walls.length, draft.floor.walls.length, fixture.id);
    assert.deepEqual(validated.doors.map(item => item.wallId), draft.floor.doors.map(item => item.wallId));
    assert.ok(!Object.hasOwn(validated, 'rooms'));
    assert.deepEqual(validated.zones, draft.floor.zones, fixture.id);
    assert.equal(validated.zones.length, fixture.recognition.rooms.length, fixture.id);
    assert.ok(validated.zones.every(zone => zone.points.length >= 3), fixture.id);
    if (fixture.id === 'two-rooms') {
      assert.ok(validated.zones[0].points.every(point => point.x <= 0));
      assert.ok(validated.zones[1].points.every(point => point.x >= 0));
    }
  }
});
