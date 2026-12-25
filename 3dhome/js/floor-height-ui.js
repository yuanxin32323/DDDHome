import { state } from './state.js';
import { captureCurrentFloorData, applyFloorSnapshot, getActiveFloorMeta, scheduleAutoSave, commitActiveFloorToStore, isFloorSceneReady } from './floors.js';
import { defaultWallHeight, prepareFloorHeightChange } from './floor-height.js';
import { createFloorTransaction } from './edit-history.js';
import { pushUndo } from './undo.js';
import { toast } from './utils.js';
import { floorHeightEditHint, isKindFrozen } from './canvas-layers.js';

export const floorHeightHelp = '统一修改本层墙高。超出墙顶的窗户会下移，窗高超过层高时才会缩短。';

/** Apply atomically through the same snapshot history used by wall drawing. */
export function applyCurrentFloorHeight(height) {
  if (!state.editMode || state.showAllFloors) return { error: '请在编辑模式下选择一个楼层' };
  if (!isFloorSceneReady()) return { error: '楼层切换中，请稍后修改层高' };
  const hint = floorHeightEditHint();
  if (hint) return { error: hint };
  const before = captureCurrentFloorData();
  const result = prepareFloorHeightChange(before, height);
  if (!result.floor) return result;
  if (isKindFrozen('opening') && result.adjustedWindows) {
    return { error: '层高变化会调整窗户，请先在图层中解冻门窗' };
  }
  if (isKindFrozen('device') && result.floor.devices.some((dev, i) => dev.y !== before.devices[i].y)) {
    return { error: '层高变化会调整吸顶设备，请先在图层中解冻设备与合集' };
  }
  const action = createFloorTransaction(before, result.floor, '楼层层高');
  applyFloorSnapshot(result.floor, { clearHistory: false, preserveLights: true });
  pushUndo({ ...action, scope: 'floorHeight' });
  commitActiveFloorToStore();
  scheduleAutoSave();
  if (result.adjustedWindows) toast(`已调整 ${result.adjustedWindows} 扇窗户以适配层高，可撤销`, 'success');
  return { changed: true };
}

export function initFloorHeightUI({ setTool = () => {} } = {}) {
  const tools = document.querySelector('[data-group="draw"] .tool-group-items');
  if (!tools || document.getElementById('btn-floor-height')) return;
  const button = document.createElement('button');
  button.id = 'btn-floor-height';
  button.type = 'button';
  button.className = 'tool-btn';
  button.title = '统一修改当前楼层层高';
  button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 3h16M4 21h16M12 6v12m-4-8 4-4 4 4m-8 4 4 4 4-4"/></svg><span>楼层层高</span>';
  tools.appendChild(button);
  const dialog = document.createElement('dialog');
  dialog.id = 'floor-height-dialog';
  dialog.setAttribute('aria-labelledby', 'floor-height-title');
  dialog.innerHTML = `<form method="dialog"><h3 id="floor-height-title">楼层层高</h3>
    <p id="floor-height-name"></p>
    <div class="floor-height-field"><label for="floor-height-input">层高（米）</label>
    <input id="floor-height-input" type="number" min="1" max="10" step="0.1" required aria-describedby="floor-height-help floor-height-error"></div>
    <p id="floor-height-help">${floorHeightHelp}</p>
    <p id="floor-height-error" role="alert"></p>
    <div class="modal-actions"><button id="floor-height-cancel" class="btn" type="button">取消</button><button id="floor-height-apply" class="btn primary" type="submit">应用到当前层</button></div>
    </form>`;
  document.body.appendChild(dialog);
  const input = dialog.querySelector('#floor-height-input');
  const error = dialog.querySelector('#floor-height-error');
  function fitVisibleViewport() {
    if (!dialog.open) return;
    const viewport = window.visualViewport;
    const height = viewport?.height || innerHeight;
    const top = viewport?.offsetTop || 0;
    dialog.classList.toggle('floor-height-compact', height <= 320);
    dialog.style.setProperty('--floor-height-viewport-limit', `${Math.max(160, height - 24)}px`);
    if (!top && Math.abs(height - innerHeight) < 1) {
      // Return to native inset/margin centering when the keyboard is dismissed.
      for (const property of ['top', 'bottom', 'margin']) dialog.style.removeProperty(property);
      return;
    }
    dialog.style.margin = '0 auto';
    dialog.style.bottom = 'auto';
    dialog.style.top = `${top + Math.max(12, (height - dialog.getBoundingClientRect().height) / 2)}px`;
    if (height <= 320) dialog.scrollTop = 0;
  }
  window.addEventListener('resize', fitVisibleViewport);
  window.visualViewport?.addEventListener('resize', fitVisibleViewport);
  window.visualViewport?.addEventListener('scroll', fitVisibleViewport);
  dialog.addEventListener('close', () => {
    dialog.classList.remove('floor-height-compact');
    for (const property of ['top', 'bottom', 'margin', '--floor-height-viewport-limit']) dialog.style.removeProperty(property);
  });
  let openedFloor = null;
  button.addEventListener('click', () => {
    if (!state.editMode || state.showAllFloors) return;
    setTool('select');
    openedFloor = state.activeFloorId;
    dialog.querySelector('#floor-height-name').textContent = `当前楼层：${getActiveFloorMeta()?.name || ''}`;
    input.value = String(defaultWallHeight(state));
    input.removeAttribute('aria-invalid');
    error.textContent = '';
    dialog.showModal();
    input.focus();
    input.select();
    fitVisibleViewport();
  });
  dialog.querySelector('#floor-height-cancel').addEventListener('click', () => dialog.close());
  dialog.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    if (openedFloor !== state.activeFloorId) { dialog.close(); return; }
    const result = applyCurrentFloorHeight(input.value.trim() ? Number(input.value) : NaN);
    if (result.error) { error.textContent = result.error; input.setAttribute('aria-invalid', 'true'); fitVisibleViewport(); return; }
    dialog.close();
    if (result.changed) toast('已统一修改当前楼层层高', 'success');
  });
}
