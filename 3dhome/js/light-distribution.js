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
    for (let i = 1; i < group.length; i++) {
      const extra = group[i];
      const offset = Math.ceil(i / 2) * (i % 2 ? 1 : -1) * u.stripLength / count;
      extra.position.set(light.position.x + Math.cos(u.stripYaw) * offset, light.position.y,
        light.position.z - Math.sin(u.stripYaw) * offset);
      extra.color.copy(light.color);
      extra.userData.floorId = u.floorId;
      extra.userData.sourceId = u.sourceId;
      extra.userData.rawIntensity = u.rawIntensity;
    }
    for (const point of group) point.userData.sampleCount = count;
    points.push(...group);
  }
  return points;
}
