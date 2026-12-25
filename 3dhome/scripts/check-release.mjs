import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Read blobs, not worktree files: partial staging must not hide a secret or
// make a commit depend on a source file that exists only on this machine.
const root = fileURLToPath(new URL('../../', import.meta.url));
const git = (args, input) => execFileSync('git', args, {
  cwd: root, input, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
});
const rootFiles = new Set(['.gitattributes', '.gitignore', '.githooks/pre-commit',
  'LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md', 'repository.yaml']);
const readmeFiles = new Set(['3dhome/docs/ai-install.md', 'assets/readme/dddhome.svg',
  'assets/readme/draw-design-drive.svg', 'assets/readme/platforms.svg']);
// Only reviewed captures of the fictional demo may bypass text checks. Recheck
// each replacement for private layouts, device names and metadata before repinning.
const demoImages = new Map([
  ['assets/readme/editor.webp', '2f940c36c13118a2828167a6ec0ec4fd7ebb57a96eab39bba6a16f5255787db0'],
  ['assets/readme/floor-plan.webp', 'f932976885902b8d92245fde510d3ad0d9714c3bb10abddc6d017c866e7cfd33'],
  ['assets/readme/lighting.webp', '45e49c3dd3c097623f1fc20d409c2635c00d68b3c117e0cd72e16baf3deaf630'],
  ['assets/readme/overview.webp', '6af70f5f0929bb123b57c16028a1bf7d632909956c1f6e81486e3ebaaed92216'],
  ['assets/readme/scenes.webp', 'a80f2c6ea4c13efa43438261ced1a87561ca6daf5439ad29c6ffe75bf73c3e1d'],
]);
const appFiles = new Set(['LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md', 'README.zh-CN.md',
  'README.addon.md', 'DOCS.md', '.dockerignore', '.env.example', 'Dockerfile', 'compose.yaml',
  'config.yaml', 'index.html', 'package.json', 'package-lock.json', 'server.mjs']);
const modulePath = /^(?:js\/[a-z0-9-]+\.js|css\/[a-z0-9-]+\.css|(?:server|scripts)\/[a-z0-9-]+\.mjs)$/;
const documents = new Set(['ai-modeling', 'architecture', 'editor-workbench-manual', 'home-tools',
  'layout-recovery', 'open-source-release', 'plan-4f', 'spatial-view', 'testing'].map(name => 'docs/' + name + '.md'));

const entries = new Map();
const head = process.argv.includes('--head');
const listing = head ? ['ls-tree', '-r', '-z', 'HEAD'] : ['ls-files', '--stage', '-z'];
for (const record of git(listing).toString().split('\0').filter(Boolean)) {
  const split = record.indexOf('\t');
  const file = record.slice(split + 1);
  const [mode, a, b] = record.slice(0, split).split(' ');
  const local = file.startsWith('3dhome/') ? file.slice(7) : '';
  const allowed = rootFiles.has(file) || readmeFiles.has(file) || demoImages.has(file)
    || appFiles.has(local) || documents.has(local) || modulePath.test(local);
  if (!allowed || (!head && b !== '0') || !['100644', '100755'].includes(mode)) {
    throw Error('Not an approved public file or mode: ' + JSON.stringify(file));
  }
  if (file === '.githooks/pre-commit') assert.equal(mode, '100755', 'Make the pre-commit hook executable in Git');
  entries.set(file, head ? b : a);
}
assert.ok(entries.size, 'Empty source tree');
const batch = git(['cat-file', '--batch'], [...entries.values()].join('\n') + '\n');
const files = new Map();
let offset = 0;
for (const [file, oid] of entries) {
  const end = batch.indexOf(10, offset);
  const [hash, type, size] = batch.toString('ascii', offset, end).split(' ');
  assert.ok(hash === oid && type === 'blob' && Number.isSafeInteger(+size), 'Invalid Git object: ' + file);
  const bytes = batch.subarray(end + 1, end + 1 + Number(size));
  offset = end + 2 + Number(size);
  if (demoImages.has(file)) {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), demoImages.get(file),
      'Review changed demo screenshot before sharing: ' + file);
    continue;
  }
  assert.ok(!bytes.includes(0) && bytes.length === +size, 'Invalid text file: ' + file);
  files.set(file, bytes.toString('utf8'));
}
const read = name => {
  if (!files.has(name)) throw Error('Missing public file: ' + name);
  return files.get(name);
};
const app = name => read('3dhome/' + name);
for (const file of rootFiles) read(file);
for (const file of [...appFiles, ...documents]) app(file);

const forbidden = [new RegExp('game' + 'mcu', 'i'), /3[dD]\s*未来家/,
  /[A-Z]:[\\/]Users[\\/]/i, /(?:ghp_|github_pat_)[A-Za-z0-9_]{25,}/,
  /(?:sk-(?:proj-)?|hf_)[A-Za-z0-9_-]{25,}/,
  /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/];
