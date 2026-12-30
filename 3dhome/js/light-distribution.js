// Extra samples are bounded independently of the number of ordinary lamps.
// Allocate one symmetric pair per pass so a single long strip cannot starve others.
export const EXTRA_LIGHT_BUDGET = 24;
const samples = new WeakMap();

export function sampleCounts(lengths, budget = EXTRA_LIGHT_BUDGET) {
  const counts = lengths.map(() => 1);
  for (let level = 2; level <= 6 && budget >= 2; level += 2) {
    for (let i = 0; i < lengths.length && budget >= 2; i++) {
      if (lengths[i] >= level) {
        counts[i] += 2;
        budget -= 2;
      }
    }
  }
  return counts;
}

export function disposeDeviceLight(light) {
  for (const point of samples.get(light) || [light]) {
    point.removeFromParent();
    point.dispose();
  }
  samples.delete(light);
}

// Walk a closed rectangle so loop-strip samples sit on the four emissive rails.
// t=0 starts at a corner and advances along the local +X, +Z, -X, -Z edges.
function loopPoint(t, w, d) {
  const hw = Math.max(.01, w / 2 - .03), hd = Math.max(.01, d / 2 - .03);
  const width = 2 * hw, depth = 2 * hd;
  let s = (((t % 1) + 1) % 1) * 2 * (width + depth);
  if (s < width) return [-hw + s, -hd];
  s -= width;
  if (s < depth) return [hw, -hd + s];
  s -= depth;
  if (s < width) return [hw - s, hd];
  s -= width;
  return [-hw, hd - s];
}

// All points stay direct siblings for the polar wall-occlusion shader. Only
// the centre point lives in deviceLights, so floor handoffs retain identity.
export function distributeDeviceLights(lights) {
  const strips = [], points = [];
  for (const light of lights) {
    if (light.userData.stripLength || samples.has(light)) strips.push(light);
    else points.push(light);
  }
  const counts = sampleCounts(strips.map(({ userData: u, visible }) =>
    u.rawIntensity > 0 || visible ? u.stripLength : 0));
  for (const [index, light] of strips.entries()) {
    const group = samples.get(light) || [light];
    const count = counts[index];
    if (group.length !== count) {
      const intensity = group.reduce((sum, p) => sum + p.intensity, 0) / count;
      while (group.length > count) disposeDeviceLight(group.pop());
      while (group.length < count) {
        const extra = light.clone(false);
        light.parent.add(extra);
        group.push(extra);
      }
      for (const point of group) {
        point.intensity = intensity;
        point.visible = intensity > 0;
        delete point.userData.targetIntensity;
      }
      if (count > 1) samples.set(light, group);
      else samples.delete(light);
    }
    const u = light.userData;
    const cx = light.position.x, cy = light.position.y, cz = light.position.z;
    const c = Math.cos(u.stripYaw || 0), s = Math.sin(u.stripYaw || 0);
    for (let i = 0; i < group.length; i++) {
      const point = group[i];
      if (u.loopSize) {
        const [lx, lz] = loopPoint(i / count, u.loopSize.w, u.loopSize.d);
        point.position.set(cx + c * lx + s * lz, cy, cz - s * lx + c * lz);
      } else if (i > 0) {
        const offset = Math.ceil(i / 2) * (i % 2 ? 1 : -1) * u.stripLength / count;
        point.position.set(cx + c * offset, cy, cz - s * offset);
      } else continue;
      point.color.copy(light.color);
      point.userData.floorId = u.floorId;
      point.userData.sourceId = u.sourceId;
      point.userData.rawIntensity = u.rawIntensity;
    }
    for (const point of group) point.userData.sampleCount = count;
    points.push(...group);
  }
  return points;
}
