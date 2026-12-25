// Render-only calibration. Device brightness and HA state remain untouched.
export const DEVICE_LIGHT_INTENSITY = 6;
export const DEVICE_LIGHT_DISTANCE = 4.5;
export const LIGHT_FADE_SECONDS = 0.3;
const OVERLAP_RADIUS = 3;

export function balancedLightTargets(lights) {
  const targets = new Map();
  const cells = new Map();
  const cellKey = (floor, x, z) => JSON.stringify([floor, x, z]);
  const active = lights.filter(light => light.intensity > 0);
  for (const light of active) {
    const x = Math.floor(light.x / OVERLAP_RADIUS);
    const z = Math.floor(light.z / OVERLAP_RADIUS);
    const key = cellKey(light.floorId ?? '', x, z);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(light);
  }
  for (const light of lights) {
    if (!(light.intensity > 0)) { targets.set(light.id, 0); continue; }
    const cx = Math.floor(light.x / OVERLAP_RADIUS);
    const cz = Math.floor(light.z / OVERLAP_RADIUS);
    let load = 0;
    for (let x = cx - 1; x <= cx + 1; x++) for (let z = cz - 1; z <= cz + 1; z++) {
      for (const other of cells.get(cellKey(light.floorId ?? '', x, z)) || []) {
        const distance = Math.hypot(light.x - other.x, light.y - other.y, light.z - other.z);
        const t = Math.max(0, 1 - distance / OVERLAP_RADIUS);
        const weight = t * t * (3 - 2 * t);
        load += other.intensity / DEVICE_LIGHT_INTENSITY * weight;
      }
    }
    // Co-located lamps grow as sqrt(total output), rather than clipping linearly.
    // Low-output and isolated lamps are not compressed; no lamp is culled.
    targets.set(light.id, light.intensity / Math.sqrt(Math.max(1, load)));
  }
  return targets;
}

export function fadeLightIntensity(from, target, elapsed) {
  const t = Math.min(1, Math.max(0, elapsed / LIGHT_FADE_SECONDS));
  return t === 1 ? target : from + (target - from) * t * t * (3 - 2 * t);
}
