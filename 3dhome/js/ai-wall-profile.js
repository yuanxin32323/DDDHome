// The wizard uses immutable, white-backed source canvases. Keep only a single
// channel per pixel; a replacement canvas can be collected with its profile.
const cache = new WeakMap();

export function readPlanInk(canvas) {
  const { width, height } = canvas, cached = cache.get(canvas);
  if (cached?.width === width && cached.height === height) return cached;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const ink = new Uint8Array(width * height);
  for (let i = 0; i < ink.length; i++) {
    const p = i * 4;
    ink[i] = (255 - (pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3) * pixels[p + 3] / 255;
  }
  const result = { ink, width, height };
  cache.set(canvas, result);
  return result;
}

// Read perpendicular to the proposed centerline. Only a clean pair of narrow,
// approximately symmetric strokes counts. Solid fills and multi-line frames
// are deliberately left to the user.
function section(image, x, y, nx, ny, scale) {
  const at = d => {
    const i = Math.round(x + nx * d), j = Math.round(y + ny * d);
    if (i < 0 || j < 0 || i >= image.width || j >= image.height) return 0;
    return image.ink[j * image.width + i];
  };
  const threshold = 60;
  if (at(0) >= threshold) return null;
  const radius = Math.min(98, Math.ceil(.27 / scale));
  function stroke(sign) {
    let sum = 0, position = 0, start = 0;
    for (let i = 1; i <= radius; i++) {
      const value = at(sign * i);
      if (value < threshold) {
        if (sum) return { distance: position / sum, width: i - start, end: i };
        continue;
      }
      if (!sum) start = i;
      sum += value; position += i * value;
    }
  }
  const a = stroke(-1), b = stroke(1);
  if (!a || !b) return null;
  const width = a.distance + b.distance, center = (b.distance - a.distance) / 2;
  if (width < 6 || width * scale < .065 || width * scale > .40 ||
      Math.abs(center) > Math.max(1, width * .16) ||
      Math.max(a.width, b.width) > Math.max(2, width * .23)) return null;
  // A bed or cabinet may touch one side. Extra rails on both sides are
  // more typical of a window profile or a double-framed panel.
  let left = false, right = false;
  for (let i = 1; i < width * .25; i++) {
    left ||= at(-a.end - i) >= threshold;
    right ||= at(b.end + i) >= threshold;
  }
  if (left && right) return null;
  return { width, center };
}

function measure(image, wall, scale, openings, furniture) {
  const dx = wall.x2 - wall.x1, dy = wall.y2 - wall.y1, length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 32 || length * scale < .75) return;
  const ux = dx / length, uy = dy / length;
  const gaps = openings.filter(o => o.wallId === wall.id ||
    Math.abs((o.x - wall.x1) * uy - (o.y - wall.y1) * ux) * scale < .08);
  const margin = Math.min(length * .15, .18 / scale);
  const count = Math.min(64, Math.floor((length - 2 * margin) / 2));
  const step = (length - 2 * margin) / count, pairs = [];
  let tested = 0;
  for (let i = 0; i < count; i++) {
    const d = margin + step * (i + .5), x = wall.x1 + d * ux, y = wall.y1 + d * uy;
    if (gaps.some(o => Math.abs((o.x - x) * ux + (o.y - y) * uy) < o.width / 2 + .05 / scale)) continue;
    if (furniture.some(f => Math.abs((x - f.x) * f.cos + (y - f.y) * f.sin) <= f.width / 2 &&
        Math.abs((y - f.y) * f.cos - (x - f.x) * f.sin) <= f.depth / 2)) continue;
    tested++;
    const pair = section(image, x, y, -uy, ux, scale);
    if (pair) pairs.push(pair);
  }
  // Require at least half a metre of exposed wall, not just a pair of jambs.
  if (tested < 12 || tested * step * scale < .50 || pairs.length < tested * .8) return;
  const median = key => pairs.map(pair => pair[key]).sort((a, b) => a - b)[Math.floor(pairs.length / 2)];
  const width = median('width'), center = median('center');
  const consistent = pairs.filter(pair => Math.abs(pair.width - width) <= Math.max(1.25, width * .06) &&
    Math.abs(pair.center - center) <= Math.max(1.25, width * .05));
  if (consistent.length >= tested * .8) return Math.round(width * 10) / 10;
}

/** Return optional pixel widths only; never replace explicit thickness or edit the draft. */
export function inferWallThickness(canvas, recognition, scale) {
  const result = new Map();
  if (!canvas || !recognition?.walls?.length || !Number.isFinite(scale) || scale <= 0 ||
      !canvas.width || !canvas.height || canvas.width > 2400 || canvas.height > 2400 ||
      (recognition.imageWidth != null && recognition.imageWidth !== canvas.width) ||
      (recognition.imageHeight != null && recognition.imageHeight !== canvas.height)) return result;
  const candidates = recognition.walls.filter(w => w?.id && w.thickness === undefined);
  if (!candidates.length) return result;
  let image;
  try { image = readPlanInk(canvas); } catch { return result; }
  const furniture = (recognition.furniture || []).map(item => {
    const angle = (item.rotation || 0) * Math.PI / 180;
    return { ...item, sin: Math.sin(angle), cos: Math.cos(angle) };
  });
  for (const wall of candidates) {
    const width = measure(image, wall, scale, recognition.openings || [], furniture);
    if (width) result.set(wall.id, width);
  }
  return result;
}
