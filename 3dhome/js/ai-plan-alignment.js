// Pixel evidence for orthogonal CAD plans. A filled bearing wall can continue
// as two thin faces, or as multiple parallel strokes across a window.
const mid = (a, b) => (a + b) / 2;
const median = values => values.sort((a,b) => a - b)[Math.floor(values.length / 2)];

// Read across walls at regular intervals. Ignore text-sized fragments: a
// reliable face must run in the wall direction, not merely cross it once.
function scan({ ink, width, height }, axis, step, min, max) {
  const vertical = axis === 'x', size = vertical ? width : height, span = vertical ? height : width;
  const stride = vertical ? 1 : width, along = vertical ? width : 1;
  const rows = [];
  for (let i = step; i < span - step; i += step) {
    const strokes = [], offset = i * along;
    for (let j = 0; j < size;) {
      if (ink[offset + j * stride] < 50) { j++; continue; }
      const start = j++;
      while (j < size && ink[offset + j * stride] >= 50) j++;
      if (j - start > max) continue;
      const center = mid(start, j - 1);
      const stable = delta => {
        const p = offset + along * delta + Math.round(center) * stride;
        return ink[p] >= 50 || (start > 0 && ink[p - stride] >= 50) || (j < size && ink[p + stride] >= 50);
      };
      if (stable(step) && stable(-step)) strokes.push({ center, size: j - start });
    }
    // Extremely dense hatching and continuous tones are not a clean CAD
    // section. Discard the row rather than pairing every nearby mark.
    if (strokes.length > 96) continue;
    const hits = [];
    for (const [k, a] of strokes.entries()) {
      if (a.size >= min) { hits.push({ pos: a.center, width: a.size, solid: true }); continue; }
      if (a.size > min * .45) continue;
      for (let j = k + 1; j < Math.min(strokes.length, k + 4); j++) {
        const b = strokes[j], width = b.center - a.center;
        if (width > max || b.size > min * .45) break;
        if (width < min) continue;
        const pos = mid(a.center, b.center);
        const rails = j === k + 3 && [1, 2].every(n =>
          Math.abs(strokes[k + n].center - (a.center + width * n / 3)) < width * .075);
        // Diagonal hatching between two rails is masonry, not glazing.
        let hatched = false;
        if (rails) for (let p = Math.ceil(pos - width * .095); p <= pos + width * .095; p++) {
          if (ink[offset + p * stride] >= 50) { hatched = true; break; }
        }
        if (j === k + 1 || rails) hits.push({ pos, width, rails, hatched });
      }
    }
    if (hits.length <= 64) rows.push({ i, hits });
  }
  return rows;
}

// Establish the drawing's own thickness from recurring solid sections before
// trusting hollow pairs. Furniture bounding boxes alone are not wall evidence.
function wallProfiles(image) {
  const size = Math.min(image.width, image.height), step = Math.max(2, Math.round(size / 550));
  const min = Math.max(6, size * .005), max = Math.min(160, size * .042);
  const rows = { x: scan(image, 'x', step, min, max), y: scan(image, 'y', step, min, max) };
  const samples = [...rows.x, ...rows.y].flatMap(r => r.hits.filter(h => h.solid).map(h => h.width));
  if (samples.length * step < size * .45) return null;
  const bins = new Uint32Array(Math.ceil(max) + 1);
  for (const w of samples) bins[w]++;
  const peak = bins.indexOf(Math.max(...bins));
  const cluster = samples.filter(w => Math.abs(w - peak) <= Math.max(1, peak * .1));
  if (cluster.length < samples.length * .45) return null;
  const thickness = median(cluster);
  const collect = rows => {
    const groups = [];
    const tolerance = Math.max(1.5, thickness * .07);
    const hits = rows.flatMap(({ i, hits }) => hits.filter(h =>
      [thickness, thickness / 2].some(size => Math.abs(h.width - size) <= Math.max(1.5, size * .12))
    ).map(h => ({ ...h, i }))).sort((a,b) => a.pos - b.pos);
    for (const h of hits) {
      if (!groups.length || h.pos - groups.at(-1)[0].pos > tolerance) groups.push([]);
      groups.at(-1).push(h);
    }
    const bands = [];
    for (const group of groups) {
      if (group.length * step < thickness * 2.4) continue;
      const points = group.sort((a,b) => a.i - b.i);
      const runs = [];
      for (const [index, h] of points.entries()) {
        const rails = !!h.rails && !points.slice(Math.max(0, index - 4), index + 5)
          .some(other => other.hatched && Math.abs(other.i - h.i) <= step * 4);
        const last = runs.at(-1);
        if (!last || h.i - last.end > step * 3 || last.rails !== rails) {
          runs.push({ start: h.i, end: h.i, rails });
        } else last.end = h.i;
      }
      if (!runs.some(r => r.end - r.start > thickness * 1.6)) continue;
      bands.push({ pos: median(group.map(h => h.pos)), width: median(group.map(h => h.width)),
        points, runs: runs.filter(r => r.end - r.start >= thickness) });
    }
    return bands;
  };
  return { x: collect(rows.x), y: collect(rows.y), thickness, step };
}

