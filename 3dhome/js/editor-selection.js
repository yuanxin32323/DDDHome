import { state } from './state.js';
import { isFloorSceneReady } from './floors.js';
import { furnitureDeviceRecord } from './device-runtime.js';

let lastKey = '', lastValue = null;

/** One runtime selection contract for the inspector, actions and mini camera. */
export function getEditorSelection() {
  if (!state.editMode || !isFloorSceneReady()) return null;
  if (state.selected?.parent && state.selected.userData.kind !== 'device') return { kind: 'entity', id: state.selected.userData.id, value: state.selected,
    device: state.selected.userData.kind === 'furniture' ? furnitureDeviceRecord(state.selected) : null };
  for (const [kind, list, id] of [
    ['device', state.devices, state.selectedDeviceId],
    ['collection', state.deviceCollections, state.selectedCollectionId],
    ['zone', state.zones, state.selectedZoneId],
  ]) {
    const value = list?.find(item => item.id === id);
    if (value) return { kind, id, value };
  }
  return null;
}

export function syncEditorSelection() {
  const selection = getEditorSelection();
  const key = `${state.editMode}:${state.activeFloorId}:${isFloorSceneReady()}:${selection?.kind || ''}:${selection?.id || ''}`;
  if (key === lastKey && selection?.value === lastValue) return;
  lastKey = key; lastValue = selection?.value;
  document.dispatchEvent(new CustomEvent('editor-selection-change', { detail: selection }));
}
