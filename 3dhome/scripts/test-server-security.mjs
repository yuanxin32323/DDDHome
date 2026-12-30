import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, writeFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { createHomeServer, listenOptions } from '../server.mjs';
import { testApplication } from './server-test-helpers.mjs';

test('server defaults to loopback:28256; overrides keep port validation and network authentication', () => {
  assert.deepEqual(listenOptions({}), { host: '127.0.0.1', port: 28256 });
  assert.deepEqual(listenOptions({ HOST: '0.0.0.0', PORT: '32123' }), { host: '0.0.0.0', port: 32123 });
  assert.equal(listenOptions({ PORT: '0' }).port, 0, 'allow an ephemeral port for isolated tests');
  for (const PORT of ['-1', '1.5', '65536', 'invalid']) {
    assert.throws(() => listenOptions({ PORT }), /PORT must be/);
  }
  assert.throws(() => createHomeServer({ host: '0.0.0.0', dbPath: ':memory:' }), /APP_PASSWORD/);
});

test('static whitelist serves app and local PDF runtime, hides database and server code', async t => {
  const app = await testApplication(t);
  for (const route of ['/', '/index.html', '/js/main.js', '/css/style.css', '/node_modules/three/build/three.module.js',
    '/node_modules/pdfjs-dist/build/pdf.mjs', '/node_modules/pdfjs-dist/build/pdf.worker.mjs']) {
    assert.equal((await app.request(route)).status, 200, route);
  }
  const worker = await app.request('/node_modules/pdfjs-dist/build/pdf.worker.mjs');
  assert.match(worker.headers['content-type'], /javascript/);
  for (const route of ['/data/home.sqlite', '/%64ata/home.sqlite', '/.git/config', '/%2egit/config', '/js/../data/home.sqlite',
    '/js/%2e%2e/data/home.sqlite', '/js/%5c..%5cserver.mjs', '/js/', '/scripts/test-server-security.mjs', '/server.mjs',
    '/server/database.mjs', '/server/ai-service.mjs', '/server/ai-geometry.mjs', '/server/weather-service.mjs', '/package.json', '/node_modules/pdfjs-dist/package.json']) {
    for (const method of ['GET', 'HEAD']) assert.equal((await app.request(route, method)).status, 403, `${method} ${route}`);
  }
});

test('a public-looking symlink cannot expose a private file inside the static root', async t => {
  const options = {};
  const fixture = 'synthetic-private-database-bytes';
  const script = 'export const fixture = "public-module";\n';
  let deniedSymlink = false;
  const app = await testApplication(t, options, async dbPath => {
    options.root = path.join(path.dirname(dbPath), 'synthetic-static-root');
    await mkdir(path.join(options.root, 'js'), { recursive: true });
    await mkdir(path.join(options.root, 'data'));
    await writeFile(path.join(options.root, 'js', 'ordinary.js'), script);
    await writeFile(path.join(options.root, 'data', 'home.sqlite'), fixture);
    try { await symlink('../data/home.sqlite', path.join(options.root, 'js', 'alias.js'), 'file'); }
    catch (error) {
      if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) deniedSymlink = true;
      else throw error;
    }
  });
  const ordinary = await app.request('/js/ordinary.js');
  assert.equal(ordinary.status, 200); assert.equal(ordinary.text, script);
  assert.equal((await app.request('/js/ordinary.js', 'HEAD')).status, 200);
  if (deniedSymlink) { t.skip('Windows denied creation of the synthetic file symlink (EPERM/EACCES)'); return; }
  for (const method of ['GET', 'HEAD']) {
    const response = await app.request('/js/alias.js', method);
    assert.equal(response.status, 403, `${method} must check the canonical target against the allowlist`);
    assert.ok(!response.text.includes(fixture), 'private fixture bytes never appear in the response');
  }
});

