/** Exercise browser decoding, crop mapping and PDF re-rendering with no app or provider. */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { floorPlanPdf } from './ai-fixtures.mjs';
import { imagePayload, loadFloorPlanFile } from '../js/ai-image.js';

// No large pixel buffers: model a compressed image over the gateway limit.
const bigPreview = { width: 2400, height: 2000, toDataURL: () => 'data:image/png;base64,' + 'a'.repeat(12 * 1024 * 1024) };
assert.throws(() => imagePayload(bigPreview), /请裁切/);
assert.equal(imagePayload(bigPreview, { preview: true }).width, 2400, 'can still crop an oversized local image');
assert.throws(() => imagePayload(bigPreview), /请裁切/, 'preview does not relax later submissions');
await assert.rejects(loadFloorPlanFile({ size: 21 * 1024 * 1024 }), /20MB/);
const header = Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000', 'hex');
header.writeUInt32BE(10000, 16); header.writeUInt32BE(5000, 20);
await assert.rejects(loadFloorPlanFile(new File([header], 'oversized.png')), /4000 万/);

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const origin = 'http://fixture.invalid';
  await page.route('**/*', route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<input type="file">' });
    if (!/^\/(js\/ai-[\w-]+\.js|node_modules\/pdfjs-dist\/[\w./-]+)$/.test(pathname)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL('..' + pathname, import.meta.url)) });
  });
  await page.goto(origin);
  const sample = process.argv.find(value => value.startsWith('--local-image='));
  if (sample) {
    // Local measurements only. Do not upload the file, create screenshots or persist its bytes.
    await page.locator('input').setInputFiles(sample.slice('--local-image='.length));
    console.log(await page.evaluate(async () => {
      const { loadFloorPlanFile, imagePayload } = await import('./js/ai-image.js');
      const documentFile = await loadFloorPlanFile(document.querySelector('input').files[0]);
      try {
        const canvas = await documentFile.page(1), full = await documentFile.page(1, { autoCrop: false });
        return { ...canvas.planInfo, processed: [canvas.width, canvas.height], uncropped: [full.width, full.height],
          encodedBytes: Math.ceil(imagePayload(canvas).image.split(',')[1].length * .75) };
      } finally { await documentFile.dispose(); }
    }));
  }
  const result = await page.evaluate(async pdfBase64 => {
    const { loadFloorPlanFile, cropFloorPlan, rotateFloorPlan, imagePayload, canvasFromImage } = await import('./js/ai-image.js');
    const size = canvas => [canvas.width, canvas.height];
    const canvas = document.createElement('canvas'); canvas.width = 4800; canvas.height = 3200;
    const c = canvas.getContext('2d');
    function clear() {
      c.fillStyle = '#fff'; c.fillRect(0, 0, 4800, 3200);
      c.fillStyle = '#111'; c.lineWidth = 4; c.strokeStyle = '#111';
    }
    async function currentImage() {
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      return loadFloorPlanFile(new File([png], 'test.png', { type: 'image/png' }));
    }
    clear();
    c.strokeRect(170, 6, 4460, 3188); // frame
    c.strokeRect(1260, 570, 2580, 1730);
    c.strokeRect(1260, 570, 1100, 1000);
    c.fillRect(1260, 445, 2580, 3); c.font = '50px sans-serif'; c.fillText('12,000', 2480, 420);
    c.font = '80px sans-serif'; c.fillText('Plan', 2180, 3020);
    c.fillStyle = '#f00'; c.fillRect(1480, 880, 240, 240);
    // Mark individual source pixels; a crop of the 2400-wide preview could not recover these.
    for (let i = 0; i < 32; i++) { c.fillStyle = i % 2 ? 'black' : 'white'; c.fillRect(1500 + i, 960, 1, 40); }
    const source = await currentImage(), auto = await source.page(1), full = await source.page(1, { autoCrop: false });
    const payload = imagePayload(auto);
    const restored = await canvasFromImage(payload.image);
    const partial = await cropFloorPlan(restored, { x: 10, y: 20 }, { x: 210, y: 120 });
    const rotated = rotateFloorPlan(full);
    // Upper-left of the 4800×3200 sheet becomes upper-right after a clockwise rotation.
    const detail = await cropFloorPlan(rotated, { x: 1200, y: 900 }, { x: 1000, y: 700 });
    const nested = await cropFloorPlan(detail, { x: 100, y: 100 }, { x: 300, y: 300 });
    const sample = nested.getContext('2d').getImageData(120, 0, 1, 32).data;
    const recovered = Array.from({ length: 32 }, (_, i) => sample[i * 4]);
    const fourTurns = rotateFloorPlan(rotateFloorPlan(rotateFloorPlan(rotated)));
    const originalOrientation = imagePayload(fourTurns).image === imagePayload(full).image;
    source.dispose();
    const released = await source.page(1).then(() => false, () => true);
    c.fillStyle = '#111'; c.fillRect(80, 240, 4, 2600);
    const outside = await currentImage(), exterior = await outside.page(1); outside.dispose();
    clear();
    c.strokeRect(420, 520, 1550, 1930); c.strokeRect(2850, 520, 1550, 1930);
    const two = await currentImage(), multiple = await two.page(1); two.dispose();
    clear();
    const blank = await currentImage(), empty = await blank.page(1); blank.dispose();
    const pdf = await loadFloorPlanFile(new File([Uint8Array.from(atob(pdfBase64), ch => ch.charCodeAt(0))],
      'synthetic.pdf', { type: 'application/pdf' }));
    const first = await pdf.page(1), second = await pdf.page(2);
    const cropped = await cropFloorPlan(first, { x: 75, y: 75 }, { x: 975, y: 675 });
    // Original PDF's upper-left corner is (50, 50) points. The crop begins at (25,25).
    const dark = cropped.getContext('2d').getImageData(200, 200, 1, 1).data[0];
    await pdf.dispose();
    // Widen the synthetic page while leaving all drawing commands and PDF offsets intact.
    const enlarged = atob(pdfBase64).replaceAll('[0 0 600 400]', '[0 0 999 799]');
    const padded = await loadFloorPlanFile(new File([Uint8Array.from(enlarged, ch => ch.charCodeAt(0))],
      'padded.pdf', { type: 'application/pdf' }));
    const pdfDetail = await padded.page(1);
    await padded.dispose();
    return { auto: auto.planInfo, autoSize: size(auto), fullSize: size(full), restoreSize: size(partial),
      payloadKeys: Object.keys(payload), detailSize: size(detail), nestedSize: size(nested), recovered,
      originalOrientation, released, multiple: multiple.planInfo.autoCropped, empty: empty.planInfo.autoCropped,
      exterior: exterior.planInfo.autoCropped,
      pdf: [size(first), size(second), size(cropped)], dark, pdfAuto: pdfDetail.planInfo, pdfAutoWidth: pdfDetail.width };
  }, floorPlanPdf().toString('base64'));
  assert.equal(result.auto.autoCropped, true);
  const { x, y, width, height } = result.auto.crop;
  assert.ok(x > 800 && x < 1260 && x + width > 3840 && x + width < 4200, 'plan has margins, frame removed');
  assert.ok(y > 100 && y < 380 && y + height > 2300 && y + height < 2700, 'dimension retained, caption excluded');
  assert.equal(result.autoSize[0], 2400, 'crop before scale');
  assert.deepEqual(result.fullSize, [2400, 1600]);
  assert.deepEqual(result.payloadKeys, ['image', 'width', 'height']);
  assert.deepEqual(result.restoreSize, [200, 100], 'recovered drafts without full-resolution files still crop');
  assert.deepEqual(result.detailSize, [400, 400]);
  assert.deepEqual(result.nestedSize, [200, 200]);
  assert.deepEqual(result.recovered, Array.from({ length: 32 }, (_, i) => i % 2 ? 0 : 255));
  assert.equal(result.originalOrientation, true);
  assert.equal(result.released, true);
  assert.equal(result.empty, false);
  assert.equal(result.multiple, false);
  assert.equal(result.exterior, false, 'do not crop potential dimensions outside a rectangle');
  assert.deepEqual(result.pdf, [[1800, 1200], [1800, 1200], [2400, 1600]]);
  assert.ok(result.dark < 50, 'PDF source pixels align after vector re-rendering');
  assert.ok(result.pdfAuto.autoCropped && result.pdfAuto.crop.width < 600 && result.pdfAutoWidth === 2400,
    'auto-cropped PDF region is re-rendered at high resolution');
  console.log('AI image: frame and title removal, retained dimensions, full-page fallback, rotation, original pixels, PDF and disposal passed');
} finally {
  await browser.close();
}
