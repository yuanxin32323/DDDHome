import { state } from './state.js';
import { $, hidePanel } from './utils.js';
import { requestRender } from './scene.js';
import { floorsInDisplayOrder } from './floor-data.js';
import { getPreviewFloorStack, isFloorSceneReady } from './floors.js';
import { isDemoScene, sceneAreaGroups, sceneTagName, sceneTagUnavailable } from './floor-scene-logic.js';
import { deviceGlyph } from './device-glyphs.js';

// One-shot feedback is local to the clicked button, not to HA's last result.
export function rippleSceneButton(event) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const button = event.currentTarget;
  const rect = button.getBoundingClientRect();
  const x = event.detail ? event.clientX - rect.left : rect.width / 2;
  const y = event.detail ? event.clientY - rect.top : rect.height / 2;
  const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));
  const wave = document.createElement('i');
  wave.className = 'scene-ripple';
  wave.setAttribute('aria-hidden', 'true');
  wave.style.cssText = `left:${x}px;top:${y}px;width:${2 * radius}px;height:${2 * radius}px`;
  button.prepend(wave);
  const animation = wave.animate([
    { transform: 'translate(-50%, -50%) scale(0)', opacity: .5 },
    { transform: 'translate(-50%, -50%) scale(1)', opacity: 0 },
  ], { duration: 580, easing: 'ease-out' });
  animation.onfinish = animation.oncancel = () => wave.remove();
}

// Selection belongs to the drawer, never to the active floor or saved layout.
// In All, a null floor means the bottom shortcut (all configured scenes).
export function initSceneDeck({ ha, sceneRunner }, schedule) {
  const deck = $('scene-deck');
  const toggle = $('scene-deck-toggle');
  const list = deck.querySelector('.scene-deck-list');
  const portrait = matchMedia('(max-width: 650px) and (orientation: portrait)');
  let selection, origin, signature;
  const valid = () => selection && !state.editMode && selection.all === state.showAllFloors &&
    (selection.all || selection.floorId === state.activeFloorId);

  function close() {
    if (!selection) return;
    selection = null;
    if (deck.contains(document.activeElement)) (origin?.isConnected ? origin : toggle).focus({ preventScroll: true });
    schedule();
  }

  function show(floorId, trigger) {
    if (state.editMode || (floorId && !state.floorsStore.some(floor => floor.id === floorId))) return;
    if (valid() && selection.floorId === floorId) return close();
    for (const panel of document.querySelectorAll('#panel-dock > .panel:not(.hidden)')) hidePanel(panel.id);
    selection = { all: state.showAllFloors, floorId };
    origin = trigger;
    list.scrollTop = 0;
    schedule();
  }
  toggle.addEventListener('click', () => show(state.showAllFloors ? null : state.activeFloorId, toggle));
  $('floor-callouts').addEventListener('click', event => {
    const button = event.target.closest('.floor-callout');
    if (button && state.showAllFloors) show(button.dataset.floorId, button);
  });
  $('scene-deck-close').addEventListener('click', close);
  for (const event of ['device-layer-change', 'device-edit-mode-change', 'panel-shown']) {
    document.addEventListener(event, close);
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && selection && !event.defaultPrevented && !document.querySelector('dialog:modal')) {
      event.preventDefault();
      close();
    }
  });

  function selectedFloors() {
    const { floorId, all } = selection;
    if (!floorId) return floorsInDisplayOrder(state.floorsStore).filter(floor => floor.sceneTags?.length);
    const floor = state.floorsStore.find(item => item.id === floorId);
    if (!floor) return [];
    return [all ? floor : { id: floor.id, name: floor.name, sceneTags: state.sceneTags, zones: state.zones }];
  }

  function render() {
    const groups = selectedFloors().flatMap(floor => sceneAreaGroups(floor.sceneTags, floor.zones).map(group => ({
      ...group, floorId: floor.id, name: selection.all ? floor.name + ' · ' + group.name : group.name,
    })));
    const next = JSON.stringify(groups);
    if (next !== signature) {
      signature = next;
      const fragment = document.createDocumentFragment();
      for (const { floorId, zoneId, name, sceneTags } of groups) {
        const section = document.createElement('section');
        section.dataset.floor = floorId;
        section.dataset.zone = zoneId;
        section.innerHTML = '<h2><span></span><i></i><small></small></h2><div class="room-cards"></div>';
        const title = section.querySelector('span');
        title.textContent = title.title = name;
        section.querySelector('small').textContent = sceneTags.length + ' 个场景';
        for (const tag of sceneTags) {
          const tile = document.createElement('button');
          tile.type = 'button';
          tile.className = 'room-tile scene-tile';
          tile.dataset.tag = tag.id;
          tile.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span></span><small></small>';
          tile.querySelector('path').setAttribute('d', deviceGlyph({ type: 'scene' }));
          tile.onclick = event => {
            if (!valid() || deck.hidden || deck.inert || !list.contains(tile) ||
                (selection.all ? getPreviewFloorStack() : !isFloorSceneReady())) return;
            // A binding can change between rendering and activation. Never
            // execute a stale button, or a same-ID tag on another floor.
            const live = selectedFloors().find(item => item.id === floorId)?.sceneTags?.find(item => item.id === tag.id);
            if (!live || live.entityId !== tag.entityId || live.demoScene !== tag.demoScene || sceneRunner.status(floorId, live)?.pending) return;
            rippleSceneButton(event);
            void sceneRunner.run(floorId, live);
          };
          section.lastChild.append(tile);
        }
        fragment.append(section);
      }
      if (!fragment.querySelector('.scene-tile')) {
        const empty = document.createElement('p');
        empty.className = 'room-deck-empty';
        empty.textContent = selection.floorId ? '本层暂无场景' : '暂无场景';
        fragment.append(empty);
      }
      list.replaceChildren(fragment);
    }
    // HA events and delayed responses update the existing tiles in place.
    groups.forEach(({ floorId, sceneTags }, i) => {
      const tiles = list.children[i].lastChild.children;
      sceneTags.forEach((tag, j) => {
        const tile = tiles[j];
        const name = sceneTagName(ha, tag);
        const demo = isDemoScene(tag);
        const why = demo && selection.all ? '进入该层体验' : sceneTagUnavailable(ha, tag);
        const status = sceneRunner.status(floorId, tag);
        const detail = why || status?.text || (demo ? '本地模拟' : tag.entityId.startsWith('script.') ? '启动脚本' : '执行场景');
        tile.disabled = !!why || !!status?.pending;
        tile.setAttribute('aria-busy', String(!!status?.pending));
        const label = tile.querySelector('span');
        if (label.textContent !== name) label.textContent = name;
        if (tile.lastChild.textContent !== detail) tile.lastChild.textContent = detail;
        if (tile.title !== name + ' · ' + detail) tile.title = name + ' · ' + detail;
      });
    });
  }

  function sync() {
    if (!valid()) selection = null;
    deck.classList.toggle('above-model', portrait.matches);
    const open = !!selection && !getPreviewFloorStack();
    toggle.classList.toggle('active', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      const floor = selection.floorId ?? '';
      if (deck.dataset.floor !== floor) {
        deck.dataset.floor = floor;
        requestRender(); // Refresh active callouts even when the camera is idle.
      }
      render();
    } else delete deck.dataset.floor;
    return open;
  }
  return { deck, sync, close, get open() { return !!selection; } };
}
