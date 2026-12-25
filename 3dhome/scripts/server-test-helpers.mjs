/** Isolated Node backend fixtures; never opens the application's real data directory. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { request } from 'node:http';
import { createHomeServer } from '../server.mjs';

export async function testApplication(t, options = {}, prepare) {
  const directory = await mkdtemp(path.join(tmpdir(), '3dhome-node-test-'));
  const dbPath = path.join(directory, 'home.sqlite');
  let app;
  t.after(async () => {
    await app?.close();
    // This path is the exact, freshly-created test directory, never a user data path.
    assert.ok(directory.startsWith(path.join(tmpdir(), '3dhome-node-test-')));
    await rm(directory, { recursive: true, force: true });
  });
  if (prepare) await prepare(dbPath);
  app = createHomeServer({ host: '127.0.0.1', password: '', addonIngress: false, dbPath, ...options });
  await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(0, '127.0.0.1', resolve); });
  return { ...app, directory, dbPath, base: `http://127.0.0.1:${app.server.address().port}`,
    request(route, method = 'GET', body, headers = {}) {
      return new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = request({ hostname: '127.0.0.1', port: app.server.address().port, path: route, method,
          headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}), ...headers } }, res => {
          const chunks = []; res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }); });
        });
        req.on('error', reject); req.end(payload);
      });
    } };
}
