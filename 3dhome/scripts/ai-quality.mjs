/** Generate synthetic reference assets; --evaluate explicitly calls the configured AI gateway. Never applies a floor. */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { qualityFixtures, qualityThresholds, wallTolerance, furnitureTolerance, scoreRecognition, meetsQualityTargets } from './ai-quality-fixtures.mjs';
import { floorPlanPdf } from './ai-fixtures.mjs';
import { compileFloorDraft, calibrationScale } from '../js/ai-floor-plan.js';
import { furnitureMetrics } from '../js/ai-preview.js';
import { frontAngle } from '../js/furniture-facing.js';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const corpus = path.resolve(option('corpus') || path.join(root, 'docs/verification', `ai-corpus-${Date.now()}`));

if (!process.argv.includes('--evaluate')) {
  await mkdir(corpus, { recursive: true });
  const pdfRoot = path.join(root, 'node_modules/pdfjs-dist');
  const assets = createServer(async (req, res) => {
    const route = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (route === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><html><body>Isolated synthetic floor-plan generator</body></html>'); return; }
    const file = path.resolve(pdfRoot, route.replace(/^\/pdfjs\//, ''));
    if (!route.startsWith('/pdfjs/') || !file.startsWith(pdfRoot + path.sep)) { res.writeHead(403).end(); return; }
    try { const bytes = await readFile(file); res.writeHead(200, { 'content-type': /\.m?js$/.test(file) ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' }); res.end(bytes); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(r => assets.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); await page.goto(`http://127.0.0.1:${assets.address().port}/`);
    const cases = qualityFixtures();
    const pdf = floorPlanPdf(); await writeFile(path.join(corpus, 'two-pages.pdf'), pdf);
    for (const fixture of cases) {
      const labels = fixture.id === 'cabinet-facing' ? fixture.recognition.furniture.map(item => {
        const angle = frontAngle(item) * Math.PI / 180;
        return { name: item.name, x: item.x + Math.cos(angle) * 45, y: item.y + Math.sin(angle) * 30 + 4 };
      }) : [];
      const base64 = await page.evaluate(async ({ fixture, pdf, labels }) => {
        const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 400;
        const context = canvas.getContext('2d');
        if (fixture.pdfPage) {
          const pdfjs = await import('/pdfjs/build/pdf.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.mjs';
          const task = pdfjs.getDocument({ data: Uint8Array.from(atob(pdf), v => v.charCodeAt(0)), isEvalSupported: false, standardFontDataUrl: '/pdfjs/standard_fonts/', cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, wasmUrl: '/pdfjs/wasm/' });
          const document = await task.promise, pdfPage = await document.getPage(fixture.pdfPage);
          await pdfPage.render({ canvasContext: context, viewport: pdfPage.getViewport({ scale: 1 }), background: 'white' }).promise;
          await task.destroy();
        } else {
          context.fillStyle = '#fff'; context.fillRect(0, 0, 600, 400);
          if (fixture.blur) context.filter = `blur(${fixture.blur}px)`;
          const plan = fixture.recognition;
          context.strokeStyle = '#20262c'; context.lineWidth = 6;
          for (const wall of plan.walls) { context.beginPath(); context.moveTo(wall.x1, wall.y1); context.lineTo(wall.x2, wall.y2); context.stroke(); }
          for (const opening of plan.openings) {
            const wall = plan.walls.find(w => w.id === opening.wallId), angle = Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
            context.save(); context.translate(opening.x, opening.y); context.rotate(angle);
            context.fillStyle = '#fff'; context.fillRect(-opening.width / 2, -5, opening.width, 10);
            context.lineWidth = 1.5; context.strokeStyle = '#333'; context.strokeRect(-opening.width / 2, -2, opening.width, 4);
            if (opening.type === 'door') { context.beginPath(); context.arc(-opening.width / 2, 0, opening.width, 0, Math.PI / 2); context.stroke(); }
            else { context.beginPath(); context.moveTo(-opening.width / 2, 0); context.lineTo(opening.width / 2, 0); context.stroke(); }
            context.restore();
          }
          for (const furniture of plan.furniture) {
            context.save(); context.translate(furniture.x, furniture.y); context.rotate(furniture.rotation * Math.PI / 180);
            context.fillStyle = '#e9eceb'; context.strokeStyle = '#666'; context.lineWidth = 1.5;
            context.fillRect(-furniture.width / 2, -furniture.depth / 2, furniture.width, furniture.depth);
            context.strokeRect(-furniture.width / 2, -furniture.depth / 2, furniture.width, furniture.depth);
            if (furniture.type === 'sofa') {
              const { width, depth } = furniture;
              context.fillStyle = '#abb3b6'; context.fillRect(-width / 2 + 1, -depth / 2 + 1, width - 2, 9);
              context.strokeRect(-width / 2 + 7, -depth / 2 + 10, width - 14, depth - 12);
              context.beginPath(); context.moveTo(0, -depth / 2 + 10); context.lineTo(0, depth / 2 - 2); context.stroke();
            }
            if (furniture.type === 'bed') { context.strokeRect(-furniture.width / 2 + 8, -furniture.depth / 2 + 6, furniture.width / 2 - 12, 18); context.strokeRect(4, -furniture.depth / 2 + 6, furniture.width / 2 - 12, 18); }
            // Draw the actual door side before rotating the symbol, not a
            // symmetric outline that would make a 180° error unknowable.
            if (furniture.type === 'wardrobe' || furniture.type === 'sideboard') {
              const x = furniture.width / 2, y = furniture.depth / 2;
              context.strokeRect(-x, -y, 2 * x - 4, y);
              context.strokeRect(-x, 0, 2 * x - 4, y);
              context.fillStyle = '#333';
              for (const sign of [-1, 1]) context.fillRect(x - 2, sign * 10 - 5, 3, 10);
              if (furniture.type === 'wardrobe') {
                context.beginPath();
                for (const top of [-y, 0]) {
                  context.moveTo(-x, top); context.lineTo(x - 4, top + y);
                  context.moveTo(-x, top + y); context.lineTo(x - 4, top);
                }
                context.stroke();
              }
            }
            if (furniture.type === 'counter') {
              const x = furniture.width / 2, y = furniture.depth / 2;
              context.strokeRect(-x, y - 4, 2 * x, 4);
              context.strokeRect(-x + 10, -y + 6, 32, 17);
              for (const cx of [x - 37, x - 18]) {
                context.beginPath(); context.arc(cx, -2, 7, 0, 2 * Math.PI); context.stroke();
              }
              context.fillStyle = '#333'; context.fillRect(-9, y - 2, 18, 3);
            }
            context.restore();
          }
          context.fillStyle = '#333'; context.font = '14px sans-serif'; context.textAlign = 'center';
          for (const label of labels) context.fillText(label.name, label.x, label.y);
          context.font = '18px sans-serif';
          for (const room of plan.rooms) context.fillText(room.name, room.x, room.y);
          for (const dimension of plan.dimensions) { context.fillText(`${dimension.lengthMeters.toFixed(2)} m`, (dimension.x1 + dimension.x2) / 2, 25); context.strokeStyle = '#999'; context.lineWidth = 1; context.beginPath(); context.moveTo(dimension.x1, 36); context.lineTo(dimension.x2, 36); context.stroke(); }
        }
        return canvas.toDataURL('image/png').split(',')[1];
      }, { fixture, pdf: pdf.toString('base64'), labels });
      await writeFile(path.join(corpus, fixture.id + '.png'), Buffer.from(base64, 'base64'));
    }
    await writeFile(path.join(corpus, 'manifest.json'), JSON.stringify({ synthetic: true, dimensions: { width: 600, height: 400 }, thresholds: qualityThresholds, wallTolerance, furnitureTolerance, cases }, null, 2));
    console.log(`Created ${cases.length} synthetic PNGs, a two-page PDF and reference manifest: ${corpus}`);
    console.log('No AI service or Home Assistant was contacted. Recognition accuracy remains unmeasured.');
  } finally { await browser.close(); await new Promise(r => assets.close(r)); }
} else {
  const base = option('base-url');
  const mode = process.argv.includes('--structure') ? 'structure' : 'layered';
  const timeout = mode === 'layered' ? 390000 : 210000;
  if (!base || !option('corpus')) throw new Error('--evaluate requires explicit --base-url and --corpus; it sends these synthetic images to the configured AI service');
  const parsed = new URL(base); if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('Invalid application base URL');
  const endpoint = base.replace(/\/$/, '') + '/api/ai/';
  const headers = { 'content-type': 'application/json', ...(process.env.AI_APP_AUTH ? { Authorization: process.env.AI_APP_AUTH } : {}) };
  const api = async (route, method = 'GET', body) => {
    const response = await fetch(endpoint + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `Application returned ${response.status}`); return data;
  };
  const manifest = JSON.parse(await readFile(path.join(corpus, 'manifest.json'), 'utf8'));
  if (manifest.synthetic !== true) throw new Error('This runner accepts only the generated synthetic corpus');
  const settings = await api('settings'), results = [];
  for (const fixture of manifest.cases) {
    let job, started = Date.now();
    try {
      const bytes = await readFile(path.join(corpus, fixture.id + '.png'));
      job = await api('jobs', 'POST', { image: 'data:image/png;base64,' + bytes.toString('base64'), width: 600, height: 400, mode });
      while (['queued', 'running'].includes(job.status) && Date.now() - started < timeout) { await new Promise(r => setTimeout(r, 1200)); job = await api('jobs/' + job.id); }
      if (job.status !== 'ready') throw new Error(job.error || 'Task did not complete');
      const draft = compileFloorDraft(structuredClone(job.recognition), { calibration: fixture.calibration, furnitureMetrics, includeFurniture: mode !== 'structure' });
      const score = scoreRecognition(fixture.recognition, job.recognition, calibrationScale(fixture.calibration, 600, 400),
        { mode, compiledFurniture: draft.displayRecognition.furniture ?? [] });
      results.push({ id: fixture.id, clarity: fixture.clarity, seconds: (Date.now() - started) / 1000, ...score, validGeometry: draft.validGeometry,
        meetsTargets: meetsQualityTargets(score, draft.validGeometry, { mode }) });
    } catch (error) { results.push({ id: fixture.id, error: error.message, meetsTargets: false }); }
    finally { if (job?.id) await api('jobs/' + job.id, 'DELETE').catch(() => {}); }
    const result = results.at(-1);
    const facing = result.furnitureFacingCount
      ? `; facing (raw → compiled): ${result.furnitureFacingAccuracy} → ${result.compiledFurnitureFacingAccuracy}` : '';
    console.log(`${fixture.id}: ${result.meetsTargets ? 'target met' : 'review required'}${facing}`);
  }
  const output = path.join(corpus, `evaluation-${Date.now()}.json`);
  await writeFile(output, JSON.stringify({ generatedAt: new Date().toISOString(), mode, thresholds: qualityThresholds, wallTolerance, furnitureTolerance,
    model: settings.model, source: 'real configured provider', layoutApplied: false, results }, null, 2));
  console.log(`Evaluation saved: ${output}`);
}
