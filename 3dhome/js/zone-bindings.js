// Shared by the editor, layout import and SQLite. zone.entityId remains
// independent: it is the existing occupancy/security binding.
const sensors = Object.freeze(['sensor']);
export const ZONE_BINDING_DOMAINS = Object.freeze({
  temperature: sensors,
  humidity: sensors,
  pm25: sensors,
  co2: sensors,
  floorHeating: Object.freeze(['climate', 'switch', 'input_boolean']),
});

export function isZoneBindingId(key, entityId) {
  if (!Object.hasOwn(ZONE_BINDING_DOMAINS, key) || typeof entityId !== 'string') return false;
  const match = /^([a-z_]+)\.[a-z0-9_]+$/.exec(entityId);
  return !!match && ZONE_BINDING_DOMAINS[key].includes(match[1]);
}

export function validateZoneEnvironment(value) {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) {
    throw new RangeError('区域环境绑定 environment 必须是非空对象');
  }
  for (const [key, entityId] of Object.entries(value)) {
    if (!isZoneBindingId(key, entityId)) throw new RangeError('区域环境绑定 environment 的指标或实体 ID 无效');
  }
}

// Keep snapshots independent and omit the entire field after the last unbind.
export function zoneEnvironmentFields(value) {
  if (!value) return {};
  const entries = Object.entries(value).filter(([key, id]) => isZoneBindingId(key, id));
  return entries.length ? { environment: Object.fromEntries(entries) } : {};
}