const lock = JSON.parse(app('package-lock.json'));
for (const [file, text] of files) {
  if (forbidden.some(pattern => pattern.test(text))) throw Error('Review sensitive pattern in ' + file);
  const requireTarget = target => {
    // Playwright evaluates ./js/... imports in the app page, not in scripts/.
    const fromPage = file.startsWith('3dhome/scripts/') && target.startsWith('./js/');
    const local = path.posix.join(fromPage ? '3dhome' : path.posix.dirname(file), target);
    // Browser imports such as PDF.js resolve inside the installed dependencies.
    const dependency = /^3dhome\/(node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(local);
    if (dependency && Object.hasOwn(lock.packages, dependency[1])) return;
    if (!entries.has(local)) throw Error('Missing dependency in ' + file + ': ' + local);
  };
  if (file.endsWith('.md')) {
    for (const [, target] of text.matchAll(/\]\((?!https?:|#)([^)#]+)(?:#[^)]*)?\)/g)) requireTarget(target);
    for (const [, target] of text.matchAll(/<(?:img|a)\s[^>]*?\b(?:src|href)=["'](?!https?:|#)([^"'#]+)/gi)) requireTarget(target);
  }
  if (/\.[cm]?js$/.test(file)) {
    const imports = /(?:^\s*(?:import|export)\s+(?:[^;'"()]*?\s+from\s*)?|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+\.m?js)['"]/gm;
    for (const [, target] of text.matchAll(imports)) requireTarget(target);
  }
}
const index = app('index.html');
assert.ok(index.includes('"three": "./node_modules/three/build/three.module.js"'));
for (const [, target] of index.matchAll(/(?:src|href)="((?:js|css)\/[^"?#]+)"/g)) app(target);
const config = app('config.yaml');
assert.ok(config.includes('ingress: true') && config.includes('ADDON_INGRESS: "1"'));
for (const file of ['server.mjs', 'server/database.mjs', 'server/ai-service.mjs', 'server/ai-geometry.mjs', 'js/ai-wizard.js', 'js/ai-image.js', 'js/floor-geometry.js', 'js/furniture-geometry.js', 'css/ai-modeling.css', 'docs/ai-modeling.md']) {
  assert.ok(app(file), `missing AI asset: ${file}`);
}
assert.match(config, /^ingress_port: 28256$/m);
assert.match(config, /^panel_admin: true$/m);
assert.match(config, /^homeassistant_api: true$/m);
assert.match(config, /^auth_api: true$/m);
assert.ok(app('server/ha-bridge.mjs'));
assert.ok(!/^(?:ports|host_network|image):/m.test(config), 'build locally and expose only through Ingress');
const repository = read('repository.yaml');
assert.match(repository, /^url: https:\/\/github\.com\/yuanxin32323\/DDDHome$/m);
assert.ok(repository.includes(config.match(/^url: .+$/m)[0]), 'add-on and repository URLs agree');
const compose = app('compose.yaml');
assert.ok(compose.includes('127.0.0.1:28256:28256') && compose.includes('3dhome-data:/data'));
assert.ok(compose.includes('${APP_PASSWORD:?') && !compose.includes('ADDON_INGRESS'), 'Compose requires standalone authentication');
const env = app('.env.example');
assert.ok(env.split('\n').filter(line => line && !line.startsWith('#')).join('\n') === 'APP_PASSWORD=', 'template contains no password');
const pkg = JSON.parse(app('package.json'));
assert.equal(pkg.license, 'AGPL-3.0-only');
assert.equal(lock.packages[''].license, pkg.license, 'root package license matches lockfile');
assert.match(read('LICENSE'),
  /^\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
assert.match(pkg.dependencies['pdfjs-dist'], /^\d+\.\d+\.\d+$/, 'PDF.js is a pinned runtime dependency');
const docker = app('Dockerfile');
assert.equal(pkg.dependencies.ws, lock.packages['node_modules/ws'].version);
assert.ok(docker.includes('/build/node_modules/ws /app/node_modules/ws'), 'container includes the HA WebSocket bridge dependency');
assert.ok(docker.includes('HOST=0.0.0.0 PORT=28256 DATA_DIR=/data') && docker.includes('EXPOSE 28256'));
const dockerIgnore = (app('.dockerignore')).split(/\r?\n/);
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  assert.ok(read(file) === app(file), `Missing or inconsistent license file: ${file}`);
  assert.ok(dockerIgnore.includes(`!${file}`), `Docker build context must include ${file}`);
}
assert.ok(docker.includes('COPY LICENSE THIRD_PARTY_NOTICES.md ./'), 'container includes license and third-party notices');
assert.ok(docker.includes('/build/node_modules/pdfjs-dist /app/node_modules/pdfjs-dist'), 'container includes PDF.js worker, fonts, cmaps and wasm');
assert.ok(docker.includes('COPY package.json server.mjs index.html ./') && docker.includes('COPY server/ ./server/')
  && docker.includes('CMD ["node", "server.mjs"]'), 'container includes and starts the Node backend');
assert.ok(!/python/i.test(docker) && Object.values(pkg.scripts).every(command => !/\bpython\b/.test(command)), 'release runtime and commands use Node only');
console.log(`Public tree OK: ${entries.size} files (${head ? 'HEAD' : 'staged'}). Review the diff before sharing.`);
