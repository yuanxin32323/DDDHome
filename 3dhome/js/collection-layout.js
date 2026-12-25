const overlaps = (a, b) => Math.abs(a.x - b.x) < 112 && Math.abs(a.y - b.y) < 48;
export const MEMBER_LIFT = 34;

// A ceiling label can be far from its device. Use the true endpoint for
// intersection tests and the preferred caption position for packing.
const endpoint = p => p && (p.endpoint || { x: p.x, y: p.y + MEMBER_LIFT });
const orient = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
function crosses(a, b, c, d) {
  return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
}

// Separating axes for a segment and an axis-aligned rectangle: the two
// screen axes, then the normal to the segment.
function through(a, b, box) {
  if (Math.max(a.x, b.x) <= box.left || Math.min(a.x, b.x) >= box.right ||
      Math.max(a.y, b.y) <= box.top || Math.min(a.y, b.y) >= box.bottom) return false;
  const width = box.right - box.left, height = box.bottom - box.top;
  const center = { x: box.left + width / 2, y: box.top + height / 2 };
  return Math.abs(orient(a, b, center)) * 2 < width * Math.abs(a.y - b.y) + height * Math.abs(a.x - b.x);
}

const labelBox = p => ({ left: p.x - 56, right: p.x + 56, top: p.y - 24, bottom: p.y + 24 });

