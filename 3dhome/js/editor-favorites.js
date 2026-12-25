import { state } from './state.js';
import { entities, furnitureGroup } from './scene.js';
import { furnitureBaseType } from './defaults.js';
import { modelWorkspace } from './editor-categories.js';
import { isFloorSceneReady } from './floors.js';
import { canEditKind, kindEditHint } from './canvas-layers.js';
import { selectEntity, setTool } from './editor.js';
import { onHistoryChange } from './undo.js';

// Small category tiles keep this list independent of the WebGL catalog previews.
function thumbnail(type) {
  let color = '#a9c4d6', path = 'M5 8l7-3 7 3v8l-7 3-7-3zM5 8l7 3 7-3M12 11v8';
  if (type.startsWith('sofa') || /Chair/.test(type)) {
    color = '#96d9c7';
    path = 'M6 11V8q0-2 2-2h8q2 0 2 2v3M7 14v-2a1.5 1.5 0 0 0-3 0v3q0 2 2 2h12q2 0 2-2v-3a1.5 1.5 0 0 0-3 0v2zM7 17v2m10-2v2';
  } else if (type === 'bed') {
    color = '#e5b697';
    path = 'M5 12V8q0-2 2-2h10q2 0 2 2v4M4 18v-5q0-2 2-2h12q2 0 2 2v5M4 16h16M8 9h2m4 0h2';
  } else if (type === 'diningSet' || type === 'desk' || type.startsWith('coffeeTable')) {
    color = '#dec292';
    path = 'M4 8h16v3H4zM7 11l-1 7m11-7 1 7M7 14h10';
  } else if (modelWorkspace(type) === 'appliances') {
    path = 'M7 5h10v14H7zM7 11h10M10 8v1m0 5v2';
  }
  return `<svg class="object-thumb" viewBox="0 0 24 24" aria-hidden="true">
    <rect width="24" height="24" rx="6" fill="${color}"/>
    <path d="${path}" fill="none" stroke="#24333e" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

const available = obj => obj?.parent === furnitureGroup && obj.visible && obj.userData.kind === 'furniture' && !obj.userData.modelHidden;

export function initEditorFavorites() {
  const section = document.createElement('section');
  section.id = 'editor-favorites';
  section.hidden = true;
  section.innerHTML = '<div class="editor-nav-heading">常用对象</div>';
  document.getElementById('editor-workspaces').after(section);
  const roomy = matchMedia('(min-width: 768px) and (min-height: 720px)');
  const recentByFloor = new Map();
  let floor, recent = [], signature = '', frame = 0;

  function refresh() {
    frame = 0;
    if (floor !== state.activeFloorId) {
      floor = state.activeFloorId;
      recent = recentByFloor.get(floor) || [];
    }
    if (!state.editMode || !roomy.matches || !isFloorSceneReady()) {
      section.hidden = true;
      return;
    }
    const selected = available(state.selected) ? state.selected.userData.id : null;
    recent = recent.filter(id => id !== selected && available(entities.get(id)));
    if (selected) recent = [selected, ...recent].slice(0, 3);
    recentByFloor.set(floor, recent);
    const choices = new Set(recent.map(id => entities.get(id)));
    if (choices.size < 3) {
      const objects = furnitureGroup.children.filter(available);
      for (const type of ['sofa', 'bed', 'diningSet']) {
        const obj = objects.find(item => furnitureBaseType(item.userData.type).startsWith(type));
        if (obj) choices.add(obj);
      }
      for (const obj of objects) {
        if (choices.size >= 3) break;
        choices.add(obj);
      }
    }
    const rows = [...choices].slice(0, 3).map(({ userData: { id, name, type } }) => [id, name, furnitureBaseType(type)]);
    const hint = kindEditHint('furniture');
    section.hidden = !rows.length;
    const key = JSON.stringify([rows, selected, hint]);
    if (signature === key) return;
    signature = key;
    const focused = section.contains(document.activeElement) && document.activeElement.dataset.objectId;
    const buttons = rows.map(([id, name, type]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.objectId = id;
      button.disabled = !!hint;
      button.title = hint || name;
      button.setAttribute('aria-label', name);
      button.setAttribute('aria-pressed', String(id === selected));
      button.innerHTML = thumbnail(type) + '<span></span>';
      button.lastElementChild.textContent = name;
      button.addEventListener('click', () => pick(id));
      return button;
    });
    section.replaceChildren(section.firstElementChild, ...buttons);
    if (focused) buttons.find(b => b.dataset.objectId === focused)?.focus({ preventScroll: true });
  }

  function pick(id) {
    if (!state.editMode || floor !== state.activeFloorId || !isFloorSceneReady() || !canEditKind('furniture')) return;
    const object = entities.get(id);
    if (!available(object)) return;
    if (state.currentTool !== 'select') setTool('select');
    document.dispatchEvent(new Event('editor-library-close'));
    selectEntity(object);
  }

  function schedule() {
    if (!state.editMode || !roomy.matches) {
      if (!section.hidden) section.hidden = true;
      return;
    }
    if (!frame) frame = requestAnimationFrame(refresh);
  }
  document.addEventListener('floor-edit-boundary', () => { section.hidden = true; schedule(); });
  document.addEventListener('workspacelayoutchange', schedule);
  roomy.addEventListener('change', schedule);
  onHistoryChange(schedule);
}
