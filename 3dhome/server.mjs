/** Node.js HTTP/static/SQLite server. Importing this module does not open user data. */
import { createServer } from 'node:http';
import { createReadStream, realpathSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LayoutStore, LayoutConflictError } from './server/database.mjs';
import { AIService, AIError } from './server/ai-service.mjs';
import { WeatherService, WeatherError } from './server/weather-service.mjs';
import { attachHaBridge } from './server/ha-bridge.mjs';

export { LayoutStore, LayoutConflictError, validateLayout, EMPTY_LAYOUT } from './server/database.mjs';
export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const MAX_BODY = 20 * 1024 * 1024;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.pfb': 'application/x-font-type1', '.bcmap': 'application/octet-stream' };

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const unmap = address => address?.startsWith('::ffff:') ? address.slice(7) : address;
const loopback = address => { const value = unmap(address); return value === '::1' || isIP(value || '') === 4 && value.startsWith('127.'); };

export function authorizeRequest(req, { password = '', username = '3dhome', familyPassword = '', addonIngress = false, peerAddress } = {}) {
  let family = false;
  const peer = unmap(peerAddress ? peerAddress(req) : req.socket.remoteAddress);
  if (addonIngress) {
    if (peer !== '172.30.32.2') throw new HttpError(403, 'Use Home Assistant ingress');
  } else if (password) {
    const actual = Buffer.from(req.headers.authorization || '');
    const matches = (user, secret) => {
      const expected = Buffer.from('Basic ' + Buffer.from(`${user}:${secret}`).toString('base64'));
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    };
    if (!matches(username, password)) {
      if (!familyPassword || !matches('family', familyPassword)) throw new HttpError(401, 'Authentication required');
      family = true;
    }
  } else {
    let hostname;
    try {
      const value = req.headers.host || '';
      if (/[\s/@\\?#]/.test(value)) throw new Error();
      hostname = new URL('http://' + value).hostname.replace(/^\[|\]$/g, '');
    } catch {}
    if (!loopback(peer) || !['localhost', '127.0.0.1', '::1'].includes(hostname)) throw new HttpError(403, 'Local access only');
  }
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) throw new HttpError(403, 'Cross-origin access denied');
  if (req.headers.origin && !addonIngress) {
    let origin;
    try { origin = new URL(req.headers.origin); } catch {}
    if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.host !== req.headers.host) throw new HttpError(403, 'Cross-origin access denied');
  }
  return family;
}

function sendJson(req, res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  const raw = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': raw.length, 'Cache-Control': 'no-store',
    ...(status === 401 ? { 'WWW-Authenticate': 'Basic realm="DDDHome", charset="UTF-8"' } : {}) });
  res.end(req.method === 'HEAD' ? undefined : raw);
}

function expectedRevision(req) {
  if (req.headers['if-match'] === undefined) return null;
  const match = /^(?:"(\d+)"|(\d+))$/.exec(req.headers['if-match']);
  const expected = Number(match?.[1] ?? match?.[2]);
  if (!match || !Number.isSafeInteger(expected)) throw new HttpError(400, 'invalid revision');
  return expected;
}

function readJson(req) {
  const declared = req.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY)) return Promise.reject(new HttpError(Number(declared) > MAX_BODY ? 413 : 400, 'payload too large or invalid Content-Length'));
  return new Promise((resolve, reject) => {
    let chunks = [], size = 0, settled = false;
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY) { settled = true; chunks = []; reject(new HttpError(413, 'payload too large')); }
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!size) return reject(new HttpError(400, 'empty body'));
      try {
        const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        if (!data || typeof data !== 'object' || Array.isArray(data)) return reject(new HttpError(400, 'body must be a JSON object'));
        resolve(data);
      } catch { reject(new HttpError(400, 'invalid JSON')); }
    });
    req.on('error', () => { if (!settled) { settled = true; reject(new HttpError(400, 'request interrupted')); } });
    req.on('aborted', () => { if (!settled) { settled = true; reject(new HttpError(400, 'request interrupted')); } });
  });
}

export function staticAsset(rawPath) {
  let decoded;
  try { decoded = decodeURIComponent(rawPath); } catch { throw new HttpError(400, 'Invalid path'); }
  if (/[\\:\x00-\x1f\x7f]/.test(decoded) || decoded.replace(/^\/+/, '').split('/').some(part => part.startsWith('.'))) throw new HttpError(403, 'Forbidden');
  const asset = decoded.replace(/^\/+/, '') || 'index.html';
  const allowed = asset === 'index.html'
    || /^(js|css)\/.+\.(js|css)$/.test(asset)
    || /^node_modules\/three\/(build|examples\/jsm)\/.+\.js$/.test(asset)
    || ['node_modules/pdfjs-dist/build/pdf.mjs', 'node_modules/pdfjs-dist/build/pdf.worker.mjs'].includes(asset)
    || /^node_modules\/pdfjs-dist\/(cmaps|standard_fonts|wasm)\/.+\.(bcmap|pfb|ttf|wasm|js)$/.test(asset);
  if (!allowed) throw new HttpError(403, 'Forbidden');
  return asset;
}