// Swapping two crossing segments' label slots strictly shortens their total
// length. Only swap target positions, never device identities or DOM nodes.
function uncross(members) {
  for (let pass = 0; pass < members.length; pass++) {
    let changed = false;
    for (let i = 0; i < members.length; i++) {
      const a = members[i];
      if (!a.device) continue;
      for (let j = i + 1; j < members.length; j++) {
        const b = members[j];
        if (b.device && crosses(a.device, a.slot, b.device, b.slot)) {
          [a.slot, b.slot] = [b.slot, a.slot];
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
}

// Only run after navigation. If the existing slots still work, the labels
// should not shuffle just because another valid layout might be shorter.
export function leadersObstructed(offsets, base, preferredPoints) {
  const lines = [];
  for (const [id, offset] of offsets) {
    const device = endpoint(preferredPoints.get(id));
    if (!device) continue;
    const slot = { x: base.x + offset.x, y: base.y + offset.y };
    const box = labelBox(slot);
    if (Math.abs(slot.x - device.x) < 56 && Math.abs(slot.y - device.y) < 24) return true;
    for (const other of lines) {
      if (crosses(device, slot, other.device, other.slot) ||
          through(device, slot, other.box) || through(other.device, other.slot, box)) return true;
    }
    lines.push({ device, slot, box });
  }
  return false;
}

export function validLabelPoint(point, occupied, bounds, obstacles) {
  return point.x >= bounds.left && point.x <= bounds.right && point.y >= bounds.top && point.y <= bounds.bottom
    && !occupied.some(other => overlaps(point, other))
    && !obstacles.some(box => point.x + 56 > box.left && point.x - 56 < box.right && point.y + 24 > box.top && point.y - 24 < box.bottom);
}

function localSlots(device, preferred) {
  if (preferred.endpoint) {
    const local = [];
    for (const dx of [0, -68, 68]) {
      for (const dy of [0, -MEMBER_LIFT, MEMBER_LIFT]) local.push({ x: preferred.x + dx, y: preferred.y + dy });
    }
    return local;
  }
  const { x, y } = device;
  if (preferred.marker) {
    // A 48px drag target blocks every regular 34px stem. Look just past
    // its edges before resorting to a remote slot on the screen grid.
    const local = [];
    for (const dx of [0, -42, 42, -84, 84]) {
      if (Math.abs(dx) >= 84) local.push({ x: x + dx, y });
      for (const dy of [-52, 52]) local.push({ x: x + dx, y: y + dy });
    }
    return local;
  }
  // Prefer a short stem above the light. When blocked, look around that
  // light before falling back to more distant positions on the screen grid.
  const local = [preferred, { x, y: y + MEMBER_LIFT }];
  for (const dx of [-68, 68]) {
    for (const dy of [0, -MEMBER_LIFT, MEMBER_LIFT]) local.push({ x: x + dx, y: y + dy });
  }
  return local;
}

function nearbySlot(device, preferred, candidates, devices, placed, occupied, bounds, obstacles) {
  let best, cost = Infinity;
  for (const slot of candidates) {
    let score = Math.hypot(preferred.x - slot.x, preferred.y - slot.y);
    if (score >= cost || !validLabelPoint(slot, occupied, bounds, obstacles)) continue;
    const box = labelBox(slot);
    // Avoid covering any device dot, even one not yet assigned a slot.
    for (const dot of devices) {
      if (Math.abs(dot.x - slot.x) < 59 && Math.abs(dot.y - slot.y) < 27) score += 500;
    }
    for (const obstacle of obstacles) {
      // The first segment necessarily starts inside its own drag handle.
      if (device.x >= obstacle.left && device.x <= obstacle.right &&
          device.y >= obstacle.top && device.y <= obstacle.bottom) continue;
      if (through(device, slot, obstacle)) score += obstacle.marker ? 38 : 250;
    }
    for (const other of placed) {
      if (through(device, slot, other.box)) score += 250;
      if (!other.device) continue;
      if (through(other.device, other.slot, box)) score += 250;
      if (crosses(device, slot, other.device, other.slot)) score += 500;
    }
    if (score < cost) { best = slot; cost = score; }
  }
  return best;
}

/** Allocate once; camera movement subsequently translates these offsets as a unit. */
export function arrangeCollection(ids, anchor, bounds, obstacles, side, preferredPoints = new Map()) {
  const slots = [];
  for (let y = bounds.top; y <= bounds.bottom; y += 52) {
    for (let x = bounds.left; x <= bounds.right; x += 116) slots.push({ x, y });
  }
  const preferred = { x: anchor.x + side * 122, y: anchor.y };
  slots.sort((a, b) => Math.hypot(a.x - preferred.x, a.y - preferred.y) - Math.hypot(b.x - preferred.x, b.y - preferred.y));
  const devices = Array.from(preferredPoints.values(), endpoint).filter(Boolean);
  function allocate(grid, gridOnly) {
    const occupied = [anchor], placed = [];
    for (const id of ids) {
      if (gridOnly && placed.length === grid.length) break;
      const point = preferredPoints.get(id);
      const device = endpoint(point);
      const candidates = device && !gridOnly ? localSlots(device, point).concat(grid) : grid;
      const slot = device
        ? nearbySlot(device, point.endpoint ? point : device, candidates, devices, placed, occupied, bounds, obstacles)
        : grid.find(candidate => validLabelPoint(candidate, occupied, bounds, obstacles));
      if (!slot) continue;
      occupied.push(slot);
      placed.push({ id, device, slot, box: labelBox(slot) });
    }
    return placed;
  }
  let placed = allocate([preferred, ...slots], false);
  // A local position can span several cells. Only repack on overflow if
  // the non-overlapping grid can actually display more devices.
  if (placed.length < ids.length) {
    const free = slots.filter(slot => validLabelPoint(slot, [anchor], bounds, obstacles));
    if (free.length > placed.length) placed = allocate(free, true);
  }
  uncross(placed);
  return new Map(placed.map(({ id, slot }) => [id, { x: slot.x - anchor.x, y: slot.y - anchor.y }]));
}

/** Clamp the cloud as a unit, never shuffle members or change visible membership. */
export function translateCollection(offsets, anchor, bounds, obstacles) {
  const points = [...offsets.values()].map(offset => ({ x: anchor.x + offset.x, y: anchor.y + offset.y }));
  if (!points.length) return { x: 0, y: 0, valid: true };
  const minX = Math.min(...points.map(p => p.x));
  const maxX = Math.max(...points.map(p => p.x));
  const minY = Math.min(...points.map(p => p.y));
  const maxY = Math.max(...points.map(p => p.y));
  const clampX = x => Math.max(bounds.left - minX, Math.min(bounds.right - maxX, x));
  const clampY = y => Math.max(bounds.top - minY, Math.min(bounds.bottom - maxY, y));
  const base = { x: clampX(0), y: clampY(0) };
  // The clamped translation is continuous during navigation. Obstacle-induced
  // direction changes are deferred to the stationary layout pass instead.
  const valid = points.every(p => validLabelPoint({ x: p.x + base.x, y: p.y + base.y }, [anchor], bounds, obstacles));
  return { ...base, valid };
}
