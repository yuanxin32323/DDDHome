import { deviceArt } from './device-card-art.js';
import { renderCardFields, icon, wrapRail } from './device-card-fields.js';
import { clearLightCard, renderLightCard } from './light-card.js';
import { lightColorService } from './light-color.js';
import { extraService } from './device-capabilities.js';
import { state } from './state.js';
import { toast } from './utils.js';
import { climateActivity, deviceModel, HVAC_MODE_NAMES, isFloorHeater, VACUUM_STATE_NAMES } from './device-presentation.js';
import { metricBindingsOf, metricSpecFor, formatMetricNumber } from './metric-device.js';

const byId = id => document.getElementById(id);

// A cover speed is an option on the next movement, not a service on its own.
export function coverOptions(panel, position) {
  const speed = panel.querySelector('[data-card-field="coverSpeed"]')?.value;
  return speed ? { position, speed } : position;
}

const setText = (el, value) => { if (el.textContent !== value) el.textContent = value; };
const bounded = n => Math.min(100, Math.max(0, Number(n) || 0));
const modeNames = { ...HVAC_MODE_NAMES, off: '已关闭' };
const binaryStates = {
  door: ['门已关闭', '门已打开'], window: ['窗已关闭', '窗已打开'], opening: ['已关闭', '已打开'],
  motion: ['未检测到活动', '检测到活动'], occupancy: ['无人', '有人'], presence: ['无人', '有人'],
  smoke: ['无烟雾警报', '烟雾警报'], moisture: ['未检测到水', '检测到漏水'],
  gas: ['无燃气警报', '燃气警报'], problem: ['正常', '异常'], lock: ['已上锁', '已解锁'],
  'water-leak-sensor': ['未检测到水', '检测到漏水'],
};
const cameraStates = { idle: '待机', recording: '录制中', streaming: '直播中', off: '已关闭' };
const cameraStateLabel = state => cameraStates[state] || state || '—';
const isDoorbell = (dev, attrs = {}) => /门铃|doorbell/i.test([dev.name, dev.entityId, attrs.friendly_name].join(' '));

function variant({ type, deviceClass, modelId, unit, name, entityId }, { hvacModes }) {
  const model = deviceModel(modelId);
  // Bills and air quality own their artwork instead of generic sensor art.
  const metric = metricSpecFor({ type, modelId });
  if (metric) return metric.id;
  if (model?.category === 'appliances') return model.groupId;
  if (type === 'cover' && modelId === 'rollerBlind') return 'rollerBlind';
  modelId = model?.groupId ?? modelId;
  if (type === 'climate' && hvacModes) {
    // Standalone heat controllers have no air outlet. Artwork only: the
    // controls and service calls still follow the entity's capabilities.
    if (isFloorHeater({ name, entityId }, hvacModes) || /暖气|温控器|恒温器/.test(name)) return 'thermostat';
  }
  if (type === 'light') {
    if (modelId === 'table-lamp') return 'table-lamp';
    if (modelId === 'light-strip') return 'strip';
    if (modelId === 'loop-light-strip') return 'loop-strip';
    if (modelId === 'ceiling-light') return 'ceiling';
    if (modelId === 'downlight') return 'spot';
  }
  if (type === 'sensor') {
    if (deviceClass === 'humidity' || (!deviceClass && /湿度/.test(name))) return 'humidity';
    if (deviceClass === 'temperature' || /℃|°C|°F|℉/.test(unit || '')) return 'temperature';
  }
  if (type === 'binary_sensor') {
    if (deviceClass === 'moisture' || modelId === 'water-leak-sensor' || (!deviceClass && /水浸|漏水|浸水/.test(name))) return 'water-leak-sensor';
    if (deviceClass === 'smoke' || modelId === 'smoke-sensor' || (!deviceClass && /烟感|烟雾/.test(name))) return 'smoke';
    if (['door', 'window', 'opening', 'lock'].includes(deviceClass) || modelId === 'contact-sensor' || (!deviceClass && /门磁|窗磁|入户门/.test(name))) return 'door';
    if (['motion', 'occupancy', 'presence'].includes(deviceClass) || modelId === 'motion-sensor') return 'motion';
  }
  return type;
}

