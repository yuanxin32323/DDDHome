import { findPlanCrop } from './ai-plan-crop.js';

const MAX_FILE = 20 * 1024 * 1024;
const MAX_EDGE = 2400;
const MAX_PIXELS = 40_000_000;
const PREVIEW_EDGE = 1536;
// Do not put files, PDF objects or source coordinates in the recognition payload.
const sources = new WeakMap();

function sizedCanvas(width, height, edge = MAX_EDGE) {
  const factor = Math.min(1, edge / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, Math.round(width * factor)); canvas.height = Math.max(16, Math.round(height * factor));
  return canvas;
}

function raster(source, rect, edge = MAX_EDGE) {
  const canvas = sizedCanvas(rect.width, rect.height, edge), context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function fullPage({ width, height }) { return { x: 0, y: 0, width, height }; }

function locatePlan(source, original) {
  if (Math.min(source.width, source.height) < 180) return null;
  const preview = raster(source, fullPage(source), PREVIEW_EDGE);
  try {
    const pixels = preview.getContext('2d').getImageData(0, 0, preview.width, preview.height);
    return findPlanCrop(pixels, original.width, original.height);
  } finally { preview.width = preview.height = 0; }
}

function attach(canvas, metadata) {
  const { full, rect, turns, autoCropped, manualCropped } = metadata;
  sources.set(canvas, metadata);
  canvas.planInfo = { originalWidth: full.width, originalHeight: full.height, crop: { ...rect },
    autoCropped, manualCropped, rotation: turns * 90 };
  return canvas;
}

async function renderPdf(page, rect, scaleLimit) {
  const scale = Math.min(scaleLimit, MAX_EDGE / Math.max(rect.width, rect.height));
  const viewport = page.getViewport({ scale });
  const canvas = sizedCanvas(rect.width * scale, rect.height * scale);
  // Clip the vector page directly into a bounded output, never a full-size zoomed canvas.
  try {
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: 'white',
      transform: [1, 0, 0, 1, -rect.x * scale, -rect.y * scale] }).promise;
    return canvas;
  } finally { page.cleanup(); }
}

function checkImageSize(width, height) {
  if (width < 16 || height < 16 || width * height > MAX_PIXELS) {
    throw new Error('图片须至少 16×16 像素，总像素不能超过 4000 万');
  }
}

async function decode(file) {
  if (!file) throw new Error('原图已释放，请重新上传');
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('图片无法解码，请重新导出为 PNG 或 JPG'); }
  try { checkImageSize(bitmap.width, bitmap.height); }
  catch (error) { bitmap.close(); throw error; }
  return bitmap;
}