function segment(wall) {
  const dx = Math.abs(wall.x2 - wall.x1), dy = Math.abs(wall.y2 - wall.y1);
  const axis = dx < dy ? 'x' : 'y', along = dx < dy ? 'y' : 'x';
  const start = Math.min(wall[along + 1], wall[along + 2]);
  const end = Math.max(wall[along + 1], wall[along + 2]);
  return { wall, axis, along, start, end, length: end - start,
    pos: mid(wall[axis + 1], wall[axis + 2]), drift: Math.min(dx, dy) };
}

function matchLine(line, profiles) {
  const { axis, start, end, length, pos, drift } = line;
  const { thickness, step } = profiles;
  if (length < thickness * 2 || drift > Math.min(thickness * .6, length * .045)) return;
  const choices = [];
  for (const band of profiles[axis]) {
    const delta = Math.abs(pos - band.pos);
    if (delta > thickness * 1.6) continue;
    let count = 0, strong = 0;
    for (const h of band.points) {
      if (h.i < start || h.i > end) continue;
      count++;
      if (h.solid || h.rails) strong++;
    }
    const coverage = count * step / length;
    if (coverage < .42 || (!strong && (coverage < .55 || delta > thickness * .85))) continue;
    const score = coverage + Math.min(.25, strong * step / length) - .35 * delta / thickness;
    choices.push({ band, score });
  }
  choices.sort((a,b) => b.score - a.score);
  if (!choices.length || (choices[1] && choices[0].score - choices[1].score < .13)) return;
  return choices[0].band;
}

// A four-rail symbol must also have transverse jambs before we add a window
// the provider missed. Refine the sampled span against the full resolution.
function frameSpan(image, axis, band, run, step) {
  const vertical = axis === 'x';
  const limit = vertical ? image.height : image.width;
  const low = Math.ceil(band.pos - band.width * .45), high = Math.floor(band.pos + band.width * .45);
  const jamb = near => {
    for (let d = 0; d <= Math.max(step * 3, band.width * 2); d++) {
      for (const i of [near - d, near + d]) {
        if (i < 0 || i >= limit) continue;
        let dark = 0;
        for (let j = low; j <= high; j++) {
          if (image.ink[vertical ? i * image.width + j : j * image.width + i] >= 50) dark++;
        }
        if (dark >= .88 * (high - low + 1)) return i;
      }
    }
  };
  const a = jamb(run.start), b = jamb(run.end);
  if (a == null || b == null || b - a < band.width * 2.5) return null;
  return { center: mid(a, b), width: b - a };
}

function completeWindows(image, lines, plan, profiles) {
  const ids = new Set(['walls','openings','furniture','rooms','dimensions'].flatMap(k => (plan[k] || []).map(v => v.id)));
  const added = [];
  let seq = 0;
  for (const { wall, band, axis, along } of lines) {
    if (!band || wall[axis + 1] !== band.pos || wall[axis + 2] !== band.pos) continue;
    const start = Math.min(wall[along + 1], wall[along + 2]), end = Math.max(wall[along + 1], wall[along + 2]);
    for (const run of band.runs) {
      if (!run.rails || run.start < start || run.end > end || run.end - run.start < profiles.thickness * 3) continue;
      const span = frameSpan(image, axis, band, run, profiles.step);
      if (!span || span.center - span.width / 2 < start || span.center + span.width / 2 > end) continue;
      if (plan.openings.some(o => Math.abs(o[axis] - band.pos) < profiles.thickness &&
          Math.abs(o[along] - span.center) <= (o.width + span.width) / 2)) continue;
      if (plan.openings.length >= 200) break;
      let id;
      do { id = 'frame-' + (++seq); } while (ids.has(id));
      const window = { id, wallId: wall.id, name: '图示窗（待核对）', type: 'window',
        [axis]: band.pos, [along]: span.center, width: span.width };
      plan.openings.push(window);
      added.push(id);
    }
  }
  return added;
}

