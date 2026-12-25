import { state } from './state.js';
import { setTool, setSnapEnabled } from './editor.js';
import { setFurnitureCatalogWorkspace } from './furniture-catalog.js';
import { setDeviceCatalogCategory } from './device-catalog.js';
import { openDeviceList } from './device-list.js';
import { openExclusivePanel } from './utils.js';
import { initPlanUnderlay } from './plan-underlay.js';

let workspace = 'layout';
const workspacePanels = { layout: 'editor-layout-tools', furnish: 'catalog-panel', appliances: 'catalog-panel', lighting: 'device-catalog-panel', sensors: 'device-catalog-panel', collections: 'device-list-panel' };
export const getEditorWorkspace = () => workspace;

export function setEditorWorkspace(next, { openCatalog = false } = {}) {
  if (!workspacePanels[next]) return;
  workspace = next;
  document.body.dataset.editorWorkspace = next;
  document.querySelectorAll('[data-workspace]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.workspace === next)));
  if (['furnish', 'appliances'].includes(next)) setFurnitureCatalogWorkspace(next);
  if (['lighting', 'sensors'].includes(next)) setDeviceCatalogCategory(next);
  document.dispatchEvent(new CustomEvent('editor-workspace-change', { detail: { workspace: next } }));
  if (!openCatalog || !state.editMode) return;
  setTool('select');
  if (next === 'collections') openDeviceList({ scope: 'collections' });
  else openExclusivePanel(workspacePanels[next]);
}

function initQuickTools(layout) {
  const bar = document.createElement('div');
  bar.id = 'plan-quick-tools';
  bar.className = 'plan-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', '户型快捷工具');
  const underlay = document.createElement('button');
  underlay.type = 'button';
  underlay.id = 'plan-underlay-toggle';
  underlay.title = '导入户型底图，按实际长度标定比例';
  underlay.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m3 17 5-4 4 3 4-5 5 5"/></svg>底图';
  bar.append(underlay);
  initPlanUnderlay(underlay);
  for (const [tool, name] of [['wall','画墙'], ['rect','矩形'], ['door','门'], ['window','窗'], ['zone','区域'], ['fit','适应']]) {
    const source = tool === 'fit' ? document.getElementById('btn-fit-view') : layout.querySelector('[data-tool="' + tool + '"]');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.quick = tool;
    btn.title = source.title;
    btn.append(source.querySelector('svg').cloneNode(true), name);
    btn.addEventListener('click', () => source.click());
    bar.append(btn);
  }
  const snap = document.querySelector('#drawing-actions [data-draw-action=snap]').cloneNode(true);
  delete snap.dataset.drawAction;
  snap.id = 'plan-snap-toggle';
  snap.title = '绘制、延伸墙体和拖动家具时自动吸附 (N)';
  snap.setAttribute('aria-pressed', String(state.snapEnabled));
  snap.addEventListener('click', () => setSnapEnabled(!state.snapEnabled));
  bar.lastElementChild.before(snap);
  document.getElementById('plan-tool-stack').prepend(bar);
}

export function initEditorMenu() {
  const toolbar = document.getElementById('edit-toolbar');
  const draw = toolbar?.querySelector('[data-group="draw"]');
  if (!toolbar || !draw || document.getElementById('editor-workspaces')) return;
  const furniture = toolbar.querySelector('[data-tool="furniture"]');
  const device = toolbar.querySelector('[data-tool="device"]');
  const placement = toolbar.querySelector('[data-group="placement"]');
  // Keep original tool nodes and handlers; navigation now opens their catalogs.
  furniture.hidden = true; device.hidden = true;
  placement.hidden = true;
  placement.append(furniture, device);

  const layout = document.createElement('section');
  layout.id = 'editor-layout-tools'; layout.className = 'panel hidden';
  layout.innerHTML = '<div class="panel-header"><h3>户型工具</h3><button type="button" class="icon-btn" aria-label="关闭户型工具">×</button></div><div class="panel-body thin-scroll"></div>';
  layout.lastElementChild.append(draw);
  document.body.append(layout);
  initQuickTools(layout);
  layout.querySelector('.icon-btn').addEventListener('click', () => document.dispatchEvent(new Event('editor-library-close')));
  draw.addEventListener('click', event => {
    if (event.target.closest('[data-tool]')) document.dispatchEvent(new Event('editor-library-close'));
  });

  const tabs = document.createElement('nav'); tabs.id = 'editor-workspaces'; tabs.setAttribute('aria-label', '编辑工作区');
  const heading = document.createElement('div');
  heading.className = 'editor-nav-heading';
  heading.innerHTML = '设计工具<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0m6 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0"/></svg>';
  for (const [id, name, path] of [
    ['layout', '户型', 'M3 4h10M3 4v16h17v-7M20.5 6.5l-9 9-4.5 1 1-4.5 9-9a1.4 1.4 0 0 1 2 0l1.5 1.5a1.4 1.4 0 0 1 0 2ZM15 5l3.5 3.5'],
    ['furnish', '家具', 'M4.5 10V7a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v3M12 4v10M6 14v-2a2 2 0 1 0-4 0v4a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3v-4a2 2 0 1 0-4 0v2zM5 19v2m14-2v2'],
    ['appliances', '电器', 'M8.5 2.5V8m7-5.5V8M4 8h16M6 8v4a6 6 0 1 0 12 0V8M12 18v4'],
    ['lighting', '灯光', 'M9 17c0-3.5-4-4-4-8a7 7 0 0 1 14 0c0 4-4 4.5-4 8ZM10 21h4'],
    ['sensors', '传感器', 'M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0M7.8 7.8a6 6 0 0 0 0 8.4m8.4 0a6 6 0 0 0 0-8.4M5 5a10 10 0 0 0 0 14m14 0a10 10 0 0 0 0-14'],
    ['collections', '设备合集', 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5'],
  ]) {
    const tab = document.createElement('button');
    tab.type = 'button'; tab.dataset.workspace = id; tab.setAttribute('aria-controls', workspacePanels[id]);
    tab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="${path}"/></svg><span>${name}</span>`;
    tabs.append(tab);
  }
  toolbar.prepend(heading, tabs);
  tabs.addEventListener('click', event => {
    const button = event.target.closest('[data-workspace]');
    if (!button) return;
    const next = button.dataset.workspace;
    const panel = document.getElementById(workspacePanels[next]);
    const open = workspace === next && !panel.classList.contains('hidden') &&
      (next !== 'collections' || panel.dataset.listScope === 'collections');
    if (open) { setTool('select'); document.dispatchEvent(new Event('editor-library-close')); }
    else setEditorWorkspace(next, { openCatalog: true });
  });

  const sync = () => {
    if (state.currentTool === 'furniture' && !['furnish', 'appliances'].includes(workspace)) setEditorWorkspace('furnish');
    else if (state.currentTool === 'device' && !['lighting', 'sensors'].includes(workspace)) setEditorWorkspace('lighting');
    else if (['wall', 'door', 'window', 'zone', 'rect'].includes(state.currentTool) && workspace !== 'layout') setEditorWorkspace('layout');
  };
  document.addEventListener('editor-tool-updated', sync);
  setEditorWorkspace(workspace);
}
