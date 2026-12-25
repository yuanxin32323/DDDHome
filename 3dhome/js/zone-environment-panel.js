import { state } from './state.js';
import { canEditKind } from './canvas-layers.js';
import { hasBoundary } from './areas.js';
import { attachEntityPicker, refreshEntityPickers } from './entity-picker.js';
import { ZONE_BINDING_DOMAINS } from './zone-bindings.js';
import { matchesZoneEntity, zoneBindingText, ZONE_BINDING_NAMES } from './zone-environment.js';

const domains = [...new Set(Object.values(ZONE_BINDING_DOMAINS).flat())];
const securityDomains = ['binary_sensor', 'switch'];

export function initZoneEnvironmentPanel({ ha, onChange, onSecurityChange }) {
  const panel = document.getElementById('zone-panel');
  const fields = document.getElementById('zone-environment-fields');
  const status = document.getElementById('zone-environment-status');
  let zone, floorId;
  const connected = () => ha.status === 'connected' && ha.ready;
  const enabled = () => !!zone && floorId === state.activeFloorId && zone.id === state.selectedZoneId
    && state.zones.includes(zone) && !panel.classList.contains('hidden') && canEditKind('zone');
  const picker = { compactTrigger: true, isEnabled: enabled, isConnected: connected, getState: id => ha.getState(id) };

  // Security shares the searchable picker and its selection lifetime, but
  // keeps the original zone.entityId separate from environmental readings.
  const security = document.getElementById('zone-entity');
  const clearSecurity = document.getElementById('zone-entity-clear');
  const securityEnabled = () => enabled() && hasBoundary(zone);
  function renderSecurity() {
    if (!securityEnabled()) return;
    const id = zone.entityId;
    const current = id && connected() && ha.getState(id);
    security.replaceChildren(new Option('区域内传感器自动判定', ''));
    if (id) security.add(new Option(current?.attributes?.friendly_name || id, id, false, true));
    const button = attachEntityPicker(security, {
      ...picker, isEnabled: securityEnabled, emptyLabel: '搜索安防传感器或开关',
      getEntities: () => ha.listEntities(securityDomains),
    });
    button.setAttribute('aria-label', '安防联动 · ' + button.textContent);
    clearSecurity.hidden = !id;
  }
  security.addEventListener('change', () => {
    if (!securityEnabled()) return;
    const id = security.value || null;
    if (id && (!connected() || !ha.getState(id) || !securityDomains.includes(id.split('.')[0]))) {
      renderSecurity();
      return;
    }
    onSecurityChange(zone, id);
    renderSecurity();
  });
  clearSecurity.addEventListener('click', () => {
    if (!securityEnabled()) return;
    onSecurityChange(zone, null);
    renderSecurity();
  });

  const rows = Object.entries(ZONE_BINDING_NAMES).map(([key, name]) => {
    const id = 'zone-' + key;
    const row = document.createElement('div');
    row.className = 'zone-binding';
    row.innerHTML = `<div><label for="${id}-picker-button">${name}</label>
      <output id="${id}-reading" for="${id}"></output></div>
      <select id="${id}" aria-label="${name}数据来源" hidden></select>
      <button type="button" class="zone-binding-clear" id="${id}-clear" hidden
        aria-label="解除${name}绑定，恢复自动匹配">解绑</button>`;
    fields.append(row);
    const select = row.querySelector('select');
    const clear = row.querySelector('button');
    const reading = row.querySelector('output');
    select.addEventListener('change', () => {
      if (!enabled()) return;
      const value = select.value || null;
      if (value && (!connected() || !matchesZoneEntity(key, ha.getState(value)))) {
        render();
        return;
      }
      if (value !== (zone.environment?.[key] || null)) onChange(zone, key, value);
    });
    // Clearing is a local layout change, even while the shared HA picker is offline.
    clear.addEventListener('click', () => {
      if (enabled() && zone.environment?.[key]) onChange(zone, key, null);
    });
    return { key, name, select, clear, reading };
  });

  function updateReading({ key, reading }) {
    const id = zone.environment?.[key];
    const entity = id && connected() ? ha.getState(id) : undefined;
    const text = id ? zoneBindingText(key, entity) : '自动匹配';
    if (reading.textContent !== text) reading.textContent = text;
    reading.classList.toggle('has-value', !!entity && !['unknown', 'unavailable'].includes(entity.state));
  }

  function render() {
    if (!enabled()) return;
    renderSecurity();
    const online = connected();
    status.textContent = online ? 'HA 已连接' : ['connecting', 'connected'].includes(ha.status) ? 'HA 连接中' : 'HA 未连接';
    status.classList.toggle('online', online);
    const entities = online ? ha.listEntities(domains) : [];
    for (const row of rows) {
      const { key, name, select, clear, reading } = row;
      const id = zone.environment?.[key] || '';
      const options = [new Option('自动匹配', '')];
      for (const entity of entities) {
        if (!matchesZoneEntity(key, entity)) continue;
        options.push(new Option(entity.attributes?.friendly_name || entity.entity_id, entity.entity_id));
      }
      // Missing entities are retained as bindings, not silently switched to automatic.
      if (id && !options.some(option => option.value === id)) {
        const missing = new Option(id, id);
        missing.disabled = true;
        options.push(missing);
      }
      select.replaceChildren(...options);
      select.value = id;
      const button = attachEntityPicker(select, picker);
      button.setAttribute('aria-label', name + (id ? ' · 更改绑定 · ' : ' · ') + button.textContent);
      button.setAttribute('aria-describedby', reading.id);
      clear.hidden = !id;
      updateReading(row);
    }
  }

  function detach() {
    if (!zone) return;
    zone = null;
    // Invalidate a pending choice before reusing the same select for another area.
    refreshEntityPickers();
  }
  document.addEventListener('panel-hiding', event => {
    if (event.detail.id === panel.id) detach();
  });
  ha.onStatus(render);
  ha.onState((id, next, previous, meta) => {
    if (!enabled()) return;
    if (meta?.full) return render();
    if (!connected() || !id) return;
    const domain = id.split('.')[0];
    if (securityDomains.includes(domain) && (!next || !previous ||
      next.attributes?.friendly_name !== previous.attributes?.friendly_name)) renderSecurity();
    if (!domains.includes(domain)) return;
    if (next?.attributes?.friendly_name !== previous?.attributes?.friendly_name ||
      rows.some(({ key }) => matchesZoneEntity(key, next) !== matchesZoneEntity(key, previous))) return render();
    for (const row of rows) if (zone.environment?.[row.key] === id) updateReading(row);
  });
  return function sync(nextZone) {
    if (zone !== nextZone || floorId !== state.activeFloorId) detach();
    zone = nextZone;
    floorId = state.activeFloorId;
    render();
  };
}