function description(dev, caps, kind, attrs = {}) {
  const { type, on } = dev;
  const power = on ? '已开启' : '已关闭';
  const level = Math.round(bounded(dev.brightness)) + '%';
  if (caps.waterHeater) {
    const mode = ({ off: '已关闭', on: '已开启', eco: '节能', electric: '电加热',
      gas: '燃气', performance: '高性能', heat_pump: '热泵', high_demand: '高需求' })[dev.stateText] || power;
    if (Number.isFinite(attrs.current_temperature)) return [attrs.current_temperature + caps.unit, '当前水温 · ' + mode];
    if (Number.isFinite(dev.temperature)) return [dev.temperature + caps.unit, '目标水温 · ' + mode];
    return [mode, '工作状态'];
  }
  const metric = metricSpecFor(dev);
  if (metric && !metric.auxiliary) {
    const view = dev.metricView;
    if (!view) return [dev.stateText || '—', '计量读数'];
    if (!view.ok) return ['—', view.boundCount ? '暂无有效读数' : '请在编辑模式中绑定指标'];
    const grade = view.grade && view.grade.id !== 'unknown' ? ` · ${view.grade.label}` : '';
    return [view.primary.text, view.primary.label + grade];
  }
  if (type === 'light') {
    const tone = dev.kelvin < 3500 ? '暖光' : dev.kelvin > 5000 ? '冷光' : '自然光';
    const caption = caps.kelvin && dev.kelvin ? tone + ' · ' + dev.kelvin + ' K' : '灯光亮度';
    return [on && caps.brightness ? level : power, on && caps.brightness ? caption : '灯光电源'];
  }
  if (type === 'cover') return [caps.position ? level : on ? '已打开' : '已关闭', kind === 'rollerBlind' ? '卷帘开度' : '窗帘开度'];
  if (type === 'fan') {
    const count = caps.percentageStep > 1 && Math.round(100 / caps.percentageStep);
    const name = deviceModel(dev.modelId)?.groupName ?? '风扇';
    return [on && caps.speed ? level : power, on && caps.speed && count
      ? `第 ${Math.round(dev.brightness / caps.percentageStep)} / ${count} 档` : name + (caps.speed ? fanSpeedLabel(kind) : '启停')];
  }
  if (type === 'climate') {
    const mode = dev.on && dev.hvacAction === 'idle' ? '待机' : modeNames[dev.hvacMode] || dev.hvacMode || power;
    return dev.temperature != null ? [dev.temperature + (dev.unit || '°C'), mode + ' · 目标温度'] : [mode, '运行模式'];
  }
  if (type === 'vacuum') {
    const state = VACUUM_STATE_NAMES[dev.stateText] || power;
    return [on && caps.speed ? level : state, on && caps.speed ? `吸力档位 · ${state}` : '清扫状态'];
  }
  if (type === 'media_player') {
    const state = ({ playing: '播放中', paused: '已暂停', idle: '待机', off: '已关闭' })[dev.stateText] || power;
    return [on && caps.speed ? level : state, on && caps.speed ? `音量${dev.muted ? ' · 静音' : ''} · ${state}` : '电源状态'];
  }
  if (type === 'scene') return [dev.stateText === '已激活' ? '已激活' : on ? '执行中' : '待执行', dev.entityId?.startsWith('script.') ? '脚本' : '场景'];
  if (type === 'camera') return [cameraStateLabel(dev.stateText), isDoorbell(dev, attrs) ? '可视门铃' : '摄像头状态'];
  if (type === 'binary_sensor') {
    const states = binaryStates[dev.deviceClass] || (kind === 'door' ? binaryStates.opening : binaryStates[kind]) || ['未触发', '已触发'];
    return [states[Number(!!on)], '感应状态'];
  }
  if (type === 'sensor') return [dev.stateText || '—', ({ temperature: '温度', humidity: '湿度' })[kind] || '设备读数'];
  return [power, '电源状态'];
}

