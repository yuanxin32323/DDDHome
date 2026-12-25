export const LABEL_GROUND = .04;
// Plan collections: 24px marker radius + 6px space + 22px caption half-height.
export const EDIT_LABEL_LIFT = 52;
// Reserve and place the same 48px marker / 44px caption hit areas with the
// same clearance, including when two neighbouring icons flank a caption.
export const MARKER_GAP = 2;

// A high wall unit can sit just below the ceiling. Expose the model and a
// short stem outside the 44px hit area, without changing the world anchor.
export function clearModelPin(point, pin) {
  if (!point || !pin || Math.abs(point.x - pin.x) >= 32 || Math.abs(point.y - pin.y) >= 32) return point;
  return { x: point.x, y: pin.y - 32 };
}

export function labelBox({ x, y }, { width, height }) {
  return { left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 };
}

// The closest free centre lies on the requested row or next to an obstacle
// edge. Prefer a small sideways correction to switching rows. Limit the actual
// distance, not the weighted score, so vertical fallbacks remain available.
export function nearestLabel(anchor, size, viewport, blocked, limit, gap = 4, verticalCost = 1.8) {
  const left = size.width / 2 + 2, right = viewport.width - left;
  const top = size.height / 2 + 2, bottom = viewport.height - top;
  const ex = size.width / 2 + gap, ey = size.height / 2 + gap;
  const { x, y } = anchor;
  if (x >= left && x <= right && y >= top && y <= bottom &&
      !blocked.some(b => x > b.left - ex && x < b.right + ex && y > b.top - ey && y < b.bottom + ey)) return { x, y };
  const nearby = blocked.filter(b => x + limit > b.left - ex && x - limit < b.right + ex &&
    y + limit > b.top - ey && y - limit < b.bottom + ey).sort((a, b) => a.left - b.left);
  const rows = new Set([Math.max(top, Math.min(y, bottom))]);
  for (const b of nearby) {
    rows.add(b.top - ey);
    rows.add(b.bottom + ey);
  }
  let best = null, score = Infinity;
  for (const py of rows) {
    const dy = py - y;
    if (py < top || py > bottom || Math.abs(dy) > limit || Math.abs(dy) * verticalCost >= score) continue;
    let start = left;
    function consider(end) {
      if (start > end) return;
      const px = Math.max(start, Math.min(x, end));
      const cost = Math.hypot(px - x, dy * verticalCost);
      if (cost >= score || Math.hypot(px - x, dy) > limit) return;
      score = cost;
      best = { x: px, y: py };
    }
    for (const b of nearby) {
      if (py <= b.top - ey || py >= b.bottom + ey) continue;
      consider(Math.min(right, b.left - ex));
      start = Math.max(start, b.right + ex);
      if (start > right) break;
    }
    consider(right);
  }
  return best;
}
