import { state } from './state.js';
import { pushUndo } from './undo.js';
import { refreshDeviceViews } from './device-state.js';
import { captureDeviceOrganization, restoreDeviceOrganization } from './device-organization.js';

export function transactDeviceOrganization(label, mutate) {
  const before = captureDeviceOrganization(state);
  try {
    mutate(state);
  } catch (error) {
    restoreDeviceOrganization(state, before);
    throw error;
  }
  const after = captureDeviceOrganization(state);
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  pushUndo({ type: 'deviceOrganization', label, value: before });
  refreshDeviceViews({ rebuildLabels: true, save: true });
  return true;
}

export function applyDeviceOrganizationHistory(action) {
  const inverse = { type: 'deviceOrganization', label: action.label, value: captureDeviceOrganization(state) };
  restoreDeviceOrganization(state, action.value);
  if (typeof document !== 'undefined') document.dispatchEvent(new Event('deviceorganizationrestore'));
  refreshDeviceViews({ rebuildLabels: true, save: true });
  return inverse;
}