test('local-only access rejects remote peers, cross-site requests and DNS rebinding', async t => {
  let peer = '192.0.2.10';
  const app = await testApplication(t, { peerAddress: () => peer });
  assert.equal((await app.request('/api/settings')).status, 403);
  peer = '127.0.0.1';
  for (const headers of [{ Host: 'attacker.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }, { Origin: 'https://attacker.invalid' }]) {
    assert.equal((await app.request('/api/settings', 'GET', undefined, headers)).status, 403);
  }
  assert.equal((await app.request('/api/layout', 'DELETE', undefined, { Origin: 'https://attacker.invalid' })).status, 403);
  assert.equal((await app.request('/api/ai/settings', 'GET', undefined, { Origin: 'https://attacker.invalid' })).status, 403);
});

test('password protects all API verbs and static HEAD', async t => {
  const app = await testApplication(t, { password: 'test-only-password', peerAddress: () => '192.0.2.10' });
  for (const [method, route] of [['GET', '/api/settings'], ['PUT', '/api/settings'], ['DELETE', '/api/layout'],
    ['HEAD', '/'], ['GET', '/api/ai/settings'], ['POST', '/api/ai/jobs']]) {
    const response = await app.request(route, method);
    assert.equal(response.status, 401);
    assert.match(response.headers['www-authenticate'], /^Basic realm="DDDHome"/);
  }
  const authorization = 'Basic ' + Buffer.from('3dhome:test-only-password').toString('base64');
  assert.equal((await app.request('/api/settings', 'GET', undefined, { Authorization: authorization })).status, 200);
  assert.equal((await app.request('/api/settings', 'GET', undefined, { Authorization: 'Basic malformed' })).status, 401);
});

test('family login can read the current layout but not administrator settings, history or writes',async t=>{
  const app=await testApplication(t,{dbPath:':memory:',password:'admin-fixture',familyPassword:'family-fixture',familyHaToken:'scoped-fixture'});
  const headers={Authorization:'Basic '+Buffer.from('family:family-fixture').toString('base64')};
  const call=(path,method='GET')=>app.request('/api/'+path,method,undefined,headers);
  app.store.saveSettings({haUrl:'http://localhost:8123',token:'admin-token-fixture'});
  assert.equal((await call('settings')).json().token,'scoped-fixture');
  assert.equal((await call('layout')).json().controlOnly,true);
  for(const [path,method] of [['layout','PUT'],['layout','DELETE'],['settings','PUT'],['preferences','PUT'],
    ['layout/import','PUT'],['layout/import-backup'],['layout/history'],['layout/history/1'],['ai/settings']]) {
    assert.equal((await call(path,method)).status,403);
  }
});

test('version retention and failed writes are transactional',async t=>{
  const {store,request}=await testApplication(t,{dbPath:':memory:'});
  const data={version:5,floors:[{id:'f',name:'F',walls:[],floorBounds:{minX:0,maxX:3,minZ:0,maxZ:4}}]};
  for(let n=1;n<=23;n++) store.saveLayout(data);
  const list=(await request('/api/layout/history')).json();
  assert.deepEqual(list.map(v=>v.revision),Array.from({length:20},(_,i)=>22-i));
  assert.equal((await request('/api/layout/history/2')).status,404);
  assert.equal((await request('/api/layout/history/3')).json().revision,3);
  assert.throws(()=>store.saveLayout(data,1));
  assert.deepEqual((await request('/api/layout/history')).json(),list);
});

test('Ingress checks actual peer, not forged forwarding headers', async t => {
  let peer = '192.0.2.10';
  const app = await testApplication(t, { addonIngress: true, password: 'test-only-password', peerAddress: () => peer });
  const headers = { Authorization: 'Basic ' + Buffer.from('3dhome:test-only-password').toString('base64'), 'X-Ingress-Path': '/example', 'X-Forwarded-For': '172.30.32.2' };
  assert.equal((await app.request('/api/settings', 'GET', undefined, headers)).status, 403);
  peer = '172.30.32.2'; assert.equal((await app.request('/api/settings')).status, 200);
});

test('layout reset and blank token preserve stored HA and masked AI settings', async t => {
  const app = await testApplication(t);
  const settings = { haUrl: 'https://ha.example.invalid', token: 'fake-unit-test-token', autoConnect: false };
  assert.equal((await app.request('/api/settings', 'PUT', settings)).status, 200);
  assert.equal((await app.request('/api/settings', 'PUT', { ...settings, token: '' })).status, 200);
  const ai = { baseUrl: 'https://example.invalid/gateway/v1', apiKey: 'fake-ai-secret', model: 'fixture-vision' };
  const saved = await app.request('/api/ai/settings', 'PUT', ai); assert.equal(saved.status, 200); assert.ok(!saved.text.includes(ai.apiKey));
  assert.equal((await app.request('/api/layout', 'DELETE')).status, 200);
  assert.deepEqual((await app.request('/api/settings')).json(), settings);
  assert.deepEqual((await app.request('/api/ai/settings')).json(), { baseUrl: ai.baseUrl, model: ai.model, hasApiKey: true });
  assert.deepEqual((await app.request('/api/layout')).json().floors, []);
  assert.ok(!('path' in (await app.request('/api/health')).json()));
  assert.equal((await app.request('/api/ai/jobs', 'POST', { image: 'https://example.invalid/private.png', width: 32, height: 32 })).status, 400);
});

test('HTTP revision check preserves layout and JSON/body errors remain bounded', async t => {
  const app = await testApplication(t);
  const layout = { version: 5, floors: [{ id: 'test' }], revision: 1 };
  assert.equal((await app.request('/api/layout', 'PUT', layout)).status, 200);
  assert.equal((await app.request('/api/layout', 'PUT', { ...layout, revision: 2 }, { 'If-Match': '0' })).status, 409);
  assert.equal((await app.request('/api/layout')).json().revision, 1);
  assert.equal((await app.request('/api/layout', 'PUT', { ...layout, revision: 2 }, { 'If-Match': 'invalid' })).status, 400);
  assert.equal((await app.request('/api/ai/settings', 'PUT', [])).status, 400);
  assert.equal((await app.request('/api/ai/settings', 'PUT')).status, 400);
});
