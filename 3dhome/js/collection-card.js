import { state } from './state.js';
import { uniqueByEntity } from './home-logic.js';
import { hidePanel, openExclusivePanel } from './utils.js';
import { isFloorSceneReady } from './floors.js';
import { matchesPreviewLayer } from './device-organization.js';
import { collectionFields } from './collection-controls.js';
import { icon, slider } from './device-card-fields.js';
import { installColorRails } from './light-card.js';
import { deviceArt } from './device-card-art.js';

const headings = { light: '灯光调节', fan: '风量调节', cover: '开合控制', climate: '温度调节',
  switch: '电源控制', sensor: '实时读数', binary_sensor: '感应状态' };

export function initCollectionCard({ ha, formatLabel, canControl, collectionControlStatus, controlCollection }) {
  const panel = document.createElement('div');
  panel.id = 'collection-control-panel';
  panel.className = 'panel hidden';
  panel.innerHTML = `
    <div class="panel-header">
      <div><div class="panel-title" id="collection-card-title"></div><div class="panel-room" id="collection-card-room"></div></div>
      <button type="button" id="collection-card-close" class="icon-btn" aria-label="关闭合集控制">×</button>
    </div>
    <div class="panel-body thin-scroll">
      <div id="collection-availability"></div>
      <div class="card-layout">
        <div class="card-heading"><h3></h3><i></i>
          <div class="collection-switches">
            <button type="button" data-command="on">全开</button>
            <button type="button" data-command="stop">停止</button>
            <button type="button" data-command="off">全关</button>
          </div>
        </div>
        <div class="device-card-visual"><div class="card-art" aria-hidden="true"></div>
          <div class="card-metric"><strong></strong><span></span></div></div>
        <div class="light-color-modes" hidden></div>
        <div class="card-tracks"></div>
        <div class="light-card" hidden></div>
        <div class="card-quick"><h3>快捷调节</h3></div>
        <div class="card-climate-tracks"></div>
        <div class="card-main-fields"></div>
        <p role="status"></p>
        <details class="card-extra">
          <summary>${icon('settings')}合集成员</summary><div class="collection-readings"></div>
        </details>
      </div>
    </div>`;
  document.body.append(panel);
  const find = selector => panel.querySelector(selector);
  const title = find('#collection-card-title');
  const switches = find('.collection-switches');
  const modes = find('.light-color-modes');
  const tracks = find('.card-tracks');
  const colors = find('.light-card');
  const quick = find('.card-quick');
  const details = find('details');
  const status = find('[role=status]');
  const close = () => hidePanel(panel.id);
  find('#collection-card-close').onclick = close;
  let scope;

  function activeGroup() {
    if (!scope || scope.id !== state.expandedCollectionId || state.editMode || state.viewTweening ||
        state.viewMode !== '3d' || !isFloorSceneReady() || scope.floor !== state.activeFloorId ||
        scope.mode !== state.currentMode) return null;
    return state.deviceCollections.find(g => g.id === scope.id && matchesPreviewLayer(g.layerId, scope.mode));
  }

  function build(fields) {
    modes.hidden = !fields.has('color') || !fields.has('kelvin');
    modes.innerHTML = modes.hidden ? '' : `
      <button type="button" data-light-mode="white">白光</button>
      <button type="button" data-light-mode="color">彩光</button>`;
    tracks.replaceChildren();
    colors.replaceChildren();
    quick.replaceChildren(quick.firstElementChild);
    const climate = find('.card-climate-tracks'), other = find('.card-main-fields');
    climate.replaceChildren();
    other.replaceChildren();
    scope.draft = null;
    scope.inputs = new Map();
    for (const [key, field] of fields) {
      if (key === 'color') {
        const column = document.createElement('div');
        column.className = 'light-color-column';
        tracks.append(column);
        installColorRails(column, colors, 'collection-');
        for (const input of panel.querySelectorAll('[data-channel]')) {
          input.dataset.command = input.dataset.channel;
          input.closest('.light-field').querySelector('label').append(document.createElement('small'));
          scope.inputs.set(input.dataset.command, input);
        }
        continue;
      }
      const light = key === 'brightness' || key === 'kelvin';
      const parent = light ? tracks : key === 'temperature' ? climate : other;
      const { label, min, max, step, unit } = field;
      const input = slider(parent, key, label, min, max, step, unit, parent !== other);
      input.dataset.command = key;
      const note = document.createElement('small');
      input.closest('.card-field').firstChild.append(note);
      scope.inputs.set(key, input);
      if (light) {
        const stops = document.getElementById(key + '-stops') || document.querySelector('#' + key + '-row .level-stops');
        const copy = stops.cloneNode(true);
        copy.removeAttribute('id');
        copy.dataset.quick = key;
        copy.hidden = false;
        quick.append(copy);
      }
    }
  }

  function syncFields(fields, busy) {
    const color = fields.get('color'), kelvin = fields.get('kelvin');
    if (color && scope.color?.signature !== color.signature) {
      scope.color = { signature: color.signature, hue: color.hue, saturation: color.saturation };
    }
    const signature = JSON.stringify([...fields].map(([key, f]) => [key, f.label, f.min, f.max, f.step, f.unit]));
    if (signature !== scope.layout) {
      scope.layout = signature;
      build(fields);
    }
    const colorful = !!color && (!kelvin || scope.tab === 'color');
    for (const button of modes.children) {
      button.setAttribute('aria-pressed', String((button.dataset.lightMode === 'color') === colorful));
    }
    colors.hidden = !colorful;
    quick.hidden = colorful || quick.children.length === 1;
    for (const [key, input] of scope.inputs) {
      const field = input.dataset.channel ? color : fields.get(key);
      const count = field.targets.length + ' 台';
      input.disabled = busy;
      if (input.dataset.channel) {
        const row = input.closest('.light-field');
        if (key === 'hue') row.parentElement.hidden = !colorful;
        const label = row.querySelector('label');
        label.querySelector('small').textContent = count;
        input.setAttribute('aria-label', (key === 'hue' ? '色相' : '饱和度') + ' · ' + count);
        if (input !== scope.draft) input.value = scope.color[key];
        paintColor(input);
      } else {
        const row = input.closest('.card-field');
        if (key === 'kelvin') row.hidden = colorful;
        row.firstChild.querySelector('small').textContent = count;
        input.setAttribute('aria-label', field.label + ' · ' + count);
        if (input !== scope.draft) {
          input.value = field.value;
          input.paint(field.mixed ? null : input.valueAsNumber);
        }
      }
    }
    for (const button of colors.querySelectorAll('[data-hue]')) {
      button.disabled = busy;
      button.setAttribute('aria-pressed', String(Number(button.dataset.hue) === scope.color.hue && scope.color.saturation > 0));
    }
    for (const stops of quick.querySelectorAll('[data-quick]')) {
      const { min, max, mixed, value, targets } = fields.get(stops.dataset.quick);
      const neutral = min < 4000 && max > 4000 ? 4000 : Math.round((min + max) / 2);
      const levels = targets.some(t => t.dev.entityId) ? [min, neutral, max] : [2700, 4000, 6000];
      [...stops.children].forEach((button, i) => {
        if (stops.dataset.quick === 'kelvin') {
          button.dataset.level = levels[i];
          button.hidden = levels.indexOf(levels[i]) !== i;
        }
        const level = Number(button.dataset.level);
        button.title = level + (stops.dataset.quick === 'kelvin' ? ' K' : '%');
        button.disabled = busy || level < min || level > max;
        button.setAttribute('aria-pressed', String(!mixed && level === value));
      });
    }
  }

  function paintColor(input) {
    const row = input.closest('.light-field');
    row.querySelector('output').textContent = input.value;
    row.style.setProperty('--ratio', input.valueAsNumber / Number(input.max));
    if (input.dataset.channel === 'hue') colors.style.setProperty('--selected-hue', input.value);
  }

  function sync() {
    if (!scope) return;
    const group = activeGroup();
    if (!group) return close();
    const members = uniqueByEntity(state.devices.filter(d => d.collectionId === group.id));
    const online = members.filter(canControl);
    const on = online.filter(d => d.on).length;
    const type = members.every(d => d.type === members[0].type) ? members[0]?.type : 'mixed';
    const fields = collectionFields(members, ha);
    const { onCount, offCount, pending, warning, text } = collectionControlStatus(group.id);
    const counts = { on: onCount, off: offCount, stop: fields.get('stop')?.targets.length };
    fields.delete('stop');
    const busy = !!pending;
    title.textContent = title.title = group.name;
    find('#collection-availability').textContent = !members.some(d => d.entityId) ? '本地模拟' :
      online.length === members.length ? '已连接' : (members.length - online.length) + ' 台离线';
    find('#collection-card-room').textContent = '设备合集 · ' + members.length + ' 台';
    panel.dataset.connection = online.length ? 'online' : 'offline';
    panel.dataset.energized = String(on > 0);
    panel.dataset.cardType = type;
    panel.dataset.cardId = group.id;
    switches.hidden = !Object.values(counts).some(Boolean);
    for (const button of switches.children) {
      const count = counts[button.dataset.command];
      button.hidden = !count;
      button.disabled = busy || !count;
      button.title = button.textContent + ' · ' + count + ' 台';
    }
    const readOnly = switches.hidden && !fields.size;
    find('h3').textContent = readOnly ? '成员状态' : headings[type] || '设备群控';
    const art = find('.device-card-visual');
    art.hidden = readOnly || !['fan', 'cover', 'switch'].includes(type);
    if (!art.hidden) {
      if (art.dataset.kind !== type) {
        art.dataset.kind = type;
        find('.card-art').innerHTML = deviceArt(type, panel.id);
      }
      panel.style.setProperty('--card-accent', 'var(--mint)');
      panel.style.setProperty('--fan-period', '1.8s');
      panel.style.setProperty('--fan-spin', 'normal');
      panel.style.setProperty('--opening', (fields.get('position')?.value ?? (on ? 100 : 0)) / 100);
      find('.card-metric strong').textContent = on + ' / ' + members.length;
      find('.card-metric span').textContent = '已开启';
    }
    syncFields(fields, busy);
    if (scope.readOnly !== readOnly) details.open = scope.readOnly = readOnly;
    const readings = find('.collection-readings');
    for (const [i, dev] of members.entries()) {
      const { name, value } = formatLabel(dev);
      let row = readings.children[i];
      if (!row) {
        row = document.createElement('div');
        row.innerHTML = '<span></span><b></b>';
        readings.append(row);
      }
      if (row.firstChild.textContent !== name) row.firstChild.textContent = name;
      if (row.lastChild.textContent !== value) row.lastChild.textContent = value;
    }
    while (readings.children.length > members.length) readings.lastChild.remove();
    status.classList.toggle('warning', !!warning && !readOnly);
    status.textContent = readOnly ? '当前合集暂无可控制的设备' : text || '';
  }

  async function send(command, value) {
    if (!activeGroup() || panel.classList.contains('hidden')) return;
    const origin = scope;
    const result = controlCollection(origin.id, command, value);
    sync();
    const ok = await result;
    if (scope !== origin) return;
    if (!ok && command === 'color') scope.color = null;
    sync();
  }
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !scope || button.disabled) return;
    const { command, lightMode, hue, level } = button.dataset;
    if (command === 'stop') void send(command);
    else if (command) void send('power', command === 'on');
    else if (lightMode) {
      scope.tab = lightMode;
      sync();
    } else if (hue) {
      scope.color.hue = Number(hue);
      scope.color.saturation = Math.max(scope.color.saturation, 65);
      void send('color', scope.color);
    } else if (level) void send(button.parentElement.dataset.quick, Number(level));
  });
  panel.addEventListener('input', ({ target }) => {
    if (!scope) return;
    scope.draft = target;
    if (target.dataset.channel) paintColor(target);
  });
  panel.addEventListener('pointercancel', () => {
    if (!scope?.draft) return;
    scope.draft = null;
    sync();
  });
  panel.addEventListener('change', ({ target }) => {
    if (!scope || target.disabled) return;
    scope.draft = null;
    if (target.dataset.channel) {
      scope.color[target.dataset.channel] = target.valueAsNumber;
      void send('color', scope.color);
    } else void send(target.dataset.command, target.valueAsNumber);
  });
  document.addEventListener('panel-hiding', ({ detail }) => {
    if (detail.id === panel.id) scope = null;
  });
  document.addEventListener('device-edit-mode-change', close);
  document.addEventListener('workspacelayoutchange', () => { if (scope && !activeGroup()) close(); });
  // A batch write can generate one state event per member in a single frame.
  let frame = 0;
  function schedule() {
    if (!scope || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; sync(); });
  }
  document.addEventListener('deviceviewschange', schedule);
  ha.onStatus(schedule);
  ha.onState(schedule);
  // Open only on an explicit expansion. A refresh or a return from a
  // member's card must never reopen the collection on its own.
  return id => {
    if (!id) return close();
    scope = { id, floor: state.activeFloorId, mode: state.currentMode, tab: 'white' };
    if (!activeGroup()) { scope = null; return; }
    state.selectedDeviceId = null;
    openExclusivePanel(panel.id);
    sync();
  };
}
