import { state } from './state.js';
import { currentDeviceRecords } from './device-runtime.js';
import { DEVICE_LAYERS, matchesPreviewLayer } from './device-organization.js';
import { isFloorSceneReady } from './floors.js';

// Build tasks from live records, never from the cards of a departing floor.
function tasksFor(members, on, powerTask) {
  const tasks = [], seen = new Set();
  for (const dev of members) {
    if (dev.entityId && seen.has(dev.entityId)) continue;
    const run = powerTask(dev, on);
    if (!run) continue;
    tasks.push(run);
    if (dev.entityId) seen.add(dev.entityId);
  }
  return tasks;
}

export function initRoomPower(deck, powerTask) {
  const popup = document.createElement('dialog');
  popup.id = 'room-power';
  popup.className = 'home-dialog';
  popup.setAttribute('aria-labelledby', 'room-power-title');
  popup.innerHTML = `<header><h2 id="room-power-title"></h2><button type="button" aria-label="关闭" autofocus>×</button></header>
    <p role="status"></p><footer><button type="button">全开</button><button type="button">全关</button></footer>`;
  document.body.append(popup);
  const status = popup.querySelector('p');
  const buttons = [...popup.querySelectorAll('footer button')];
  popup.querySelector('header button').onclick = () => popup.close();
  popup.addEventListener('click', e => {
    if (e.target !== popup) return;
    const box = popup.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) popup.close();
  });
  let scope;
  const pending = new Set();
  function valid() {
    return !deck.inert && !deck.hidden && !state.editMode && !state.showAllFloors && !state.viewTweening &&
      state.viewMode === '3d' && isFloorSceneReady() && deck.dataset.floor === state.activeFloorId &&
      scope.floor === state.activeFloorId && scope.mode === state.currentMode && deck.dataset.mode === scope.mode;
  }
  function sync(visible = true) {
    if (!popup.open) return;
    if (!visible || !valid()) return popup.close();
    const members = currentDeviceRecords().filter(d => d.areaId === scope.areaId && matchesPreviewLayer(d.layerId, scope.mode));
    const busy = pending.has(scope.key);
    buttons.forEach((btn, i) => {
      btn.disabled = busy || !tasksFor(members, i === 0, powerTask).length;
    });
    status.textContent = busy ? '正在控制…' : scope.result ||
      (buttons.every(b => b.disabled) ? '当前分类没有可控制的设备' : '仅控制本区域当前分类的设备');
    return members;
  }
  async function run(on) {
    const members = sync();
    if (!members || pending.has(scope.key)) return;
    const tasks = tasksFor(members, on, powerTask);
    if (!tasks.length) return;
    const origin = scope;
    pending.add(origin.key);
    sync();
    try {
      const results = await Promise.allSettled(tasks.map(async task => task()));
      const ok = results.filter(r => r.status === 'fulfilled' && r.value).length;
      origin.result = [`${on ? '开启' : '关闭'} ${ok} 台`, ok < tasks.length && `失败 ${tasks.length - ok}`,
        tasks.length < members.length && `跳过 ${members.length - tasks.length}`].filter(Boolean).join(' · ');
    } finally {
      pending.delete(origin.key);
      // Simulated smart furniture does not produce an HA state event.
      document.dispatchEvent(new Event('deviceviewschange'));
      sync();
    }
  }
  buttons.forEach((btn, i) => { btn.onclick = () => run(i === 0); });
  function open(areaId, name) {
    const floor = state.activeFloorId, mode = state.currentMode;
    scope = { floor, mode, areaId, key: JSON.stringify([floor, mode, areaId]) };
    if (!valid()) return;
    popup.querySelector('h2').textContent = name + ' · ' + DEVICE_LAYERS.find(layer => layer.id === mode).name;
    popup.showModal();
    sync();
  }
  return { open, sync };
}