export async function loadFloorPlanFile(file) {
  if (!file || file.size > MAX_FILE) throw new Error('请选择不超过 20MB 的图片或 PDF');
  const extension = file.name.split('.').at(-1).toLowerCase();
  const signature = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  const ascii = new TextDecoder().decode(signature);
  if (file.type === 'application/pdf' || extension === 'pdf') {
    if (!ascii.startsWith('%PDF-')) throw new Error('文件内容不是有效 PDF');
    const pdfjs = await import('../node_modules/pdfjs-dist/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../node_modules/pdfjs-dist/build/pdf.worker.mjs', import.meta.url).href;
    const assets = new URL('../node_modules/pdfjs-dist/', import.meta.url).href;
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, enableXfa: false,
      cMapUrl: assets + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/' });
    task.onPassword = () => { task.destroy(); };
    let pdf;
    try { pdf = await task.promise; } catch { await task.destroy(); throw new Error('PDF 无法读取，请使用未加密的有效 PDF'); }
    return { name: file.name, pages: pdf.numPages,
      async page(number, { autoCrop = true } = {}) {
        const page = await pdf.getPage(number), full = fullPage(page.getViewport({ scale: 1 }));
        const original = await renderPdf(page, full, 3);
        const rect = autoCrop && locatePlan(original, full);
        const render = region => renderPdf(page, region, Math.min(10, MAX_EDGE * 6 / Math.max(full.width, full.height)));
        if (rect) original.width = original.height = 0;
        return attach(rect ? await render(rect) : original, { full, rect: rect || full, render, turns: 0,
          autoCropped: !!rect, manualCropped: false });
      }, dispose: () => task.destroy() };
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) && !['png', 'jpg', 'jpeg', 'webp'].includes(extension)) throw new Error('支持 PNG、JPG、WebP 和 PDF');
  const png = signature[0] === 137 && ascii.slice(1, 4) === 'PNG';
  const knownImage = png || signature[0] === 255 && signature[1] === 216 && signature[2] === 255 || ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  if (!knownImage) throw new Error('文件内容不是支持的图片格式');
  if (png && signature.length >= 24) {
    // Check the PNG header before attempting to allocate a large decoded bitmap.
    const header = new DataView(signature.buffer);
    checkImageSize(header.getUint32(16), header.getUint32(20));
  }
  // Keep only the compressed File between edits. Even a 20 MB input can be 160 MB decoded.
  async function render(rect) {
    const bitmap = await decode(file);
    try { return raster(bitmap, rect); }
    finally { bitmap.close(); }
  }
  return { name: file.name, pages: 1,
    async page(number, { autoCrop = true } = {}) {
      const bitmap = await decode(file);
      try {
        const full = fullPage(bitmap), rect = autoCrop && locatePlan(bitmap, full);
        return attach(raster(bitmap, rect || full), { full, rect: rect || full, render,
          turns: 0, autoCropped: !!rect, manualCropped: false });
      } finally { bitmap.close(); }
    },
    dispose() { file = null; } };
}

function turn(source, turns) {
  if (!turns) return source;
  const canvas = turns % 2 ? sizedCanvas(source.height, source.width) : sizedCanvas(source.width, source.height);
  const context = canvas.getContext('2d');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(turns * Math.PI / 2); context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

export function rotateFloorPlan(source) {
  const canvas = turn(source, 1), meta = sources.get(source);
  return meta ? attach(canvas, { ...meta, turns: (meta.turns + 1) % 4 }) : canvas;
}

export async function cropFloorPlan(source, a, b) {
  const left = Math.max(0, Math.round(Math.min(a.x, b.x))), top = Math.max(0, Math.round(Math.min(a.y, b.y)));
  const right = Math.min(source.width, Math.round(Math.max(a.x, b.x))), bottom = Math.min(source.height, Math.round(Math.max(a.y, b.y)));
  if (!(right - left >= 32 && bottom - top >= 32)) throw new Error('裁切区域至少为 32×32 像素');
  if (!left && !top && right === source.width && bottom === source.height) return source;
  const meta = sources.get(source);
  if (!meta) return raster(source, { x: left, y: top, width: right - left, height: bottom - top });
  // Undo display rotation before composing the crop with the previous source rectangle.
  function originalPoint(x, y) {
    let u = x / source.width, v = y / source.height;
    for (let i = 0; i < meta.turns; i++) [u, v] = [v, 1 - u];
    return { x: meta.rect.x + u * meta.rect.width, y: meta.rect.y + v * meta.rect.height };
  }
  const p = originalPoint(left, top), q = originalPoint(right, bottom);
  const rect = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y),
    width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
  const rendered = await meta.render(rect);
  const result = turn(rendered, meta.turns);
  if (result !== rendered) rendered.width = rendered.height = 0;
  return attach(result, { ...meta, rect, manualCropped: true });
}

export function imagePayload(canvas, { preview = false } = {}) {
  const image = canvas.toDataURL('image/png');
  // A large local preview must still be visible so the user can make a smaller crop.
  // The actual submission is encoded again with the default limit and checked server-side.
  if (!preview && image.length > 8 * 1024 * 1024 * 4 / 3) throw new Error('处理后的图片过大，请裁切户型区域后重试');
  return { image, width: canvas.width, height: canvas.height };
}

export async function canvasFromImage(url) {
  const image = new Image(); image.src = url; await image.decode();
  const canvas = sizedCanvas(image.naturalWidth, image.naturalHeight);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
