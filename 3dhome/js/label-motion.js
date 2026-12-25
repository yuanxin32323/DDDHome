/** Keep occupied slots stable before assigning displaced or newly added labels. */
export function assignLabelTargets(ids, slots, previous) {
  const available = slots.slice();
  const targets = new Map();
  for (const id of ids) {
    const point = previous.get(id);
    if (!point) continue;
    const index = available.findIndex((slot) => slot.x === point.targetX && slot.y === point.targetY);
    if (index >= 0) targets.set(id, available.splice(index, 1)[0]);
  }
  for (const id of ids) {
    if (targets.has(id) || !available.length) continue;
    const point = previous.get(id);
    let best = 0;
    if (point) {
      for (let i = 1; i < available.length; i += 1) {
        if (Math.hypot(available[i].x - point.x, available[i].y - point.y)
          < Math.hypot(available[best].x - point.x, available[best].y - point.y)) best = i;
      }
    }
    targets.set(id, available.splice(best, 1)[0]);
  }
  return targets;
}

/** Analytic critically damped spring; retargeting preserves position and velocity. */
export function stepLabelMotion(previous, target, seconds, reducedMotion = false) {
  if (!previous || reducedMotion) {
    return { x: target.x, y: target.y, vx: 0, vy: 0, targetX: target.x, targetY: target.y, moving: false };
  }
  // After an idle scene the first elapsed interval is not animation time.
  // A rotation or a viewport reflow must start at the last painted position.
  const dt = Math.max(0, Math.min(previous.moving ? .032 : 1 / 60, seconds));
  const omega = 22;
  const decay = Math.exp(-omega * dt);
  const next = { ...previous, targetX: target.x, targetY: target.y };
  for (const [axis, velocity] of [["x", "vx"], ["y", "vy"]]) {
    const offset = previous[axis] - target[axis];
    const impulse = (previous[velocity] || 0) + omega * offset;
    next[axis] = target[axis] + (offset + impulse * dt) * decay;
    next[velocity] = ((previous[velocity] || 0) - omega * impulse * dt) * decay;
  }
  // A screen orientation change can retarget a slot by almost a whole screen.
  // Bound that travel in CSS pixels per second, not pixels per rendered frame.
  const travel = Math.hypot(next.x - previous.x, next.y - previous.y);
  const limit = 1440 * dt;
  if (travel > limit) {
    const ratio = limit / travel;
    next.x = previous.x + (next.x - previous.x) * ratio;
    next.y = previous.y + (next.y - previous.y) * ratio;
    next.vx *= ratio;
    next.vy *= ratio;
  }
  next.moving = Math.hypot(next.x - target.x, next.y - target.y) > 0.15
    || Math.hypot(next.vx, next.vy) > 1;
  if (!next.moving) Object.assign(next, { x: target.x, y: target.y, vx: 0, vy: 0 });
  return next;
}

// Animate only the screen-space displacement. The world point still follows
// the camera immediately. The packing pass always reserves the destination,
// never an intermediate frame (which would push neighbouring labels around).
export function createLabelGlide() {
  const offsets = new WeakMap();
  let frame = 0;
  return (context, seconds, immediate, navigating) => {
    frame++;
    return {
      moving: false,
      at(element, anchor, destination) {
        if (!anchor || !destination) return destination;
        const last = offsets.get(element);
        const previous = last?.frame === frame - 1 && last.context === context ? last.point : null;
        const target = { x: destination.x - anchor.x, y: destination.y - anchor.y };
        const point = navigating && previous && !immediate ? previous :
          stepLabelMotion(previous, target, seconds, immediate);
        offsets.set(element, { frame, context, point });
        this.moving ||= point.moving;
        return { x: anchor.x + point.x, y: anchor.y + point.y };
      },
    };
  };
}
