import { state } from './state.js';
import { wrap, entities } from './scene.js';
import { currentDeviceRecords } from './device-runtime.js';
import { canEditKind, canvasLayerVisible, compactCanvas } from './canvas-layers.js';
import { deviceGlyph } from './device-glyphs.js';
import { labelSettings } from './device-presentation.js';
import { beginLabelDrag } from './device-drag.js';
import { forwardSelectionPress } from './selection-frame.js';
import { startCollectionSelection } from './device-collection-create.js';
import { isFloorSceneReady } from './floors.js';
import { deviceOverlayGeometry, DEVICE_PLACEHOLDER_SIZE, isEditorOverlayVisible, isPlanDeviceLayout, markerPositions } from './plan-device-layout.js';
import { MARKER_GAP, labelBox, nearestLabel } from './label-placement.js';

const markers = new Map();
const markerSize = { width: DEVICE_PLACEHOLDER_SIZE, height: DEVICE_PLACEHOLDER_SIZE };
let hooks = {}, host;

function chooseOverlapping(event) {
  const hits=[];
  for (const [id, { button }] of markers) {
    if (button.hidden || button.tabIndex<0) continue;
    const box=button.getBoundingClientRect();
    if (event.clientX>=box.left && event.clientX<=box.right && event.clientY>=box.top && event.clientY<=box.bottom) hits.push(id);
  }
  if (hits.length<2) return false;
  event.preventDefault();
  const floor=state.activeFloorId, box=document.createElement('dialog');
  box.className='home-dialog';
  box.id='device-candidates';
  box.setAttribute('aria-label','选择重叠设备');
  box.innerHTML='<header><h2>选择重叠设备</h2><button aria-label="关闭">×</button></header><div class="home-scroll"></div>';
  box.querySelector('button').onclick=()=>box.close();
  for (const record of currentDeviceRecords().filter(d=>hits.includes(d.id))) {
    const button=document.createElement('button');
    button.textContent=[record.room,record.name,'高度 '+Number(record.y).toFixed(2)+' m'].filter(Boolean).join(' · ');
    button.onclick=()=>{
      box.close();
      if (state.activeFloorId!==floor || !isFloorSceneReady() || !canEditKind(record.kind)) return;
      if (record.kind==='device') hooks.open?.(record.sourceId);
      else hooks.select?.(entities.get(record.sourceId));
    };
    box.querySelector('.home-scroll').append(button);
  }
  box.onclose=()=>box.remove();
  document.body.append(box);
  box.showModal();
  return true;
}
export function initDevicePlaceholders(options) {
  hooks = options;
  host = document.createElement('div'); host.id = 'device-placeholders'; wrap.append(host);
  host.style.setProperty('--device-placeholder-size', `${DEVICE_PLACEHOLDER_SIZE}px`);
}
export function projectDevicePlaceholders(navigating, obstacles, glide) {
  markerPositions.clear();
  if (!host) return;
  const visible = state.editMode && isFloorSceneReady() && canvasLayerVisible('models');
  if (host.hidden === visible) host.hidden = !visible;
  if (!visible) {
    if (markers.size) { host.replaceChildren(); markers.clear(); }
    return;
  }
  const plan = isPlanDeviceLayout();
  const records = currentDeviceRecords().filter(isEditorOverlayVisible).filter(record => {
    if (record.kind !== 'device') return record.modelHidden;
    if (record.modelId) return false;
    if (plan || compactCanvas() || record.type !== 'light') return true;
    // Only an explicitly hidden label needs a fallback. Collapsing a
    // collection must not put its bulbs back on the floor.
    const label = labelSettings(record.label);
    return !canvasLayerVisible('labels') || !label.visible || !(label.showName || label.showState);
  });
  const keep = new Set(records.map(record => record.id));
  for (const [id, { button }] of markers) if (!keep.has(id)) { button.remove(); markers.delete(id); }
  const viewport = wrap.getBoundingClientRect();
  // Markers take priority. Reading the positions of a later label pass here
  // would make a label and its own marker move each other on alternate frames.
  const avoid = state.currentTool === 'select';
  const hold = navigating || document.body.classList.contains('device-dragging');
  const blocked = avoid && !hold ? obstacles.slice() : null;
  const limit = viewport.width <= 1100 ? 104 : 60;
  for (const record of records) {
    const editable = canEditKind(record.kind) && state.currentTool === 'select';
    let marker = markers.get(record.id);
    if (!marker) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'device-placeholder';
      button.dataset.id = record.id;
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span class="marker-caption" aria-hidden="true"></span>';
      button.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !canEditKind(record.kind) || state.currentTool !== 'select') return;
        if (event.pointerType === 'touch' && !event.isPrimary) return;
        event.stopPropagation();
        const current = currentDeviceRecords().find(item => item.id === record.id);
        if (!current) return;
        const selected = current.kind === 'device'
          ? state.selectedDeviceId === current.sourceId : state.selected === entities.get(current.sourceId);
        if (!selected || event.shiftKey) {
          return forwardSelectionPress(event, release => {
            if (!canEditKind(current.kind) || chooseOverlapping(release)) return;
            if (current.kind === 'device' && release.shiftKey) return startCollectionSelection(current.sourceId);
            button.click();
          });
        }
        // The overlap chooser has already resolved which item to move.
        // Reopening it on the next press would make stacked items immovable.
        if (current.kind === 'device') {
          state.selectionSource = 'model';
          beginLabelDrag(event, { kind: 'device', id: current.sourceId });
        } else {
          event.preventDefault(); hooks.dragFurniture?.(event, entities.get(current.sourceId));
          button.setPointerCapture?.(event.pointerId);
        }
      });
      button.addEventListener('click', event => {
        event.stopPropagation();
        if (document.querySelector('#device-candidates[open]')) return;
        if (!canEditKind(record.kind) || state.currentTool !== 'select' || (event.detail && button.dataset.suppressClick === 'true')) return;
        if (record.kind === 'device') hooks.open?.(record.sourceId);
        else hooks.select?.(entities.get(record.sourceId));
      });
      marker = { button, caption: button.lastElementChild };
      host.append(button); markers.set(record.id, marker);
    }
    const { button } = marker;
    const dot = !plan && record.kind === 'device' && record.type === 'light';
    button.classList.toggle('light-dot', dot);
    const geometry = deviceOverlayGeometry(record, viewport);
    if (button.hidden !== !geometry) button.hidden = !geometry;
    if (geometry) {
      const origin = geometry.center;
      let pt = origin;
      if (dot) {
        // A small fallback is the actual landing point, not an offset badge.
        // Resolve exact overlaps with the device chooser on press.
        blocked?.push(labelBox(origin, markerSize));
      } else if (hold && marker.offset) {
        pt = { x: origin.x + marker.offset.x, y: origin.y + marker.offset.y };
      } else if (blocked) {
        pt = nearestLabel(origin, markerSize, viewport, blocked, limit, MARKER_GAP)
          || nearestLabel(origin, markerSize, viewport, blocked, 136, MARKER_GAP) || origin;
        blocked.push(labelBox(pt, markerSize));
      }
      const visual = dot ? origin : glide.at(button, origin, pt);
      markerPositions.set(record.id, { ...pt, visual });
      if (visual.x !== marker.center?.x) button.style.left = visual.x + 'px';
      if (visual.y !== marker.center?.y) button.style.top = visual.y + 'px';
      marker.center = visual;
      if (!hold) marker.offset = { x: pt.x - origin.x, y: pt.y - origin.y };
      const dx = origin.x - visual.x, dy = origin.y - visual.y;
      button.style.setProperty('--leader-length', Math.hypot(dx, dy) + 'px');
      button.style.setProperty('--leader-angle', Math.atan2(dy, dx) + 'rad');
    } else marker.center = null;
    button.style.pointerEvents = editable ? 'auto' : 'none';
    if (button.tabIndex !== (editable ? 0 : -1)) button.tabIndex = editable ? 0 : -1;
    const icon = deviceGlyph(record);
    const path = button.firstChild.firstChild;
    if (path.getAttribute('d') !== icon) path.setAttribute('d', icon);
    const info = record.kind === 'device' ? hooks.deviceInfo?.(record) ?? record : hooks.furnitureInfo?.(record.object);
    // Folded members still identify themselves on hover/focus. Ordinary
    // captions live in the label layer, not beside the floor marker.
    const memberName = record.collectionId && !state.expandedCollectionId && canvasLayerVisible('labels')
      && record.label?.visible !== false && record.label?.showName !== false
      ? info?.name || record.name : '';
    if (marker.caption.textContent !== memberName) marker.caption.textContent = memberName;
    const title = `${info?.name || record.name} · 无模型 · 安装高度 ${Number(record.y).toFixed(2)}m`;
    if (button.title !== title) {
      button.title = title;
      button.setAttribute('aria-label', title);
    }
    button.classList.toggle('lit', !!info?.on && info.value !== '离线');
    button.classList.toggle('offline', info?.value === '离线');
    button.classList.toggle('selected', state.selectedDeviceId === record.sourceId || state.selected?.userData.id === record.sourceId);
    if (button.dataset.deviceType !== record.type) button.dataset.deviceType = record.type;
  }
}
