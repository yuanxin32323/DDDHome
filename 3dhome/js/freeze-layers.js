import { FREEZE_GROUPS, floorHeightEditHint, isKindFrozen, kindEditHint, setKindFrozen } from './canvas-layers.js';
import { isFloorSceneReady } from './floors.js';

export function syncFurnitureButton(button) {
  const hint = kindEditHint('furniture');
  button.disabled = !!hint;
  button.title = hint || '点击添加到画布中心，也可拖入画布';
}

export function unfreezeAll() {
  if (!isFloorSceneReady()) return;
  for (const kind of Object.keys(FREEZE_GROUPS)) setKindFrozen(kind, false);
  setKindFrozen('labels', false);
}

export function syncFreezeControls(panel) {
  let total = 0;
  for (const field of panel.querySelectorAll('[data-freeze]')) {
    field.checked = isKindFrozen(field.dataset.freeze);
    if (field.checked) total++;
  }

  // Keep the workspace tabs available for browsing, even when drawing is frozen.
  for (const tool of document.querySelectorAll('#editor-layout-tools [data-tool], #plan-quick-tools [data-quick]')) {
    tool.disabled = !!kindEditHint(tool.dataset.tool || tool.dataset.quick);
  }
  for (const item of document.querySelectorAll('#catalog-panel .catalog-item')) {
    syncFurnitureButton(item);
  }
  const height = document.getElementById('btn-floor-height');
  if (height) {
    const hint = floorHeightEditHint();
    height.disabled = !!hint;
    height.title = hint || '统一修改当前楼层层高';
  }
  return total;
}
