// Estimate one plan on a light sheet, not a generic "trim all white pixels".
// Work on a small preview. All returned edges are in the ORIGINAL page's units.
function projections(mask, width, height, inset = null) {
  const x = new Uint32Array(width), y = new Uint32Array(height);
  let count = 0;
  for (let j = inset?.top ?? 0; j < (inset?.bottom ?? height); j++) {
    for (let i = inset?.left ?? 0; i < (inset?.right ?? width); i++) {
      if (mask[j * width + i]) { x[i]++; y[j]++; count++; }
    }
  }
  return { x, y, count };
}

function frameEdges(axis, span) {
  // A sheet frame must have two thin, almost page-length strokes near the edges.
  const start = axis.findIndex(value => value > span * .75);
  const end = axis.findLastIndex(value => value > span * .75);
  if (start < 0 || end - start < axis.length * .84) return null;
  const gap = Math.ceil(axis.length * .009);
  // Strokes outside the rectangle could be dimensions around actual perimeter walls.
  if (axis.subarray(0, Math.max(0, start - gap)).some(value => value > 2) ||
      axis.subarray(end + gap + 1).some(value => value > 2)) return null;
  return { start: start + gap, end: end - gap, extent: (end - start) / axis.length };
}

function inkRange(axis, span, framed) {
  // Join nearby baselines, dimensions and labels. Never choose between two plans.
  const bands = [];
  for (let i = 0; i < axis.length; i++) {
    if (!axis[i]) continue;
    if (!bands.length || i - bands.at(-1).end > axis.length * .09) {
      bands.push({ start: i, end: i, peak: 0, count: 0 });
    }
    const band = bands.at(-1);
    band.end = i + 1;
    band.peak = Math.max(band.peak, axis[i]);
    band.count += axis[i];
  }
  if (!bands.length || bands.length > 2) return null;
  if (bands.length === 2) {
    const [first, last] = bands;
    // Only drop a small, distant bottom/right caption on a framed sheet.
    // A long stroke there may be a dimension line: keep the whole sheet instead.
    if (!framed || last.start < axis.length * .85 || last.end - last.start > axis.length * .09 ||
        last.peak > span * .22 || last.count > first.count * .15) return null;
  }
  const { start, end } = bands[0];
  if (end - start < Math.max(80, axis.length * .22)) return null;
  return { start, end };
}

function hasLines(axis, range, span) {
  // Require separated long lines on both axes, not a logo or a block of text.
  let first;
  for (let i = range.start; i < range.end; i++) {
    if (axis[i] < span * .22) continue;
    first ??= i;
    if (i - first > (range.end - range.start) * .35) return true;
  }
  return false;
}

export function findPlanCrop({ data, width, height }, originalWidth, originalHeight) {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const p = 4 * i;
    mask[i] = data[p] + data[p + 1] + data[p + 2] < 3 * 228;
  }
  let ink = projections(mask, width, height);
  if (ink.count < mask.length * .001 || ink.count > mask.length * .22) return null;
  const fx = frameEdges(ink.x, height), fy = frameEdges(ink.y, width);
  const framed = fx && fy && Math.max(fx.extent, fy.extent) > .94;
  if (framed) {
    ink = projections(mask, width, height, { left: fx.start, right: fx.end, top: fy.start, bottom: fy.end });
    // Do not peel off a rectangular exterior wall connected to the floor plan.
    if (ink.x[fx.start] || ink.x[fx.end - 1] || ink.y[fy.start] || ink.y[fy.end - 1]) return null;
  }
  const x = inkRange(ink.x, height, framed), y = inkRange(ink.y, width, framed);
  if (!x || !y) return null;
  const w = x.end - x.start, h = y.end - y.start;
  if (ink.count > w * h * .22 || !hasLines(ink.x, x, h) || !hasLines(ink.y, y, w)) return null;
  const margin = Math.max(6, Math.ceil(Math.max(w, h) * .035));
  const left = Math.max(0, Math.floor((x.start - margin) * originalWidth / width));
  const top = Math.max(0, Math.floor((y.start - margin) * originalHeight / height));
  const right = Math.min(originalWidth, Math.ceil((x.end + margin) * originalWidth / width));
  const bottom = Math.min(originalHeight, Math.ceil((y.end + margin) * originalHeight / height));
  if ((right - left) * (bottom - top) > originalWidth * originalHeight * .7) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}