function alignOpening(o, line, profiles) {
  const { band, pos, axis, along, wall } = line;
  if (wall[axis + 1] !== wall[axis + 2] || Math.abs(o[axis] - pos) > profiles.thickness) return;
  if (wall[axis + 1] !== pos) o[axis] = wall[axis + 1];
  if (!band || o.type !== 'window' || Math.abs(band.pos - wall[axis + 1]) > profiles.thickness * .65) return;
  const start = Math.min(wall[along + 1], wall[along + 2]);
  const end = Math.max(wall[along + 1], wall[along + 2]);
  const frames = band.runs.filter(r => r.rails && r.start >= start && r.end <= end &&
    Math.abs(mid(r.start, r.end) - o[along]) < o.width * .42 &&
    Math.abs(r.end - r.start - o.width) < o.width * .5);
  if (frames.length !== 1) return;
  const frame = frames[0];
  o[along] = mid(frame.start, frame.end);
  o.width = Math.min(frame.end - frame.start + profiles.step * 2, 2 * (o[along] - start), 2 * (end - o[along]));
}

export function refinePlan(image, input) {
  const unchanged = { recognition: input, changes: [], added: [], windows: 0 };
  if (!image || image.width !== input.imageWidth || image.height !== input.imageHeight || !input.walls?.length ||
      Math.min(image.width, image.height) < 320 || Math.max(image.width, image.height) > 2400 ||
      image.ink?.length !== image.width * image.height) return unchanged;
  const profiles = wallProfiles(image);
  if (!profiles) return unchanged;
  const recognition = structuredClone(input), changes = [];
  recognition.openings ||= [];
  const lines = recognition.walls.map(segment);
  for (const l of lines) l.band = matchLine(l, profiles);
  const matched = lines.filter(l => l.band);
  if (!['x','y'].every(axis => matched.some(l => l.axis === axis && l.band.points.some(p => p.solid)))) return unchanged;
  const joins = new Map(), openings = new Map();
  for (const o of recognition.openings) {
    if (!openings.has(o.wallId)) openings.set(o.wallId, []);
    openings.get(o.wallId).push(o);
  }
  for (const l of lines) for (const n of [1, 2]) {
    const key = l.wall['x' + n] + ',' + l.wall['y' + n];
    (l.keys ||= {})[n] = key;
    if (!joins.has(key)) joins.set(key, []);
    joins.get(key).push({ l, n });
  }
  // Treat collinear pieces as one run, including pieces on the opposite
  // side of a T. Never pull just one endpoint of an otherwise straight wall.
  for (const axis of ['x', 'y']) {
    const seen = new Set();
    const proposals = [];
    for (const first of matched) {
      if (first.axis !== axis || seen.has(first)) continue;
      const group = new Set([first]), ends = new Set();
      for (const line of group) {
        seen.add(line);
        for (const n of [1, 2]) {
          for (const item of joins.get(line.keys[n])) {
            ends.add(item);
            if (item.l.axis === axis) group.add(item.l);
          }
        }
      }
      const targets = new Set([...group].filter(l => l.band).map(l => l.band.pos));
      if (targets.size !== 1 || [...ends].some(({ l }) => l.drift > l.length * .045)) continue;
      const [target] = targets;
      const support = [...group].reduce((n, l) => n + (l.band ? l.length : 0), 0);
      proposals.push({ ends, target, support });
    }
    for (const { ends, target } of proposals.sort((a,b) => b.support - a.support)) {
      if ([...ends].some(({ l, n }) => {
        if (l.axis === axis) return false;
        const far = l.wall[axis + (3 - n)], span = l.wall[axis + n] - far;
        if ((target - far) * Math.sign(span) < l.length * .45) return true;
        // Keep a valid opening intact when shortening an adjacent wall.
        return openings.get(l.wall.id)?.some(o => o[axis] - o.width / 2 >= l.start &&
          o[axis] + o.width / 2 <= l.end && (target - o[axis]) * Math.sign(span) < o.width / 2);
      })) continue;
      for (const { l, n } of ends) l.wall[axis + n] = target;
    }
  }
  let windows = 0;
  for (const line of lines) {
    const { wall, axis } = line;
    for (const o of openings.get(wall.id) || []) {
      const { width, x, y } = o;
      alignOpening(o, line, profiles);
      if (o.type === 'window' && (width !== o.width || x !== o.x || y !== o.y)) windows++;
    }
    if (line.pos !== mid(wall[axis + 1], wall[axis + 2])) changes.push(wall.id);
  }
  const added = completeWindows(image, lines, recognition, profiles);
  return { recognition, changes, added, windows };
}