function installStepper(input) {
  const stepper = document.createElement('div');
  stepper.className = 'card-stepper';
  input.before(stepper);
  stepper.append(input);
  for (const direction of [-1, 1]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = direction < 0 ? '−' : '+';
    button.setAttribute('aria-label', direction < 0 ? '降低目标温度' : '升高目标温度');
    button.addEventListener('click', () => {
      if (input.disabled || !stepper.closest('#device-card-dialog[open]')) return;
      const previous = input.value;
      if (!previous) return;
      if (direction < 0) input.stepDown();
      else input.stepUp();
      if (previous !== input.value) input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (direction < 0) stepper.prepend(button);
    else stepper.append(button);
  }
}

const titles = { light: '灯光调节', fan: '风量调节', cover: '开合控制', switch: '电源控制',
  'table-lamp': '台灯调节', 'gas-water-heater': '燃气热水器', 'electric-water-heater': '电热水器',
  'vertical-water-heater': '立式电热水器', 'smart-speaker': '智能音箱',
  'coffee-machine': '咖啡机', 'monitor-tv': '显示器/电视', 'robot-vacuum': '扫地机器人',
  climate: '空调温控', vacuum: '清扫控制', media_player: '媒体播放', scene: '场景控制', sensor: '实时读数', binary_sensor: '感应状态',
  'electricity-meter': '电费', 'gas-meter': '燃气费', 'air-quality-monitor': '空气质量',
  'gas-safety-sensor': '燃气安全', 'climate-sensor': '温湿度', camera: '摄像头',
  'water-purifier': '净水器' };
// Grade ids come from several scales; the chip palette is shared.
const GRADE_PALETTE = { good: 'good', normal: 'good', fair: 'fair', caution: 'caution', poor: 'poor', alarm: 'poor' };

// Compose the two existing panels once. Keep their original, bound inputs and
// listeners (including pending-write handling and local model animation).
function installCard(panel) {
  const body = panel.querySelector('.panel-body');
  const layout = document.createElement('div');
  layout.className = 'card-layout';
  layout.innerHTML = `
    <div class="card-heading"><h3></h3><i></i><span class="card-state"></span>
      <button type="button" class="card-power-action" hidden></button></div>
    <div class="device-card-visual"><div class="card-art" aria-hidden="true"></div>
      <div class="card-metric"><strong></strong><span></span></div></div>
    <div class="card-readouts"></div>
    <div class="light-color-modes" hidden></div>
    <div class="card-tracks"><div class="light-color-column" hidden></div></div>
    <div class="card-metric-body" hidden></div>
    <div class="light-card" hidden></div>
    <div class="card-quick"><h3>快捷调节</h3></div>
    <div class="card-climate-tracks"></div>
    <div class="card-climate"></div>
    <div class="card-hvac-choices"></div>
    <div class="card-main-fields"></div>
    <div class="card-commands"></div>
    <details class="card-extra">
      <summary>${icon('settings')}扩展属性</summary>
      <div class="light-card-details" hidden></div>
      <div class="card-extra-fields"></div>
    </details>`;
  body.prepend(layout);
  const find = selector => layout.querySelector(selector);
  const heading = find('.card-heading');
  if (panel.id === 'control-panel') {
    heading.append(byId('power-row'));
    find('.card-tracks').prepend(byId('brightness-row'), byId('kelvin-row'));
    for (const id of ['brightness', 'kelvin']) {
      const input = byId(id);
      const stops = input.closest('.row').querySelector('.level-stops');
      stops.id = id + '-stops';
      find('.card-quick').append(stops);
      wrapRail(input);
    }
    find('.card-climate').append(byId('device-climate-controls'));
    find('.card-commands').append(byId('cover-actions'), byId('scene-actions'));
  } else {
    heading.append(byId('furniture-fan-controls'));
    find('.card-tracks').prepend(byId('furniture-speed-row'), byId('furniture-position-row'));
    wrapRail(byId('furniture-fan-speed'));
    wrapRail(byId('furniture-cover-position'));
    find('.card-climate').append(byId('furniture-climate-controls'));
    find('.card-commands').append(byId('furniture-cover-controls'));
  }
  const temp = panel.querySelector('#device-climate-temperature, #furniture-climate-temperature');
  if (!temp.hasAttribute('aria-label')) temp.setAttribute('aria-label', '目标温度');
  installStepper(temp);
  return layout;
}

const fanSpeedLabel = kind => kind === 'air-purifier' || kind === 'exhaust-fan' ? '风量' : '转速';

function renderControlTracks(panel, dev, caps) {
  const standard = panel.id === 'control-panel';
  if (standard) {
    const light = dev.type === 'light';
    const label = byId('brightness-row').firstElementChild;
    label.innerHTML = icon(light ? 'brightness' : dev.type);
    label.append(light ? '亮度' : dev.type === 'vacuum' ? '吸力' : dev.type === 'media_player' ? '音量' : dev.type === 'fan' ? fanSpeedLabel(panel.dataset.cardKind) : '开度');
    byId('kelvin-row').firstElementChild.innerHTML = icon('temperature') + '色温';
    byId('kelvin-stops').hidden = !caps.kelvin;
    panel.querySelector('.card-quick').hidden = !light || !(caps.brightness || caps.kelvin);
    for (const id of ['brightness', 'kelvin']) {
      const value = byId(id + '-val');
      value.textContent = caps.speed ? Math.round(dev.brightness) : byId(id).value;
      value.insertAdjacentHTML('beforeend', '<small>' + (id === 'brightness' ? '%' : 'K') + '</small>');
    }
  } else panel.querySelector('.card-quick').hidden = true;
  for (const input of panel.querySelectorAll('.card-tracks .card-gauge input')) {
    const ratio = (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
    input.parentElement.style.setProperty('--ratio', String(ratio || 0));
  }
}

function syncStepper(panel, caps, enabled) {
  const field = panel.querySelector('.card-stepper input');
  const [minus, plus] = panel.querySelectorAll('.card-stepper button');
  const inactive = !enabled || !caps.temperature || field.disabled || !Number.isFinite(field.valueAsNumber);
  minus.disabled = inactive || field.valueAsNumber <= Number(field.min);
  plus.disabled = inactive || field.valueAsNumber >= Number(field.max);
}

// Extended attributes are transient; only the entity can confirm their state.
// Never copy them into saved layout data or write to a stale selection.
async function submitCard(panel, dev, client, key, value) {
  const { ha, isCurrent } = client;
  if (state.editMode || state.suppressHaWrite || state.showAllFloors || !dev.entityId ||
      !panel.closest('#device-card-dialog[open]') || panel.classList.contains('hidden') || !isCurrent()) return false;
  const entity = ha.getState(dev.entityId);
  const target = { entity_id: dev.entityId };
  try {
    if (key === 'light') {
      const data = dev.type === 'light' && dev.entityId.startsWith('light.') && lightColorService(entity?.attributes, value);
      if (!data) return false;
      if (data.color_temp_kelvin) await ha.setLight(dev.entityId, { on: true, kelvin: data.color_temp_kelvin });
      else await ha.callService('light', 'turn_on', data, target);
    } else {
      const action = extraService(dev, entity, key, value);
      if (!action) return false;
      await ha.callService(action.domain, action.service, action.data, target);
    }
    return true;
  } catch (error) {
    if (isCurrent() && !state.editMode) toast('HA 控制失败：' + (error.message || error), 'warn');
    return false;
  }
}

const emptyAttributes = {};
const haOnline = ha => ha.ready && ha.status === 'connected';

/** Resolve a runtime entity_picture against the connected HA origin. */
export function cameraPictureUrl(entity, ha) {
  const picture = entity?.attributes?.entity_picture;
  if (typeof picture !== 'string') return null;
  try {
    if (/^https?:\/\//i.test(picture)) return new URL(picture).href;
    if (!/^\/(?![\\/])/.test(picture)) return null;
    // Accept the same host:port and ws(s):// forms as the HA connection.
    const address = String(ha?.url || '').trim() || document.baseURI;
    const base = new URL(address.includes('://') ? address : 'http://' + address);
    if (base.protocol === 'ws:') base.protocol = 'http:';
    if (base.protocol === 'wss:') base.protocol = 'https:';
    if (!['http:', 'https:'].includes(base.protocol)) return null;
    const url = new URL(picture, base.origin);
    return url.origin === base.origin ? url.href : null;
  } catch {
    return null;
  }
}

// Cameras show their latest snapshot when HA offers one. The signed URL lives
// only in this img element: it is never stored on the device or in layouts.
function renderCameraCard(layout, dev, entity, ha) {
  const hero = layout.querySelector('.device-card-visual');
  let feed = layout.querySelector('.card-camera-feed');
  if (!feed) {
    feed = document.createElement('figure');
    feed.className = 'card-camera-feed';
    feed.innerHTML = '<img alt="摄像头最新快照" loading="lazy" referrerpolicy="no-referrer" decoding="async" hidden>' +
      '<div class="card-camera-placeholder" role="img"><span></span></div>' +
      '<figcaption></figcaption>';
    hero.after(feed);
  }
  const img = feed.querySelector('img');
  const placeholder = feed.querySelector('.card-camera-placeholder');
  const caption = feed.querySelector('figcaption');
  const doorbell = isDoorbell(dev, entity?.attributes);
  const unavailable = !haOnline(ha) || !entity || ['unavailable', 'unknown', 'none'].includes(entity.state);
  const source = unavailable ? null : cameraPictureUrl(entity, ha);
  const showPlaceholder = text => {
    img.onerror = null;
    img.removeAttribute('src');
    img.hidden = true;
    placeholder.hidden = false;
    placeholder.querySelector('span').textContent = text;
    placeholder.setAttribute('aria-label', text);
  };
  if (!source) {
    showPlaceholder(!dev.entityId ? '未绑定摄像头' : unavailable ? '摄像头不可用' : doorbell ? '门铃暂无快照' : '摄像头暂无快照');
  } else if (img.getAttribute('src') !== source) {
    img.onerror = () => showPlaceholder('快照加载失败');
    img.hidden = false;
    placeholder.hidden = true;
    img.src = source;
  }
  const status = !dev.entityId ? '未绑定' : unavailable ? '离线' : cameraStateLabel(entity.state);
  caption.textContent = `${doorbell ? '可视门铃' : '摄像头'} · ${status}`;
}


// Multi-metric composition: primary reading in the hero, then always-visible
// tiles, threshold scales, filter bars, comparisons and secondary rows. Only
// genuinely extra fan fields (direction, etc.) stay in the collapsed details.
function buildMeterRow(item) {
  const row = document.createElement('div');
  row.className = 'card-meter-row' + (item.warn ? ' warn' : '') + (item.muted ? ' muted' : '');
  if (item.key) row.dataset.metricKey = item.key;
  const label = document.createElement('span');
  label.textContent = item.label;
  const value = document.createElement('strong');
  value.textContent = item.text;
  row.append(label, value);
  return row;
}

function buildMetricTile(tile) {
  const item = document.createElement('div');
  item.className = 'card-metric-tile' + (tile.warn ? ' warn' : '') + (tile.muted ? ' muted' : '');
  item.dataset.metricKey = tile.key || '';
  const label = document.createElement('span');
  label.className = 'card-metric-tile-label';
  label.textContent = tile.label;
  const line = document.createElement('div');
  line.className = 'card-metric-tile-value';
  const value = document.createElement('strong');
  value.textContent = tile.value;
  value.title = tile.text || tile.value;
  line.append(value);
  if (tile.unit) {
    const unit = document.createElement('small');
    unit.textContent = tile.unit;
    line.append(unit);
  }
  item.append(label, line);
  return item;
}

function buildScaleMeter(meter) {
  const item = document.createElement('div');
  item.className = 'card-scale-meter';
  item.dataset.meterKey = meter.key;
  const head = document.createElement('div');
  head.className = 'card-scale-head';
  const label = document.createElement('span');
  label.textContent = meter.label;
  const valueWrap = document.createElement('div');
  valueWrap.className = 'card-scale-value';
  const value = document.createElement('strong');
  value.textContent = meter.text;
  const grade = document.createElement('em');
  grade.className = 'card-scale-grade';
  grade.dataset.grade = GRADE_PALETTE[meter.grade] || meter.grade || 'unknown';
  grade.textContent = meter.gradeLabel;
  valueWrap.append(value, grade);
  head.append(label, valueWrap);

  const bar = document.createElement('div');
  bar.className = 'card-scale-bar' + (meter.bands ? ' card-scale-bands' : ' card-scale-comfort');
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-label', meter.label);
  bar.setAttribute('aria-valuemin', String(meter.min ?? 0));
  bar.setAttribute('aria-valuemax', String(meter.max ?? 100));
  if (meter.value != null) bar.setAttribute('aria-valuenow', String(meter.value));
  bar.setAttribute('aria-valuetext', `${meter.text} · ${meter.gradeLabel}`);
  if (meter.bands) {
    for (const band of meter.bands) {
      const segment = document.createElement('i');
      segment.className = 'card-scale-band';
      segment.dataset.tone = band.tone;
      segment.style.width = band.width + '%';
      bar.append(segment);
    }
  } else if (meter.band) {
    const comfort = document.createElement('i');
    comfort.className = 'card-scale-comfort-band';
    comfort.style.left = meter.band.from + '%';
    comfort.style.width = (meter.band.to - meter.band.from) + '%';
    bar.append(comfort);
  }
  const marker = document.createElement('b');
  marker.className = 'card-scale-marker';
  marker.style.left = (meter.ratio * 100).toFixed(2) + '%';
  bar.append(marker);

  const caption = document.createElement('p');
  caption.className = 'card-scale-caption';
  caption.textContent = meter.caption;
  item.append(head, bar, caption);
  return item;
}

function buildFilterItem(item) {
  const row = document.createElement('div');
  row.className = 'card-filter-item';
  row.dataset.filterKey = item.key;
  row.dataset.level = item.level;
  const head = document.createElement('div');
  head.className = 'card-filter-head';
  const label = document.createElement('span');
  label.textContent = item.label;
  const right = document.createElement('div');
  right.className = 'card-filter-value';
  const value = document.createElement('strong');
  value.textContent = item.text;
  const level = document.createElement('em');
  level.textContent = item.levelLabel;
  right.append(value, level);
  head.append(label, right);

  const track = document.createElement('div');
  track.className = 'card-filter-track';
  track.setAttribute('role', 'meter');
  track.setAttribute('aria-label', item.label + '剩余寿命');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  if (item.value != null) {
    track.setAttribute('aria-valuenow', String(item.value));
    track.setAttribute('aria-valuetext', item.text);
  }
  const fill = document.createElement('i');
  fill.style.width = (item.percent ?? 0) + '%';
  track.append(fill);
  row.append(head, track);
  return row;
}

function buildFilterSection(view) {
  const section = document.createElement('section');
  section.className = 'card-metric-section card-metric-filter-section';
  const head = document.createElement('div');
  head.className = 'card-metric-section-head';
  const title = document.createElement('span');
  // Robot vacuums track brush / filter lives, not purifier cartridges.
  title.textContent = view.spec.consumablesLabel || '滤芯寿命';
  const summary = document.createElement('small');
  const lowest = view.filters.filter(item => item.value != null).sort((a, b) => a.value - b.value)[0];
  summary.textContent = lowest ? `最低 ${lowest.numberText}%` : view.filters.length ? `${view.filters.length} 项已绑定` : '';
  head.append(title, summary);
  section.append(head);
  if (view.filters.length) {
    const list = document.createElement('div');
    list.className = 'card-metric-filters';
    list.append(...view.filters.map(buildFilterItem));
    section.append(list);
  } else if (view.spec.auxiliary) {
    const hint = document.createElement('p');
    hint.className = 'card-meter-hint';
    const consumablesLabel = view.spec.consumablesLabel || '滤芯寿命';
    hint.textContent = `尚未绑定${consumablesLabel}传感器。进入编辑模式，在「${view.spec.bindingLabel || '耗材绑定'}」中为各项耗材选择剩余寿命传感器；主电源与常用控制不受影响。`;
    section.append(hint);
  }
  return section;
}

function buildComparison(group) {
  const section = document.createElement('section');
  section.className = 'card-comparison';
  section.dataset.comparisonKey = group.key;
  const title = document.createElement('h4');
  title.textContent = group.title;
  section.append(title);
  for (const item of group.items) {
    const row = document.createElement('div');
    row.className = 'card-comparison-row';
    row.dataset.metricKey = item.key;
    const label = document.createElement('span');
    label.textContent = item.label;
    const track = document.createElement('div');
    track.className = 'card-comparison-track';
    track.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i');
    fill.style.width = (item.ratio * 100).toFixed(2) + '%';
    track.append(fill);
    const value = document.createElement('strong');
    value.textContent = item.text;
    row.append(label, track, value);
    section.append(row);
  }
  return section;
}

function buildGasHistory(records) {
  const wrap = document.createElement('div');
  wrap.className = 'card-meter-history';
  const caption = document.createElement('p');
  caption.textContent = '历史账单';
  wrap.append(caption);
  const scroller = document.createElement('div');
  scroller.className = 'card-meter-table-wrap';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  head.innerHTML = '<tr><th>月份</th><th>用气量</th><th>金额</th><th>状态</th></tr>';
  const body = document.createElement('tbody');
  for (const record of records) {
    const row = document.createElement('tr');
    for (const text of [record.month,
      record.usage == null ? '—' : `${formatMetricNumber(record.usage)} ${record.usageUnit || 'm³'}`,
      record.amount == null ? '—' : '¥' + formatMetricNumber(record.amount),
      record.statusLabel]) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    if (record.status && /unpaid|pending|overdue|partial/i.test(record.status)) row.classList.add('unpaid');
    body.append(row);
  }
  table.append(head, body);
  scroller.append(table);
  wrap.append(scroller);
  return wrap;
}

// A state event can rebuild the whole card while a service call is pending.
// Serialize by bound control entity, independent of the device's main binding.
const pendingMetricSwitches = new Map();

function buildMetricControl(control, reading, dev, client) {
  const row = document.createElement('div');
  row.className = 'card-meter-control';
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.metricControl = control.key;
  const { entityId } = reading;
  const domain = entityId?.slice(0, entityId.indexOf('.')) || '';
  const momentary = !!reading.role?.momentary || !['switch', 'input_boolean'].includes(domain);
  const supported = ['switch', 'input_boolean', 'button', 'script'].includes(domain);
  function liveState() {
    if (state.editMode || state.showAllFloors || state.suppressHaWrite || !haOnline(client.ha) ||
        !(client.isCurrentSelection?.() ?? client.isCurrent?.())) return null;
    const device = state.devices.find(item => item.id === dev.id);
    if (!supported || metricBindingsOf(device)[control.key] !== entityId) return null;
    const entity = client.ha.getState(entityId);
    if (entity?.entity_id !== entityId) return null;
    if (momentary) return ['unknown', 'unavailable'].includes(entity.state) ? null : entity.state;
    return ['on', 'off'].includes(entity.state) ? entity.state : null;
  }
  let displayed;
  function sync() {
    displayed = liveState();
    const pending = pendingMetricSwitches.get(entityId);
    const on = !momentary && displayed === 'on';
    button.textContent = on ? (control.onLabel || control.label) : control.label;
    button.disabled = !displayed || !!pending;
    button.setAttribute('aria-label', momentary ? control.label + '，点击触发'
      : control.label + (on ? '，点击停止' : '，点击开始'));
    if (pending) {
      button.setAttribute('aria-busy', 'true');
      pending.then(() => { if (button.isConnected) sync(); });
    } else button.removeAttribute('aria-busy');
  }
  sync();
  button.addEventListener('click', () => {
    if (button.disabled || pendingMetricSwitches.has(entityId)) return;
    const expected = displayed;
    if (!expected || !button.closest('#device-card-dialog[open]') || liveState() !== expected) return sync();
    const call = momentary
      ? { domain: domain === 'button' ? 'button' : 'script', service: domain === 'button' ? 'press' : 'turn_on' }
      : { domain, service: expected === 'on' ? 'turn_off' : 'turn_on' };
    const pending = Promise.resolve().then(async () => {
      if (!button.closest('#device-card-dialog[open]') || liveState() !== expected) return;
      try {
        await client.ha.callService(call.domain, call.service, {}, { entity_id: entityId });
      } catch (error) {
        if (liveState()) toast('HA 控制失败：' + (error?.message || error), 'warn');
      }
    }).finally(() => pendingMetricSwitches.delete(entityId));
    pendingMetricSwitches.set(entityId, pending);
    sync();
  });
  row.append(button);
  return row;
}

function renderMetricCard(layout, dev, view, client) {
  const hero = layout.querySelector('.device-card-visual');
  const readouts = layout.querySelector('.card-readouts');
  const body = layout.querySelector('.card-metric-body');
  byId('sensor-row').style.display = 'none';
  readouts.replaceChildren();
  body.replaceChildren();
  if (!view || (view.boundCount && !haOnline(client.ha))) {
    body.hidden = true;
    hero.querySelector('.card-meter-grade')?.remove();
    return;
  }
  body.hidden = false;
  let chip = hero.querySelector('.card-meter-grade');
  if (view.grade) {
    if (!chip) {
      chip = document.createElement('span');
      chip.className = 'card-meter-grade';
      hero.append(chip);
    }
    chip.dataset.grade = GRADE_PALETTE[view.grade.id] || 'unknown';
    chip.textContent = view.spec.auxiliary
      ? (view.spec.consumablesLabel || '滤芯') + ' ' + view.grade.label
      : view.spec.shortTitle + ' ' + view.grade.label;
    chip.title = view.grade.basis ? '评级依据：' + view.grade.basis : '绑定读数后给出评级';
  } else chip?.remove();

  const nodes = [];
  if (view.spec.auxiliary) {
    if (view.spec.slots?.includes('filter')) nodes.push(buildFilterSection(view));
    if (view.metaRows.length) {
      const meta = document.createElement('div');
      meta.className = 'card-metric-meta';
      meta.append(...view.metaRows.map(buildMeterRow));
      nodes.push(meta);
    }
    for (const control of view.spec.controls || []) {
      const reading = view.readings?.[control.key];
      if (!reading || reading.status === 'unbound' || reading.status === 'missing') continue;
      nodes.push(buildMetricControl(control, reading, dev, client));
    }
    if (!view.boundCount && !view.spec.slots?.includes('filter')) {
      const hint = document.createElement('p');
      hint.className = 'card-meter-hint';
      hint.textContent = `尚未绑定附加实体。进入编辑模式，在「${view.spec.bindingLabel || '耗材绑定'}」中选择 HA 实体。`;
      nodes.push(hint);
    }
  } else {
    if (view.tiles.length) {
      const tiles = document.createElement('div');
      tiles.className = 'card-metric-tiles';
      tiles.append(...view.tiles.map(buildMetricTile));
      nodes.push(tiles);
    }
    if (view.meters.length) {
      const meters = document.createElement('div');
      meters.className = 'card-metric-meters';
      meters.append(...view.meters.map(buildScaleMeter));
      nodes.push(meters);
    }
    if (view.filters.length) nodes.push(buildFilterSection(view));
    if (view.comparisons.length) {
      const comparisons = document.createElement('div');
      comparisons.className = 'card-metric-comparisons';
      comparisons.append(...view.comparisons.map(buildComparison));
      nodes.push(comparisons);
    }
    if (view.metaRows.length) {
      const meta = document.createElement('div');
      meta.className = 'card-metric-meta';
      meta.append(...view.metaRows.map(buildMeterRow));
      nodes.push(meta);
    }
    for (const control of view.spec.controls || []) {
      const reading = view.readings?.[control.key];
      if (!reading || reading.status === 'unbound' || reading.status === 'missing') continue;
      nodes.push(buildMetricControl(control, reading, dev, client));
    }
    if (view.tiers?.length) {
      const tiers = document.createElement('div');
      tiers.className = 'card-meter-tiers';
      const caption = document.createElement('p');
      caption.textContent = '阶梯价格';
      tiers.append(caption, ...view.tiers.map(line => {
        const item = document.createElement('p');
        item.className = 'card-meter-tier-line';
        item.textContent = line;
        return item;
      }));
      nodes.push(tiers);
    }
    if (view.history?.length) nodes.push(buildGasHistory(view.history));
    if (!view.boundCount) {
      const hint = document.createElement('p');
      hint.className = 'card-meter-hint';
      hint.textContent = '尚未绑定指标实体。进入编辑模式，在「计量绑定」中为每个指标选择 HA 实体。';
      nodes.push(hint);
    }
  }
  body.append(...nodes);
  body.hidden = !nodes.length;
}

export function renderDeviceCard(panel, dev, caps, enabled, client) {
  const layout = panel.querySelector('.card-layout') || installCard(panel);
  const find = selector => layout.querySelector(selector);
  const entity = client.ha.getState(dev.entityId);
  const attrs = entity?.attributes || emptyAttributes;
  const hero = find('.device-card-visual');
  const kind = variant(dev, caps);
  const spec = metricSpecFor(dev);
  // A live reading or an independent control can outlive the primary entity.
  // "enabled" still only authorizes the classic controls (power, fan speed…).
  const meter = spec && !spec.auxiliary && dev.metricView;
  const bound = meter ? meter.boundCount > 0 : !!dev.entityId;
  const available = meter
    ? haOnline(client.ha) && Object.values(meter.readings).some(r => r.entity && r.status !== 'offline')
    : enabled;
  const details = find('.card-extra');
  if (panel.dataset.cardId !== dev.id || panel.dataset.cardKind !== kind || panel.dataset.cardEntity !== (dev.entityId || '')) {
    find('.card-camera-feed')?.remove();
    find('.card-meter-grade')?.remove();
    panel.dataset.cardId = dev.id;
    panel.dataset.cardEntity = dev.entityId || '';
    panel.dataset.cardKind = kind;
    panel.dataset.cardType = dev.type;
    hero.querySelector('.card-art').innerHTML = deviceArt(kind, panel.id);
    details.open = false;
    layout.parentElement.scrollTop = 0;
  }
  const level = bounded(dev.brightness);
  const action = dev.on && (dev.type === 'climate' ? climateActivity(dev.hvacMode, dev.hvacAction) : true);
  const heating = kind === 'thermostat' || action === 'heat' || dev.hvacMode === 'heat';
  const blind = kind === 'cover' && (dev.deviceClass === 'blind' || caps.tiltPosition || caps.tiltOpen || /百叶/.test(dev.name));
  panel.toggleAttribute('data-blind', blind);
  panel.toggleAttribute('data-heating', heating);
  panel.style.setProperty('--card-accent', !available ? '#92a7c2' : heating ? '#ffb97a' : 'var(--mint)');
  panel.style.setProperty('--lamp-glow', dev.on ? '1' : '0');
  const opening = caps.position || Number.isFinite(attrs.current_position) ? level / 100 : Number(!!dev.on);
  panel.style.setProperty('--opening', opening);
  panel.style.setProperty('--slat-height', 1 - bounded(attrs.current_tilt_position) / 120);
  panel.style.setProperty('--fan-period', (3 - level * .025) + 's');
  panel.style.setProperty('--fan-spin', attrs.direction === 'reverse' ? 'reverse' : 'normal');
  panel.dataset.energized = String(!!action && enabled);
  panel.dataset.available = String(available);
  panel.dataset.connection = !bound ? 'local' : available ? 'online' : 'offline';
  if (meter) setText(byId('device-availability'), !bound ? '未绑定' : available ? '已连接' : '离线');

  const [value, caption] = description(dev, caps, kind, attrs);
  const title = kind === 'rollerBlind' ? '卷帘控制' : blind ? '百叶控制' : kind === 'thermostat' ? (isFloorHeater(dev, caps.hvacModes) ? '地暖温控' : '温度调节')
    : kind === 'camera' && isDoorbell(dev, attrs) ? '可视门铃'
    : dev.entityId?.startsWith('script.') ? '脚本控制' : titles[kind] || titles[dev.type];
  setText(find('.card-heading h3'), title);
  const status = find('.card-state');
  const moving = dev.type === 'cover' && ({ opening: '打开中', closing: '关闭中' })[entity?.state];
  status.hidden = caps.readOnly || dev.type === 'scene';
  const unavailable = meter && caps.power ? '电源离线' : '不可用';
  setText(status, !enabled ? unavailable : moving || (dev.type === 'cover' ? (dev.on ? '已打开' : '已关闭') : dev.on ? '已开启' : '已关闭'));
  hero.hidden = (dev.type === 'light' && (caps.brightness || caps.kelvin)) ||
    (dev.type === 'climate' && (caps.temperature || caps.temperatureRange));
  setText(find('.card-metric strong'), available ? String(value) : bound ? '离线' : '未绑定');
  setText(find('.card-metric span'), available ? caption : bound ? '当前设备不可用' : '请在编辑模式中绑定设备');
  if (caps.readOnly) {
    setText(byId('sensor-row').firstElementChild, enabled ? caption : '上次读数');
    if (dev.type === 'binary_sensor') setText(byId('sensor-value'), value);
  }
  renderControlTracks(panel, dev, caps);
  if (dev.type === 'climate' || caps.waterHeater) syncStepper(panel, caps, enabled);
  const submit = (key, value) => submitCard(panel, dev, client, key, value);
  const root = find('.light-card');
  const lightDetails = find('.light-card-details');
  if (dev.type === 'light') {
    renderLightCard({ root, column: find('.light-color-column'), modes: find('.light-color-modes'),
      details: lightDetails, dev, attrs, caps, enabled, submit: data => submit('light', data) });
  } else clearLightCard(root);
  renderCardFields(panel, dev, caps, attrs, enabled, submit);
  // Only strip residue from other device kinds; renderCardFields and build()
  // own the rails, readouts and extra fields for everything else.
  if (spec) renderMetricCard(layout, dev, dev.metricView, client);
  else {
    const metricBody = find('.card-metric-body');
    metricBody.hidden = true;
    metricBody.replaceChildren();
    if (dev.type === 'camera') renderCameraCard(layout, dev, entity, client.ha);
  }
  details.hidden = lightDetails.hidden && !find('.card-extra-fields').childElementCount;
}
