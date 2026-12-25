import { state } from './state.js';
import { createCardHost } from './device-card-host.js';

let initialized = false;
let scheduled = false;
let dock;
let stage;
const opened = new Map();
let sequence = 0;
let editorLayout = null;
let syncCard;

export function registerEditorLayout(handler) { editorLayout = handler; queueLayout(); }

function toggleClass(element, name, enabled) {
  if (element && element.classList.contains(name) !== enabled) element.classList.toggle(name, enabled);
}

function queueLayout() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; syncWorkspaceLayout(); });
}

function installCatalogFold(panel) {
  if (panel.querySelector('.panel-sheet-toggle')) return;
  const header = panel.querySelector('.panel-header');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'panel-sheet-toggle';
  toggle.innerHTML = '<span aria-hidden="true"></span>';
  toggle.setAttribute('aria-controls', 'device-catalog-list');
  const sync = () => {
    const collapsed = panel.classList.contains('sheet-collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? '展开面板' : '收起面板');
    toggle.title = collapsed ? '展开面板' : '收起面板';
  };
  toggle.addEventListener('click', () => {
    panel.classList.toggle('sheet-collapsed');
    sync();
  });
  header.insertBefore(toggle, header.querySelector('.icon-btn'));
  new MutationObserver(() => {
    if (panel.classList.contains('hidden')) toggleClass(panel, 'sheet-collapsed', false);
    sync();
  }).observe(panel, { attributes: true, attributeFilter: ['class'] });
  sync();
}

export function syncWorkspaceLayout() {
  if (!initialized) return;
  for (const panel of document.querySelectorAll('body > .panel')) dock.appendChild(panel);
  const edit = state.editMode;
  const floorRail = document.getElementById('floor-rail');
  const railParent = edit ? document.getElementById('editor-floor-popup') : document.querySelector('.ui-stage-head');
  if (railParent && floorRail.parentElement !== railParent) {
    if (edit) railParent.prepend(floorRail);
    else railParent.insertBefore(floorRail, document.getElementById('ui-stage-actions'));
  }

  if (edit) syncCard(null);
  if (editorLayout?.({ edit, dock, stage })) {
    document.dispatchEvent(new Event('workspacelayoutchange'));
    return;
  }

  const editPanel = document.getElementById('edit-panel');
  const toolHasSettings = ['wall', 'rect', 'door', 'window', 'zone'].includes(state.currentTool);
  toggleClass(editPanel, 'workspace-empty', !edit || (!state.selected && !toolHasSettings));
  const panels = [...dock.querySelectorAll(':scope > .panel')];
  const visible = panels.filter(panel => !panel.matches('.hidden, .workspace-empty') && (edit || !panel.classList.contains('edit-only')));
  const active = visible.sort((a, b) => (opened.get(b.id) || 0) - (opened.get(a.id) || 0))[0];
  for (const panel of panels) toggleClass(panel, 'workspace-inactive', !!active && panel !== active);
  const card = syncCard(active);
  toggleClass(stage, 'workspace-has-dock', !!active && !card);
  toggleClass(stage, 'workspace-dock-collapsed', !!active?.classList.contains('sheet-collapsed'));
  toggleClass(stage, 'workspace-dock-expanded', !!active?.classList.contains('sheet-expanded'));
  dock.hidden = !active;
  document.dispatchEvent(new Event('workspacelayoutchange'));
}

export function initWorkspaceUi() {
  if (initialized) return;
  stage = document.querySelector('.stage');
  if (!stage) return;
  initialized = true;
  document.body.classList.add('workspace-ready');
  // Many or long floor names overflow horizontally in preview. Keep the
  // current floor reachable after switching floors or rotating a tablet.
  const floors = document.getElementById('floor-switcher');
  const revealFloor = () => {
    if (state.editMode || floors.scrollWidth <= floors.clientWidth) return;
    floors.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  new ResizeObserver(revealFloor).observe(floors);
  document.addEventListener('floor-metadata-change', () => requestAnimationFrame(revealFloor));
  floors.addEventListener('wheel', event => {
    if (state.editMode || event.ctrlKey || event.deltaX || floors.scrollWidth <= floors.clientWidth) return;
    event.preventDefault();
    floors.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
  }, { passive: false });
  dock = document.createElement('aside');
  dock.id = 'panel-dock';
  dock.setAttribute('aria-label', '操作面板');
  for (const panel of document.querySelectorAll('body > .panel')) dock.appendChild(panel);
  stage.appendChild(dock);
  syncCard = createCardHost(dock);

  installCatalogFold(document.getElementById('device-catalog-panel'));

  new MutationObserver((records) => {
    for (const record of records) {
      const panel = record.target;
      if (panel.parentElement !== dock || !panel.classList.contains('panel')) continue;
      const wasHidden = (record.oldValue || '').split(/\s+/).includes('hidden');
      if (wasHidden && !panel.classList.contains('hidden')) opened.set(panel.id, ++sequence);
    }
    queueLayout();
  }).observe(dock, { attributes: true, attributeOldValue: true, attributeFilter: ['class'], subtree: true, childList: true });
  new MutationObserver(queueLayout).observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true });
  window.addEventListener('resize', queueLayout, { passive: true });
  window.visualViewport?.addEventListener('resize', queueLayout, { passive: true });
  syncWorkspaceLayout();
}
