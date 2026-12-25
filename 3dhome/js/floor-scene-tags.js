import { state, nextId } from './state.js';
import { isFloorSceneReady, setCurrentFloorSceneTags as updateTags } from './floors.js';
import { hasBoundary } from './areas.js';
import { sceneAreaGroups, reorderSceneGroup, sceneTagName, hasCustomSceneName, isDemoScene } from './floor-scene-logic.js';
import { sceneIcon, sceneMark } from './floor-scene-icons.js';
import { showConfirm } from './utils.js';
import { openDeviceList } from './device-list.js';
import { attachEntityPicker, refreshEntityPickers } from './entity-picker.js';

export function createFloorScenes({ ha }) {
  const manager = document.createElement('section');
  manager.id = 'floor-scene-manager';
  manager.hidden = true;
  manager.setAttribute('aria-labelledby', 'btn-floor-scenes');
  manager.innerHTML = `<div class="panel-header"><h3 class="floor-scene-floor"></h3><span class="floor-scene-count"></span>
      <button type="button" id="floor-scene-add" aria-label="添加场景">${sceneIcon('plus')}添加</button></div>
    <div class="floor-scene-editor thin-scroll">
      <div id="floor-scene-edit-list"></div>
    </div>
    <button type="button" id="floor-scene-control-points">${sceneIcon('controls')}本层场景控制点${sceneIcon('right')}</button>`;
  const deviceScenes = manager.querySelector('#floor-scene-control-points');
  deviceScenes.addEventListener('click', () => openDeviceList({ scope: 'scenes' }));
  const list = manager.querySelector('#floor-scene-edit-list');
  const scroller = manager.querySelector('.floor-scene-editor');
  const cards = new Map();
  const collapsed = new Set();
  let floorId, selectedId, lastStructure, lastTags;
  const liveTag = id => state.sceneTags.find(tag => tag.id === id);
  let sorting = null; let scrollFrame = 0; let touchBlocked = false;
  const touches = new Set();
  const canSort = () => state.editMode && floorId === state.activeFloorId && isFloorSceneReady() && !manager.hidden
    && !document.body.classList.contains('editor-inspector-collapsed');
  function clearSort() {
    cancelAnimationFrame(scrollFrame); scrollFrame = 0;
    const current = sorting; sorting = null;
    current?.ghost?.remove();
    if (document.body.classList.contains('floor-scene-sorting')) document.body.classList.remove('floor-scene-sorting');
    if (current?.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId);
    list.querySelectorAll('.floor-scene-sort-source, .floor-scene-sort-target').forEach(row => {
      row.classList.remove('floor-scene-sort-source', 'floor-scene-sort-target');
      delete row.dataset.sortAfter;
    });
  }
  function moveGhost() {
    if (!sorting?.ghost) return;
    sorting.ghost.style.transform = `translate3d(${sorting.clientX - sorting.offsetX}px, ${sorting.clientY - sorting.offsetY}px, 0)`;
  }
  function startGhost() {
    const row = sorting.handle.closest('.floor-scene-row');
    const ghost = document.createElement('div');
    ghost.className = 'floor-scene-sort-ghost'; ghost.setAttribute('aria-hidden', 'true');
    ghost.innerHTML = '<span class="floor-scene-ghost-handle">⠿</span><span class="floor-scene-ghost-copy"><strong></strong><small></small></span>';
    ghost.querySelector('strong').textContent = row.querySelector('strong').textContent;
    ghost.querySelector('small').textContent = row.querySelector('small').textContent;
    ghost.style.width = `${row.getBoundingClientRect().width}px`;
    sorting.ghost = ghost;
    document.body.append(ghost);
    document.body.classList.add('floor-scene-sorting');
    row.classList.add('floor-scene-sort-source');
    moveGhost();
  }
  function updateSortTarget() {
    if (!sorting) return;
    const box = scroller.getBoundingClientRect();
    const inside = sorting.clientX >= box.left && sorting.clientX <= box.right && sorting.clientY >= box.top && sorting.clientY <= box.bottom;
    let row = inside ? document.elementFromPoint(sorting.clientX, sorting.clientY)?.closest('.floor-scene-row') : null;
    if (!row || row.closest('.floor-scene-group') !== sorting.group || row.dataset.id === sorting.id) row = null;
    const rect = row?.getBoundingClientRect();
    const after = !!rect && sorting.clientX >= rect.left + rect.width / 2;
    const targetId = row?.dataset.id || null;
    if (targetId === sorting.targetId && after === sorting.after) return;
    list.querySelectorAll('.floor-scene-sort-target').forEach(target => {
      target.classList.remove('floor-scene-sort-target'); delete target.dataset.sortAfter;
    });
    sorting.targetId = targetId; sorting.after = after;
    if (row) { row.dataset.sortAfter = String(after); row.classList.add('floor-scene-sort-target'); }
  }
  function autoScroll() {
    if (!sorting?.moved) { scrollFrame = 0; return; }
    if (!canSort()) { clearSort(); return; }
    const box = scroller.getBoundingClientRect();
    if (sorting.clientX >= box.left && sorting.clientX <= box.right) {
      const direction = sorting.clientY < box.top + 28 ? -1 : sorting.clientY > box.bottom - 28 ? 1 : 0;
      if (direction) { scroller.scrollTop += direction * 6; updateSortTarget(); }
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  }
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    if (!manager.contains(event.target) && !touches.size) return;
    touches.add(event.pointerId);
    if (touches.size > 1) { touchBlocked = true; clearSort(); }
  }, true);
  const releaseTouch = event => {
    touches.delete(event.pointerId);
    if (!touches.size) touchBlocked = false;
  };
  window.addEventListener('pointerup', releaseTouch, true);
  window.addEventListener('pointercancel', event => {
    if (sorting?.pointerId === event.pointerId || touches.has(event.pointerId)) clearSort();
    releaseTouch(event);
  }, true);
  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.floor-scene-drag');
    if (!handle || event.button !== 0 || !event.isPrimary || touchBlocked || sorting || !canSort()) return;
    event.preventDefault(); event.stopPropagation();
    const id = handle.closest('.floor-scene-row').dataset.id;
    // Committing the focused name can rebuild this row. Capture the replacement
    // handle so dragging never drops the draft or captures a detached element.
    if (manager.contains(document.activeElement)) document.activeElement.blur();
    const row = cards.get(id);
    const currentHandle = row?.querySelector('.floor-scene-drag');
    if (!currentHandle || !canSort()) return;
    currentHandle.focus({ preventScroll: true });
    currentHandle.setPointerCapture(event.pointerId);
    const box = row.getBoundingClientRect();
    sorting = { id, handle: currentHandle, pointerId: event.pointerId, floorId: state.activeFloorId,
      group: row.closest('.floor-scene-group'),
      x: event.clientX, y: event.clientY, clientX: event.clientX, clientY: event.clientY,
      offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, moved: false };
  });
  list.addEventListener('pointermove', event => {
    if (sorting?.pointerId !== event.pointerId) return;
    if (!canSort()) { clearSort(); return; }
    if (!sorting.moved && Math.hypot(event.clientX - sorting.x, event.clientY - sorting.y) < 6) return;
    event.preventDefault();
    sorting.clientX = event.clientX; sorting.clientY = event.clientY;
    if (!sorting.moved) { sorting.moved = true; startGhost(); }
    moveGhost();
    updateSortTarget();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
  });
  list.addEventListener('pointerup', event => {
    if (sorting?.pointerId !== event.pointerId) return;
    sorting.clientX = event.clientX; sorting.clientY = event.clientY; updateSortTarget();
    const current = sorting; clearSort();
    if (current.moved && current.targetId && current.floorId === state.activeFloorId && canSort()) {
      reorder(current.id, current.targetId, current.after);
    }
  });
  list.addEventListener('dragstart', event => { if (event.target.closest('.floor-scene-drag')) event.preventDefault(); });
  list.addEventListener('lostpointercapture', event => { if (sorting?.pointerId === event.pointerId) clearSort(); });
  window.addEventListener('blur', () => { clearSort(); touches.clear(); touchBlocked = false; });
  window.addEventListener('resize', clearSort);
  window.visualViewport?.addEventListener('resize', clearSort);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearSort(); touches.clear(); touchBlocked = false; } });
  function reorder(id, targetId, after) {
    if (!canSort()) return;
    updateTags(reorderSceneGroup(state.sceneTags, state.zones, id, targetId, after));
    cards.get(id)?.querySelector('.floor-scene-drag').focus({ preventScroll: true });
  }

  function revealEditor(focusName = false) {
    const form = list.querySelector('.floor-scene-fields');
    if (!form) return;
    form.scrollIntoView({ block: 'nearest' });
    if (focusName) {
      const input = form.querySelector('input');
      input.focus({ preventScroll: true });
      input.select();
    }
  }

  function addScene(zoneId = '') {
    if (!canSort()) return;
    const tag = { id: nextId('floor-scene'), name: '新场景', nameCustomized: false, entityId: null };
    if (zoneId) tag.zoneId = zoneId;
    collapsed.delete(zoneId);
    selectedId = tag.id;
    updateTags([...state.sceneTags, tag]);
    revealEditor(true);
  }

  function selectScene(id) {
    selectedId = selectedId === id ? null : id;
    refresh();
    cards.get(id)?.querySelector('.floor-scene-tile').focus({ preventScroll: true });
    revealEditor();
  }

  function createCard(tag, peers) {
    const row = document.createElement('div');
    row.className = 'floor-scene-row';
    row.dataset.id = tag.id;
    const selected = tag.id === selectedId;
    row.innerHTML = `<button type="button" class="floor-scene-tile" aria-pressed="${selected}">
        <span class="floor-scene-mark"></span><strong></strong><small></small>
        ${selected ? '<span class="floor-scene-check">' + sceneIcon('check') + '</span>' : ''}
      </button>
      <button type="button" class="floor-scene-drag" title="拖动或用方向键调整组内顺序">${sceneIcon('grip')}</button>`;
    const tile = row.querySelector('.floor-scene-tile');
    tile.addEventListener('click', () => selectScene(tag.id));
    const handle = row.querySelector('.floor-scene-drag');
    handle.hidden = peers.length < 2;
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const target = peers[peers.indexOf(tag) + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1)];
      if (target) reorder(tag.id, target.id);
    });
    cards.set(tag.id, row);
    return row;
  }

  function paintCard(tag) {
    const row = cards.get(tag.id);
    if (!row) return;
    const name = sceneTagName(ha, tag);
    const mark = sceneMark(name, tag);
    if (row.dataset.mark !== mark) {
      row.dataset.mark = mark;
      row.querySelector('.floor-scene-mark').innerHTML = sceneIcon(mark) + sceneIcon(mark, true);
    }
    const bound = tag.entityId;
    const demo = isDemoScene(tag);
    const status = demo ? '本地模拟' : !bound ? '未绑定' : bound.startsWith('script.') ? 'HA 脚本' : 'HA 场景';
    row.classList.toggle('unbound', !bound && !demo);
    row.querySelector('strong').textContent = name;
    row.querySelector('small').textContent = status;
    row.querySelector('.floor-scene-tile').title = name + ' · ' + (bound || status);
    row.querySelector('.floor-scene-drag').setAttribute('aria-label', '调整「' + name + '」组内顺序');
  }

  function createFields(tag, peers, zones) {
    const form = document.createElement('div');
    form.className = 'floor-scene-fields';
    form.innerHTML = `
      <label>场景名称<input class="floor-scene-name" maxlength="80" title="清空名称后使用 HA 名称"></label>
      <label>归属区域<select aria-label="归属区域" title="只影响场景分组，不改变 HA 控制范围"><option value="">本层场景</option></select></label>
      <div class="floor-scene-binding"><span>HA 实体</span><select aria-label="HA 场景或脚本"></select></div>
      <div class="floor-scene-tools">
        <button type="button" class="floor-scene-delete" aria-label="删除场景" title="删除场景">${sceneIcon('trash')}</button>
        <button type="button" data-move="-1" aria-label="上移" title="组内上移">${sceneIcon('up')}</button>
        <button type="button" data-move="1" aria-label="下移" title="组内下移">${sceneIcon('down')}</button>
        <button type="button" class="floor-scene-done">${sceneIcon('check')}完成</button>
      </div>`;
    const input = form.querySelector('input');
    const area = form.querySelector('label select');
    const select = form.querySelector('.floor-scene-binding select');
    const enabled = () => form.isConnected && canSort() && selectedId === tag.id && !!liveTag(tag.id);
    function edit(patch) {
      if (enabled()) updateTags(state.sceneTags.map(item => item.id === tag.id ? { ...item, ...patch } : item));
    }
    input.value = sceneTagName(ha, tag);
    input.addEventListener('change', () => {
      const name = input.value.trim();
      edit({ name: name || sceneTagName(ha, { ...liveTag(tag.id), name: '', nameCustomized: false }), nameCustomized: !!name });
      if (enabled()) input.value = sceneTagName(ha, liveTag(tag.id));
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) input.blur(); });
    for (const { id, name } of zones) area.add(new Option(name, id, false, id === tag.zoneId));
    area.addEventListener('change', () => {
      collapsed.delete(area.value);
      edit({ zoneId: area.value || null });
      revealEditor();
    });

    select.id = `floor-scene-binding-${floorId}-${tag.id}`;
    select.add(new Option('未绑定', ''));
    if (tag.entityId) select.add(new Option(tag.entityId, tag.entityId, false, true));
    const binding = attachEntityPicker(select, {
      compactTrigger: true, isEnabled: enabled,
      isConnected: () => ha.status === 'connected' && ha.ready,
      getEntities: () => ha.listEntities(['scene', 'script']),
      getState: id => ha.getState(id),
    });
    binding.setAttribute('aria-label', '选择 HA 场景或脚本');
    select.addEventListener('change', () => {
      if (!enabled()) return;
      const current = liveTag(tag.id);
      const custom = hasCustomSceneName(current);
      edit({ entityId: select.value, nameCustomized: custom,
        name: custom ? current.name : sceneTagName(ha, { entityId: select.value, nameCustomized: false }) });
    });
    form.querySelector('.floor-scene-delete').addEventListener('click', async () => {
      if (!enabled()) return;
      const name = sceneTagName(ha, liveTag(tag.id));
      const confirmed = await showConfirm('从本层移除「' + name + '」？不会删除 HA 实体。', {
        title: '删除场景', confirmText: '删除', danger: true,
      });
      if (confirmed && enabled()) updateTags(state.sceneTags.filter(item => item.id !== tag.id));
    });
    for (const button of form.querySelectorAll('[data-move]')) {
      const target = peers[peers.indexOf(tag) + Number(button.dataset.move)];
      button.disabled = !target;
      button.addEventListener('click', () => { reorder(tag.id, target.id); revealEditor(); });
    }
    form.querySelector('.floor-scene-done').addEventListener('click', () => selectScene(tag.id));
    return form;
  }

  function renderEditor(zones) {
    clearSort();
    cards.clear();
    const fragment = document.createDocumentFragment();
    const emptyZones = [];
    if (!state.sceneTags.length) {
      const empty = document.createElement('button');
      empty.type = 'button';
      empty.className = 'floor-scene-empty';
      empty.innerHTML = sceneIcon('plus') + '添加本层场景';
      empty.addEventListener('click', () => addScene());
      fragment.append(empty);
    }
    for (const { zoneId, name, sceneTags } of sceneAreaGroups(state.sceneTags, zones, { includeEmpty: true })) {
      if (!sceneTags.length) {
        if (zoneId) emptyZones.push({ zoneId, name });
        continue;
      }
      const section = document.createElement('section');
      section.className = 'floor-scene-group';
      section.dataset.zone = zoneId;
      section.innerHTML = `<div class="floor-scene-heading">
        <button type="button" class="floor-scene-toggle">${sceneIcon('down')}<span></span><small>${sceneTags.length}</small></button>
        <button type="button" class="floor-scene-add-here">${sceneIcon('plus')}</button>
      </div><div class="floor-scene-grid"></div>`;
      const toggle = section.querySelector('.floor-scene-toggle');
      const add = section.querySelector('.floor-scene-add-here');
      const grid = section.querySelector('.floor-scene-grid');
      toggle.querySelector('span').textContent = toggle.title = name;
      add.title = '在「' + name + '」添加场景';
      add.setAttribute('aria-label', add.title);
      add.addEventListener('click', () => addScene(zoneId));
      const expanded = !collapsed.has(zoneId);
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.addEventListener('click', () => {
        if (expanded) {
          collapsed.add(zoneId);
          if (sceneTags.some(t => t.id === selectedId)) selectedId = null;
        } else collapsed.delete(zoneId);
        refresh();
        list.querySelector(`[data-zone="${CSS.escape(zoneId)}"] .floor-scene-toggle`)?.focus({ preventScroll: true });
      });
      if (expanded) {
        // Insert one editor directly below the selected pair of tiles.
        for (let i = 0; i < sceneTags.length; i += 2) {
          const pair = sceneTags.slice(i, i + 2);
          for (const tag of pair) grid.append(createCard(tag, sceneTags));
          if (pair.length === 1) {
            add.append('添加场景');
            grid.append(add);
          }
          const active = pair.find(tag => tag.id === selectedId);
          if (active) grid.append(createFields(active, sceneTags, zones));
        }
      } else grid.hidden = true;
      fragment.append(section);
    }
    if (emptyZones.length) {
      const more = document.createElement('details');
      more.className = 'floor-scene-unused';
      more.open = list.querySelector('details')?.open ?? !state.sceneTags.length;
      more.innerHTML = `<summary>${sceneIcon('down')}未添加场景的区域<small>${emptyZones.length}</small></summary>`;
      for (const { zoneId, name } of emptyZones) {
        const add = document.createElement('button');
        add.type = 'button';
        add.innerHTML = '<span></span>' + sceneIcon('plus');
        add.querySelector('span').textContent = name;
        add.title = '在「' + name + '」添加场景';
        add.dataset.zone = zoneId;
        add.addEventListener('click', () => addScene(zoneId));
        more.append(add);
      }
      fragment.append(more);
    }
    list.replaceChildren(fragment);
  }

  function syncNames() {
    for (const tag of state.sceneTags) paintCard(tag);
    const active = liveTag(selectedId);
    const input = list.querySelector('.floor-scene-name');
    if (active && input && input !== document.activeElement) input.value = sceneTagName(ha, active);
  }

  function refresh(force = false) {
    if (manager.hidden || !state.editMode) return;
    if (floorId !== state.activeFloorId) {
      floorId = state.activeFloorId;
      selectedId = null;
      collapsed.clear();
      scroller.scrollTop = 0;
      list.replaceChildren();
    }
    if (!liveTag(selectedId)) selectedId = null;
    const floor = state.floorsStore.find(item => item.id === floorId);
    const floorLabel = manager.querySelector('.floor-scene-floor');
    const floorText = floor?.name || '本层';
    if (floorLabel.textContent !== floorText) floorLabel.textContent = floorLabel.title = floorText;
    const count = manager.querySelector('.floor-scene-count');
    const countText = state.sceneTags.length + ' 个场景';
    if (count.textContent !== countText) count.textContent = countText;
    const zones = state.zones.filter(hasBoundary);
    // A name commit on blur must not detach the button being pressed.
    const structure = JSON.stringify([floorId, selectedId, [...collapsed], zones.map(z => [z.id, z.name]),
      state.sceneTags.map(tag => [tag.id, tag.zoneId, tag.entityId])]);
    const tags = JSON.stringify(state.sceneTags);
    if (!force && lastStructure === structure && lastTags === tags) return;
    const rebuild = force || lastStructure !== structure;
    lastStructure = structure;
    lastTags = tags;
    if (rebuild) renderEditor(zones);
    syncNames();
  }
  manager.querySelector('#floor-scene-add').addEventListener('click', () => addScene());
  document.addEventListener('workspacelayoutchange', () => { if (!canSort()) clearSort(); refresh(); });
  for (const event of ['floorchange', 'floor-scene-ready', 'floor-metadata-change', 'deviceviewschange']) {
    document.addEventListener(event, () => refresh());
  }
  ha.onStatus(() => refreshEntityPickers());
  ha.onState(id => {
    if (id && !/^(scene|script)\./.test(id)) return;
    refreshEntityPickers();
    if (!manager.hidden) syncNames();
  });
  return { panel: manager, refresh: () => refresh(true), clearSort };
}
