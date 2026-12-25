import { climateActivity } from './device-presentation.js';

// Explicit area bindings describe the output, not the controller's name or model.
// Pass no entity when HA is offline, so cached readings cannot imply heating.
export function zoneHeatingState(entityId, entity) {
  const mode = entity?.state;
  if (!mode || mode === 'unknown' || mode === 'unavailable' || typeof entityId !== 'string') return 'unavailable';
  if (entityId.startsWith('switch.') || entityId.startsWith('input_boolean.')) {
    return mode === 'on' ? 'heating' : mode === 'off' ? 'off' : 'unavailable';
  }
  if (!entityId.startsWith('climate.')) return 'unavailable';
  if (mode === 'off') return 'off';
  const action = entity.attributes?.hvac_action;
  if (action === 'unknown' || action === 'unavailable') return 'unavailable';
  return climateActivity(mode, action) === 'heat' ? 'heating' : 'idle';
}