async function serveStatic(req, res, rawPath, root) {
  const asset = staticAsset(rawPath);
  let target, info;
  try { target = await realpath(path.join(root, asset)); info = await stat(target); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new HttpError(404, 'Not Found'); throw error; }
  const relative = path.relative(root, target);
  if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !info.isFile()) throw new HttpError(403, 'Forbidden');
  // A public-looking symlink must not expose a database or server module even
  // when its target remains inside the workspace.
  staticAsset('/' + relative.split(path.sep).join('/'));
  const type = mime[path.extname(target).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  const file = createReadStream(target);
  file.on('error', () => { if (!res.destroyed) res.destroy(); });
  res.on('close', () => file.destroy()); file.pipe(res);
}

export function createHomeServer(options = {}) {
  // Match fs.promises.realpath's native canonicalization, including Windows
  // short (8.3) user/temp paths, before enforcing the containment boundary.
  const root = realpathSync.native(options.root || ROOT);
  const config = { host: options.host || '127.0.0.1', password: options.password || '', username: options.username || '3dhome', addonIngress: options.addonIngress === true, peerAddress: options.peerAddress };
  if (options.familyPassword) {
    if (!config.password || config.addonIngress || config.username === 'family' || options.familyPassword === config.password)
      throw new Error('Family login requires a standalone server and distinct admin credentials');
    config.familyPassword = options.familyPassword;
  }
  if (!config.addonIngress && !config.password && !['127.0.0.1', 'localhost', '::1'].includes(config.host)) throw new Error('Set APP_PASSWORD for network access, or use HOST=127.0.0.1');
  const store = new LayoutStore(options.dbPath || path.join(options.dataDir || path.join(ROOT, 'data'), 'home.sqlite'));
  let ai;
  try { ai = new AIService({ db: store.db, loadLayout: () => store.loadLayout(), saveLayout: (data, expected) => store.saveLayoutInTransaction(data, expected),
    transaction: callback => store.transaction(callback), requestTimeoutMs: options.requestTimeoutMs }); }
  catch (error) { store.close(); throw error; }
  let weather;
  try { weather = new WeatherService({ db: store.db, fetch: options.weatherFetch }); }
  catch (error) { store.close(); throw error; }
  let closing;
  const server = createServer({ requestTimeout: 30000, headersTimeout: 15000, maxHeaderSize: 16384 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin');
    const method = req.method, pathname = (req.url || '').split('?')[0];
    try {
      const family = authorizeRequest(req, config);
      if (family && pathname.startsWith('/api/')) {
        if (!['GET','HEAD'].includes(method)) throw new HttpError(403, 'Control-only account');
        if (pathname === '/api/layout') return sendJson(req, res, 200, { ...store.loadLayout(), controlOnly: true });
        if (pathname === '/api/preferences') return sendJson(req, res, 200, { guided: true });
        // Weather results are readable; configuration and manual refresh stay with the admin.
        if (pathname === '/api/weather') return sendJson(req, res, 200, weather.view());
        if (pathname === '/api/settings') {
          const { haUrl } = store.loadSettings();
          return sendJson(req, res, 200, { haUrl, token: options.familyHaToken || '', autoConnect: !!options.familyHaToken });
        }
        throw new HttpError(403, 'Control-only account');
      }
      if (!pathname.startsWith('/')) throw new HttpError(400, 'Invalid request path');
      if (pathname.startsWith('/api/ai/')) {
        const body = ['POST', 'PUT'].includes(method) ? await readJson(req) : undefined;
        const result = await ai.handle(method === 'HEAD' ? 'GET' : method, pathname, body);
        sendJson(req, res, result.status, result.body); return;
      }
      if (pathname === '/api/weather' || pathname.startsWith('/api/weather/')) {
        const body = ['POST', 'PUT'].includes(method) ? await readJson(req) : undefined;
        const result = await weather.handle(method === 'HEAD' ? 'GET' : method, pathname, body);
        sendJson(req, res, result.status, result.body); return;
      }
      if (pathname === '/api/layout') {
        if (method === 'GET' || method === 'HEAD') return sendJson(req, res, 200, store.loadLayout());
        if (method === 'DELETE') { store.clearLayout(expectedRevision(req)); return sendJson(req, res, 200, { ok: true }); }
        if (method === 'PUT') return sendJson(req, res, 200, store.saveLayout(await readJson(req), expectedRevision(req)));
        throw new HttpError(405, 'Method not allowed');
      }
      if (pathname === '/api/layout/history' || /^\/api\/layout\/history\/\d+$/.test(pathname)) {
        if (!['GET','HEAD'].includes(method)) throw new HttpError(405,'Method not allowed');
        if (pathname.endsWith('/history')) return sendJson(req,res,200,store.listVersions());
        const snapshot = store.loadVersion(Number(pathname.split('/').at(-1)));
        if (!snapshot) throw new HttpError(404, 'Version no longer available');
        return sendJson(req,res,200,snapshot);
      }
      if (pathname === '/api/layout/import') {
        if (method !== 'PUT') throw new HttpError(405, 'Method not allowed');
        const expected = expectedRevision(req);
        if (expected === null) throw new HttpError(428, 'revision required');
        return sendJson(req, res, 200, store.importLayout(await readJson(req), expected));
      }
      if (pathname === '/api/layout/import-backup') {
        if (method === 'HEAD') {
          res.setHeader('X-Has-Backup', store.hasImportBackup() ? '1' : '0');
          return sendJson(req, res, 200, {});
        }
        if (method === 'GET') return sendJson(req, res, 200, { layout: store.loadImportBackup() });
        throw new HttpError(405, 'Method not allowed');
      }
      if (pathname === '/api/preferences') {
        if (method === 'GET' || method === 'HEAD') return sendJson(req, res, 200, store.loadPreferences());
        if (method === 'PUT') return sendJson(req, res, 200, store.savePreferences(await readJson(req)));
        throw new HttpError(405, 'Method not allowed');
      }
      if (pathname === '/api/settings') {
        if (config.addonIngress) {
          if (!['GET', 'HEAD'].includes(method)) throw new HttpError(405, 'Managed by Home Assistant');
          return sendJson(req, res, 200, { managed: true, autoConnect: true });
        }
        if (method === 'GET' || method === 'HEAD') return sendJson(req, res, 200, store.loadSettings());
        if (method === 'PUT') return sendJson(req, res, 200, store.saveSettings(await readJson(req)));
        throw new HttpError(405, 'Method not allowed');
      }
      if (pathname === '/api/health' && ['GET', 'HEAD'].includes(method)) return sendJson(req, res, 200, { ok: true, sqlite: path.basename(store.dbPath) });
      if (!['GET', 'HEAD'].includes(method)) throw new HttpError(404, 'Not Found');
      await serveStatic(req, res, pathname, root);
    } catch (error) {
      if (res.headersSent) { if (!res.destroyed) res.destroy(); return; }
      if (error instanceof LayoutConflictError) sendJson(req, res, 409, { ok: false, error: error.message, layout: store.loadLayout() });
      else if (error instanceof AIError) sendJson(req, res, error.status, { ok: false, error: error.message, code: error.code });
      else if (error instanceof WeatherError) sendJson(req, res, error.status, { ok: false, error: error.message, code: error.code });
      else if (error instanceof HttpError) sendJson(req, res, error.status, { ok: false, error: error.message });
      else if (error instanceof RangeError) sendJson(req, res, 400, { ok: false, error: error.message.slice(0, 300), code: 'invalid_request' });
      else if (error instanceof TypeError) sendJson(req, res, 400, { ok: false, error: '输入数据格式无效', code: 'invalid_request' });
      else sendJson(req, res, 500, { ok: false, error: '服务暂不可用，请稍后重试', code: 'internal_error' });
      req.resume(); // Drain rejected uploads without retaining their data.
    }
  });
  server.on('clientError', (_error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
  const stopBridge = config.addonIngress && attachHaBridge(server, {
    authorize: req => authorizeRequest(req, config),
    token: options.supervisorToken,
    connect: options.connectCore,
  });
  return { server, store, ai, weather, close() {
    closing ||= (async () => {
      const stopped = server.listening ? new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) : Promise.resolve();
      if (stopBridge) stopBridge();
      server.closeAllConnections();
      try { await ai.close(); await weather.close(); await stopped; } finally { store.close(); }
    })();
    return closing;
  } };
}

export function listenOptions(env) {
  const host = env.HOST || '127.0.0.1', port = Number(env.PORT || 28256);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT must be between 0 and 65535');
  return { host, port };
}

async function main() {
  const { host, port } = listenOptions(process.env);
  const app = createHomeServer({ host, dbPath: process.env.DB_PATH, dataDir: process.env.DATA_DIR, password: process.env.APP_PASSWORD,
    username: process.env.APP_USER, addonIngress: process.env.ADDON_INGRESS === '1',
    supervisorToken: process.env.SUPERVISOR_TOKEN,
    familyPassword: process.env.APP_FAMILY_PASSWORD, familyHaToken: process.env.FAMILY_HA_TOKEN });
  try {
    await new Promise((resolve, reject) => { app.server.once('error', reject); app.server.listen(port, host, resolve); });
  } catch (error) { await app.close(); throw error; }
  console.log(`DDDHome http://${host.includes(':') ? `[${host}]` : host}:${app.server.address().port}`);
  console.log(`SQLite    ${app.store.dbPath}`);
  console.log('Ctrl+C 退出');
  const stop = () => { void app.close().then(() => { process.exitCode = 0; }); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.code === 'EADDRINUSE' ? '端口已被占用，请停止旧服务或设置 PORT。' : '无法启动服务，请检查 Node.js 版本、启动配置和数据库访问权限。'); process.exitCode = 1; });
}
