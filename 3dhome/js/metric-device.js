/**
 * Dedicated metric models (electricity bill, gas bill, air quality, gas safety,
 * thermo-hygrometer combo and water purifier) bind multiple HA readings through
 * per-role `device.metricBindings`. Fan-bound models (air purifier and exhaust /
 * fresh-air fan) are auxiliary specs: they keep the classic `fan` entityId for
 * power and speed and only attach filter 1-3 life sensors via metricBindings.
 * All parsing degrades safely when entities or attributes are missing.
 */
import { deviceModel } from './device-presentation.js';

const currencyRole = (key, label) => ({ key, label, format: 'currency', unit: '元' });
const readingRole = (key, label, unit = '') => ({ key, label, unit });
// Filter slots follow the Midea filter/life/maxlife numbering; only bound
// slots render, so a two-filter machine never shows empty slots.
const filterRole = (n, label) => ({ key: `filter${n}`, label: label || `滤芯 ${n}`, unit: '%', slot: 'filter' });
// Consumable lives share the filter slot machinery (percent bars, caution and
// alarm thresholds); only the wording differs. Robot vacuums call them 主刷 /
// 边刷 / 滤网 instead of 滤芯.
const consumableRole = (n, label) => filterRole(n, label);
const switchRole = (key, label, control = false) => ({ key, label, unit: '', raw: true,
  domains: Object.freeze(['switch']), ...(control && { control }) });
const binaryRole = (key, label) => ({ key, label, unit: '', raw: true, domains: Object.freeze(['binary_sensor']) });
// Momentary buttons (e.g. a voice assistant's one-shot wake trigger) have no
// on/off state to mirror: the card offers a trigger button instead of a toggle.
const buttonRole = (key, label) => ({ key, label, unit: '', raw: true, momentary: true,
  domains: Object.freeze(['button']), control: true });
const selectRole = (key, label) => ({ key, label, unit: '', raw: true,
  domains: Object.freeze(['select', 'sensor']) });

export const METRIC_DEVICE_SPECS = Object.freeze({
  'electricity-meter': Object.freeze({
    id: 'electricity-meter',
    modelId: 'electricity-meter-white',
    shortTitle: '电费',
    cardTitle: '电力账单',
    primary: Object.freeze(['balance', 'monthCost']),
    compact: Object.freeze(['monthCost', 'monthUsage', 'yearCost', 'yearUsage']),
    roles: Object.freeze([
      currencyRole('balance', '账户余额'),
      currencyRole('monthCost', '本月电费'),
      readingRole('monthUsage', '当月用电', 'kWh'),
      currencyRole('yearCost', '年度电费'),
      readingRole('yearUsage', '年度用电', 'kWh'),
    ]),
  }),
  'gas-meter': Object.freeze({
    id: 'gas-meter',
    modelId: 'gas-meter-white',
    shortTitle: '燃气费',
    cardTitle: '燃气账单',
    attributes: true, // readings are parsed from the bound entity's attributes
    primary: Object.freeze(['main']),
    compact: Object.freeze([]),
    roles: Object.freeze([readingRole('main', '燃气账单实体')]),
  }),
  'air-quality-monitor': Object.freeze({
    id: 'air-quality-monitor',
    modelId: 'air-quality-monitor-white',
    shortTitle: '空气质量',
    cardTitle: '空气质量',
    graded: 'air',
    primary: Object.freeze(['co2', 'pm25', 'tvoc', 'temperature', 'humidity']),
    compact: Object.freeze(['pm25', 'pm10', 'tvoc']),
    roles: Object.freeze([
      readingRole('co2', 'CO₂', 'ppm'),
      readingRole('pm25', 'PM2.5', 'μg/m³'),
      readingRole('pm10', 'PM10', 'μg/m³'),
      readingRole('tvoc', 'eTVOC'),
      readingRole('temperature', '温度', '°C'),
      readingRole('humidity', '相对湿度', '%'),
      readingRole('noise', '噪音', 'dB'),
      readingRole('battery', '电池', '%'),
    ]),
  }),
  'gas-safety-sensor': Object.freeze({
    id: 'gas-safety-sensor',
    modelId: 'gas-safety-sensor-white',
    shortTitle: '燃气安全',
    cardTitle: '燃气安全',
    graded: 'gas',
    primary: Object.freeze(['concentration', 'status']),
    compact: Object.freeze(['status']),
    roles: Object.freeze([
      readingRole('concentration', '燃气浓度'),
      { key: 'status', label: '工作状态', unit: '', raw: true, domains: Object.freeze(['sensor', 'binary_sensor']) },
    ]),
  }),
  'climate-sensor': Object.freeze({
    id: 'climate-sensor',
    modelId: 'climate-sensor-white',
    shortTitle: '温湿度',
    cardTitle: '温湿度',
    primary: Object.freeze(['temperature', 'humidity']),
    compact: Object.freeze(['humidity']),
    roles: Object.freeze([
      readingRole('temperature', '温度', '°C'),
      readingRole('humidity', '湿度', '%'),
      readingRole('battery', '电池', '%'),
    ]),
  }),
  'water-purifier': Object.freeze({
    id: 'water-purifier',
    modelId: 'water-purifier-white',
    shortTitle: '净水',
    cardTitle: '净水器',
    graded: 'water',
    // The power switch doubles as the classic binding so the panel toggle works.
    binding: Object.freeze(['power']),
    primary: Object.freeze(['outTds', 'inTds', 'filter1', 'filter2', 'filter3', 'filter4', 'filter5', 'consumption']),
    compact: Object.freeze(['inTds', 'alarm']),
    // Filter slots render only when bound; heating is an optional capability.
    slots: Object.freeze(['filter']),
    controls: Object.freeze([
      { key: 'wash', label: '冲洗滤芯', onLabel: '停止冲洗' },
      { key: 'heating', label: '加热', onLabel: '停止加热' },
    ]),
    roles: Object.freeze([
      readingRole('outTds', '出水 TDS', 'ppm'),
      readingRole('inTds', '进水 TDS', 'ppm'),
      readingRole('consumption', '总耗水量', 'L'),
      filterRole(1), filterRole(2), filterRole(3), filterRole(4), filterRole(5),
      binaryRole('alarm', '滤芯报警'),
      binaryRole('outWater', '出水状态'),
      switchRole('power', '电源', true),
      switchRole('wash', '滤芯冲洗', true),
      // Optional heating capability — rows appear only when bound.
      readingRole('hotTemp', '热罐温度', '°C'),
      binaryRole('hotWater', '出热水'),
      switchRole('heating', '加热控制', true),
    ]),
  }),
  // Fan-bound appliances keep their classic fan entityId for power/speed and
  // only attach independent filter life sensors through metricBindings.
  'air-purifier': Object.freeze({
    id: 'air-purifier',
    modelId: 'air-purifier-white',
    shortTitle: '净化器',
    cardTitle: '空气净化器',
    auxiliary: true,
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    slots: Object.freeze(['filter']),
    roles: Object.freeze([filterRole(1), filterRole(2), filterRole(3)]),
  }),
  'exhaust-fan': Object.freeze({
    id: 'exhaust-fan',
    modelId: 'exhaust-fan-white',
    shortTitle: '新风换气',
    cardTitle: '新风 / 换气扇',
    auxiliary: true,
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    slots: Object.freeze(['filter']),
    roles: Object.freeze([filterRole(1), filterRole(2), filterRole(3)]),
  }),
  // Robot vacuums keep their classic vacuum entityId for start / pause and fan
  // speed; consumable lives (main brush, side brush, HEPA) attach separately.
  'robot-vacuum': Object.freeze({
    id: 'robot-vacuum',
    modelId: 'robot-vacuum-white',
    shortTitle: '扫地机',
    cardTitle: '扫地机器人',
    auxiliary: true,
    consumablesLabel: '耗材寿命',
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    slots: Object.freeze(['filter']),
    roles: Object.freeze([consumableRole(1, '主刷'), consumableRole(2, '边刷'), consumableRole(3, '滤网')]),
  }),
  // Speakers bind the media_player domain for power, volume and mute; the top
  // halo reads an independent light-effect switch when one is bound, falling
  // back to the media playback state. Wake is a one-shot button entity.
  'smart-speaker': Object.freeze({
    id: 'smart-speaker',
    modelId: 'smart-speaker-white',
    shortTitle: '智能音箱',
    cardTitle: '智能音箱',
    auxiliary: true,
    bindingLabel: '附加绑定',
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    controls: Object.freeze([{ key: 'wake', label: '单次唤醒' }]),
    roles: Object.freeze([
      switchRole('lightEffect', '光效开关', true),
      buttonRole('wake', '单次唤醒'),
      readingRole('volume', '音量', '%'),
    ]),
  }),
  'monitor-tv': Object.freeze({
    id: 'monitor-tv',
    modelId: 'monitor-tv-white',
    shortTitle: '显示器/电视',
    cardTitle: '显示器/电视',
    auxiliary: true,
    bindingLabel: '附加绑定',
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    controls: Object.freeze([{ key: 'ambientLight', label: '氛围灯效', onLabel: '关闭灯效' }]),
    roles: Object.freeze([
      selectRole('inputSource', '输入源'),
      switchRole('ambientLight', '氛围灯效', true),
    ]),
  }),
  // Coffee makers bind their main power to a switch entity; water/bean levels,
  // brewing, cartridge life and descaling alarms attach as separate roles.
  'coffee-machine': Object.freeze({
    id: 'coffee-machine',
    modelId: 'coffee-machine-white',
    shortTitle: '咖啡机',
    cardTitle: '咖啡机',
    auxiliary: true,
    bindingLabel: '耗材与状态绑定',
    consumablesLabel: '耗材余量',
    primary: Object.freeze([]),
    compact: Object.freeze([]),
    slots: Object.freeze(['filter']),
    controls: Object.freeze([{ key: 'brew', label: '冲泡', onLabel: '停止冲泡' }]),
    roles: Object.freeze([
      switchRole('brew', '冲泡', true),
      readingRole('water', '水箱', '%'),
      readingRole('beans', '豆仓', '%'),
      filterRole(1, '滤芯'),
      binaryRole('descale', '除垢提醒'),
    ]),
  }),
});

export function metricSpecFor(device) {
  const group = deviceModel(device?.modelId)?.groupId;
  return METRIC_DEVICE_SPECS[group] || null;
}
export const isMetricDevice = device => !!metricSpecFor(device);

/** Keep only known roles with a plausible entity id, whatever the source. */
export function metricBindingsOf(device) {
  const spec = metricSpecFor(device), source = device?.metricBindings;
  if (!spec || !source || typeof source !== 'object' || Array.isArray(source)) return {};
  const bindings = {};
  for (const role of spec.roles) {
    const entityId = source[role.key];
    if (typeof entityId !== 'string') continue;
    const id = entityId.trim();
    const domain = id.slice(0, id.indexOf('.'));
    if (!id.includes('.') || !(role.domains || ['sensor']).includes(domain)) continue;
    bindings[role.key] = id;
  }
  return bindings;
}

export function metricBoundEntities(device) {
  return Object.values(metricBindingsOf(device));
}

/** Display/connection only. An independent reading or switch is not a power target. */
export function hasHaBinding(device) {
  if (device?.entityId || device?.roleEntityIds?.length) return true;
  if (!device?.metricBindings) return false;
  const spec = metricSpecFor(device);
  // Auxiliary filter sensors don't change a local fan's own connection state.
  if (!spec || spec.auxiliary) return false;
  return device.metricView?.spec === spec ? device.metricView.boundCount > 0 : metricBoundEntities(device).length > 0;
}

/** The primary binding doubles as the device's classic single entity id. */
export function primaryEntityId(device) {
  const spec = metricSpecFor(device);
  if (!spec || spec.auxiliary) return device?.entityId || null;
  const bindings = metricBindingsOf(device);
  for (const key of spec.binding || spec.primary) if (bindings[key]) return bindings[key];
  // Explicit control roles are exclusive. A wash/heating switch or a TDS
  // reading must never become the target of a generic or batch power action.
  if (spec.binding) return null;
  return spec.roles.map(role => bindings[role.key]).find(Boolean) || null;
}

export function metricTouchesEntity(device, entityId) {
  return !!entityId && metricBoundEntities(device).includes(entityId);
}

// ---------------------------------------------------------------------------
// Reading helpers
// ---------------------------------------------------------------------------

const BAD_STATES = new Set(['unavailable', 'unknown', 'none', 'no_value', '']);
const numberOrNone = value => {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Two decimals at most, without trailing zeros: 460.71, 353.4, 7917.74. */
export function formatMetricNumber(value) {
  if (!Number.isFinite(value)) return null;
  return String(Math.round(value * 100) / 100);
}
const currencyText = value => {
  const text = formatMetricNumber(value);
  return text == null ? '—' : '¥' + text;
};

// Some roles (a gas detector's work-state entity) carry words, not numbers.
const ROLE_STATE_LABELS = {
  status: { normal: '正常', on: '开启', ok: '正常', alarm: '警报', alert: '警报', warning: '注意',
    fault: '故障', error: '故障', problem: '异常', off: '关闭', idle: '待机', online: '在线' },
  alarm: { on: '报警', off: '正常', '1': '报警', open: '报警' },
  outWater: { on: '出水中', off: '未出水' },
  hotWater: { on: '出热水', off: '未出热水' },
  power: { on: '开启', off: '关闭' },
  wash: { on: '冲洗中', off: '停止' },
  heating: { on: '加热中', off: '停止' },
  brew: { on: '冲泡中', off: '停止' },
  descale: { on: '需除垢', off: '正常' },
};
function stateLabel(role, reading) {
  const state = String(reading.entity.state).trim();
  const key = state.toLowerCase();
  // A gas detector asserts its alarm with "on"; it isn't a power switch.
  if (role.key === 'status' && reading.entityId.startsWith('binary_sensor.') && (key === 'on' || key === 'off')) {
    const kind = reading.entity.attributes?.device_class;
    if (kind === 'gas') return key === 'on' ? '警报' : '未报警';
    if (kind === 'problem') return key === 'on' ? '故障' : '无故障';
    return key === 'on' ? '已触发' : '未触发';
  }
  return ROLE_STATE_LABELS[role.key]?.[key] || state;
}

const normalizedUnit = unit => String(unit ?? '').normalize('NFKC').replace(/\s/g, '').toLowerCase();

// Preserve legacy sensors with no unit, but never apply a ppm, particulate or
// percentage scale to an explicitly different physical quantity.
function matchesReadingUnit(role, unit) {
  const key = normalizedUnit(unit);
  if (!key) return true;
  if (role.key === 'co2') return key === 'ppm';
  if (role.key === 'pm25' || role.key === 'pm10') return /^[μu]g\/m\^?3$/.test(key);
  if (role.slot === 'filter' || role.key === 'humidity') return key === '%';
  return true;
}

function entityReading(getState, entityId) {
  if (!entityId) return { status: 'unbound' };
  const entity = getState?.(entityId);
  if (!entity) return { status: 'missing', entityId };
  if (BAD_STATES.has(String(entity.state ?? '').trim().toLowerCase())) {
    return { status: 'offline', entityId, entity };
  }
  const value = numberOrNone(entity.state);
  if (value == null) return { status: 'unreadable', entityId, entity, raw: String(entity.state) };
  return { status: 'ok', entityId, entity, value, unit: entity.attributes?.unit_of_measurement || '' };
}

function roleReading(spec, bindings, getState, key) {
  const role = spec.roles.find(item => item.key === key);
  const reading = entityReading(getState, bindings[key]);
  if (!role) return reading;
  if (role.raw) {
    if (reading.status !== 'offline' && reading.status !== 'missing' && reading.status !== 'unbound') {
      return { ...reading, status: 'ok', role, value: null, text: stateLabel(role, reading) };
    }
    return { ...reading, role };
  }
  if (reading.status === 'ok') {
    if (!matchesReadingUnit(role, reading.unit)) return { ...reading, role, status: 'unitMismatch', value: null };
    const unit = role.format === 'currency' ? '元' : reading.unit || role.unit || '';
    return { ...reading, role, unit,
      text: role.format === 'currency' ? currencyText(reading.value)
        : formatMetricNumber(reading.value) + (unit ? ' ' + unit : '') };
  }
  return { ...reading, role };
}

const roleStatusText = { unbound: '未绑定', missing: '未连接', offline: '离线', unreadable: '无读数', unitMismatch: '单位不符' };

// ---------------------------------------------------------------------------
// Air quality grading — thresholds gathered here so they stay adjustable.
// ---------------------------------------------------------------------------

export const AIR_QUALITY_THRESHOLDS = Object.freeze({
  co2: Object.freeze([{ max: 800, grade: 'good' }, { max: 1200, grade: 'fair' }, { max: 2000, grade: 'caution' }]),
  pm25: Object.freeze([{ max: 15, grade: 'good' }, { max: 35, grade: 'fair' }, { max: 75, grade: 'caution' }]),
});
export const AIR_QUALITY_GRADE_LABELS = Object.freeze({ good: '优', fair: '良', caution: '注意', poor: '差', unknown: '未知' });
const GRADE_RANK = { good: 0, fair: 1, caution: 2, poor: 3 };

/** Worst of the available yardsticks; never guesses from missing values. */
export function airQualityGrade(samples) {
  const used = [];
  for (const key of ['co2', 'pm25']) {
    const value = numberOrNone(samples?.[key]);
    if (value == null) continue;
    const rule = AIR_QUALITY_THRESHOLDS[key].find(step => value <= step.max);
    used.push({ key, value, grade: rule ? rule.grade : 'poor' });
  }
  if (!used.length) return { id: 'unknown', label: AIR_QUALITY_GRADE_LABELS.unknown, basis: '' };
  const worst = used.reduce((left, right) => GRADE_RANK[right.grade] > GRADE_RANK[left.grade] ? right : left);
  return {
    id: worst.grade,
    label: AIR_QUALITY_GRADE_LABELS[worst.grade],
    basis: used.map(item => ({ co2: 'CO₂', pm25: 'PM2.5' })[item.key] + ' ' + formatMetricNumber(item.value)).join(' · '),
  };
}

// ---------------------------------------------------------------------------
// Gas bill attribute parsing
// ---------------------------------------------------------------------------

const GAS_STATUS_LABELS = {
  paid: '已缴', settled: '已缴', finish: '已缴', done: '已缴',
  unpaid: '未缴', pending: '待缴', partial: '部分缴纳', overdue: '逾期',
};

export function monthKeyOf(value) {
  const match = /^(\d{4})[-/.](\d{1,2})/.exec(String(value ?? '').trim());
  return match ? `${match[1]}-${String(Number(match[2])).padStart(2, '0')}` : null;
}
export function currentMonthKey(today = new Date()) {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

function gasRecordRow(record) {
  const usage = numberOrNone(record?.usage);
  const amount = numberOrNone(record?.amount);
  const status = String(record?.status ?? '').trim();
  return {
    month: monthKeyOf(record?.month) || String(record?.month ?? ''),
    usage: usage == null ? null : usage,
    usageUnit: String(record?.usage_unit || 'm³'),
    amount: amount == null ? null : amount,
    status,
    statusLabel: GAS_STATUS_LABELS[status.toLowerCase()] || status || '—',
  };
}

function tierLine(item) {
  if (item == null) return '';
  if (typeof item !== 'object') return String(item);
  const name = item.name || item.tier || item.level || item.title;
  const price = numberOrNone(item.price ?? item.price_per_unit ?? item.unit_price ?? item.fee ?? item.price_per_volume);
  const range = item.range ?? item.volume ?? item.usage ?? item.description;
  return [name != null ? String(name) : '', range != null ? String(range) : '',
    price == null ? '' : `¥${formatMetricNumber(price)}`].filter(Boolean).join(' · ');
}

/**
 * Parse one gas billing entity. `today` is injectable for deterministic tests.
 * Every attribute is optional; an entity with only a state still renders.
 */
export function parseGasEntity(entity, today = new Date()) {
  const attributes = entity?.attributes && typeof entity.attributes === 'object' ? entity.attributes : {};
  const stateAmount = numberOrNone(entity?.state) ?? numberOrNone(attributes.amount);
  const records = (Array.isArray(attributes.records) ? attributes.records : [])
    .filter(item => item && typeof item === 'object')
    .map(gasRecordRow)
    .filter(row => row.month)
    .sort((a, b) => b.month.localeCompare(a.month));
  const thisMonth = currentMonthKey(today);
  const current = records.find(row => row.month === thisMonth) || null;
  const latest = current || records.find(row => row.month < thisMonth) || null;
  const arrears = numberOrNone(attributes.arrears_amount);
  const summary = attributes.summary && typeof attributes.summary === 'object' ? attributes.summary : {};
  const tiers = (Array.isArray(attributes.tier_pricing) ? attributes.tier_pricing : [])
    .map(tierLine).filter(Boolean);
  return {
    stateAmount, records, current, latest, arrears,
    summary: {
      totalAmount: numberOrNone(summary.total_amount),
      totalCount: Number.isFinite(Number(summary.total_count)) ? Number(summary.total_count) : null,
      unpaidAmount: numberOrNone(summary.unpaid_amount),
      unpaidCount: Number.isFinite(Number(summary.unpaid_count)) ? Number(summary.unpaid_count) : null,
    },
    tiers,
  };
}

// ---------------------------------------------------------------------------
// View assembly
// ---------------------------------------------------------------------------

/** Domestic gas alarms trip at a fraction of LEL; thresholds stay editable here. */
export const GAS_SAFETY_THRESHOLDS = Object.freeze({
  lel: { caution: 4, alarm: 8 }, ppm: { caution: 500, alarm: 1000 },
});
export const GAS_SAFETY_GRADE_LABELS = Object.freeze({ normal: '正常', caution: '注意', alarm: '警报', unknown: '未知' });
const GAS_ALARM_STATE = /^(?:(?:gas[ _-]?)?(?:alarm(?:ed)?|alert|leak(?:age)?(?:[ _-]?detected)?|detected|triggered)|(?:燃气|天然气)?(?:报警|警报|泄漏|泄露))[!！]*$/i;
const GAS_READY_STATE = /^(?:normal|ok|online|正常|在线|无故障|未报警)$/i;
const gasGrade = (id, basis = '') => ({ id, label: GAS_SAFETY_GRADE_LABELS[id], basis });

/** Grade from the concentration reading and/or the raw work-state entity. */
export function gasSafetyGrade(concentration, statusText) {
  const state = typeof statusText === 'string' ? statusText.trim() : '';
  if (GAS_ALARM_STATE.test(state)) return gasGrade('alarm', '工作状态报警');
  const value = numberOrNone(concentration?.value);
  const unit = normalizedUnit(concentration?.unit);
  const thresholds = unit === '%lel' || unit === 'lel%' ? GAS_SAFETY_THRESHOLDS.lel
    : unit === 'ppm' ? GAS_SAFETY_THRESHOLDS.ppm : null;
  const valid = thresholds && value != null && value >= 0;
  const basis = valid ? `${formatMetricNumber(value)} ${concentration.unit}` : '';
  // Alarms from either source win. Only give an all-clear with a valid unit
  // and a healthy status (if one was bound).
  if (valid && value >= thresholds.alarm) return gasGrade('alarm', basis);
  if (/^(?:warning|注意|预警)$/i.test(state)) return gasGrade('caution', '工作状态预警');
  if (!valid) return gasGrade('unknown');
  if (value >= thresholds.caution) return gasGrade('caution', basis);
  return state && !GAS_READY_STATE.test(state) ? gasGrade('unknown') : gasGrade('normal', basis);
}

/** Filter wear drives the purifier's status; thresholds stay editable here. */
export const WATER_PURIFIER_THRESHOLDS = Object.freeze({ filterCaution: 20, filterAlarm: 10 });
export const WATER_PURIFIER_GRADE_LABELS = Object.freeze({ normal: '正常', caution: '注意', alarm: '更换', unknown: '未知' });

function waterPurifierGrade(readings) {
  const alarm = readings.alarm;
  if (alarm && alarm.status !== 'unbound' && alarm.status !== 'missing') {
    if (alarm.status !== 'ok') return { id: 'unknown', label: WATER_PURIFIER_GRADE_LABELS.unknown, basis: '报警状态未知' };
    if (/报警|alarm/i.test(alarm.text)) return { id: 'alarm', label: WATER_PURIFIER_GRADE_LABELS.alarm, basis: '滤芯报警' };
  }
  const filters = Object.entries(readings)
    .filter(([key, reading]) => /^filter\d+$/.test(key) && reading.status === 'ok')
    .map(([key, reading]) => ({ key, value: reading.value }));
  if (!filters.length) return { id: 'unknown', label: WATER_PURIFIER_GRADE_LABELS.unknown, basis: '' };
  const lowest = filters.reduce((left, right) => right.value < left.value ? right : left);
  const grade = lowest.value <= WATER_PURIFIER_THRESHOLDS.filterAlarm ? 'alarm'
    : lowest.value <= WATER_PURIFIER_THRESHOLDS.filterCaution ? 'caution' : 'normal';
  return { id: grade, label: WATER_PURIFIER_GRADE_LABELS[grade],
    basis: `最低 ${lowest.key.replace('filter', '滤芯 ')} ${formatMetricNumber(lowest.value)}%` };
}

// Generic role-driven view: electricity, climate combo, gas safety, purifier.
function rolesView(spec, bindings, getState) {
  const readings = Object.fromEntries(spec.roles.map(role => [role.key, roleReading(spec, bindings, getState, role.key)]));
  const order = spec.primary.concat(spec.compact, spec.roles.map(role => role.key));
  const primaryReading = order.map(key => readings[key]).find(reading => reading?.status === 'ok' && !reading.role.control) || null;
  const primaryKey = primaryReading?.role.key || null;
  const primary = primaryReading ? {
    key: primaryKey, label: primaryReading.role.label, value: primaryReading.value == null ? null : formatMetricNumber(primaryReading.value),
    text: primaryReading.text, unit: primaryReading.unit, currency: primaryReading.role.format === 'currency',
  } : { key: null, label: spec.primary.map(key => spec.roles.find(role => role.key === key).label).join(' / '),
    value: null, text: '—', unit: '', currency: false };
  // Compact rows plus every bound slot, following the spec's role order so
  // cartridges read 1..5 before status rows.
  const aux = spec.roles
    .filter(role => (role.slot || spec.compact.includes(role.key)) && role.key !== primaryKey
      && readings[role.key].status !== 'unbound')
    .map(role => ({ key: role.key, label: role.label,
      text: readings[role.key].status === 'ok' ? readings[role.key].text : '—',
      warn: readings[role.key].status !== 'ok'
        || (role.slot === 'filter' && readings[role.key].value <= WATER_PURIFIER_THRESHOLDS.filterCaution) }));
  const details = spec.roles
    .filter(role => role.key !== primaryKey && !spec.compact.includes(role.key) && !role.slot && !role.control
      && readings[role.key].status !== 'unbound')
    .map(role => {
      const reading = readings[role.key];
      return reading.status === 'ok'
        ? { key: role.key, label: role.label, text: reading.text, unit: reading.unit }
        : { key: role.key, label: role.label, text: roleStatusText[reading.status] || '—', muted: true };
    });
  return { primary, aux, details, history: [], readings };
}

function gasView(spec, bindings, getState) {
  const main = entityReading(getState, bindings.main);
  const bill = main.entity ? parseGasEntity(main.entity) : parseGasEntity(null);
  const primarySource = bill.current && bill.current.amount != null ? bill.current
    : bill.stateAmount != null ? { month: bill.latest?.month || '', amount: bill.stateAmount } : null;
  const primary = primarySource
    ? { label: bill.current && bill.current.amount != null ? '本月燃气费' : '当前金额',
      value: formatMetricNumber(primarySource.amount), text: currencyText(primarySource.amount), unit: '元', currency: true }
    : { label: '本月燃气费', value: null, text: '—', unit: '元', currency: true };
  const aux = [];
  if (bill.current) {
    if (bill.current.usage != null) {
      aux.push({ key: 'usage', label: '本月用气量',
        text: `${formatMetricNumber(bill.current.usage)} ${bill.current.usageUnit || 'm³'}` });
    }
    if (bill.stateAmount != null) aux.push({ key: 'balance', label: '当前金额', text: currencyText(bill.stateAmount) });
  } else if (bill.latest && bill.latest.amount != null) {
    aux.push({ key: 'latest', label: `最近账单 ${bill.latest.month}`,
      text: currencyText(bill.latest.amount) });
  }
  if (bill.arrears != null && bill.arrears > 0) {
    aux.push({ key: 'arrears', label: '欠费', text: currencyText(bill.arrears), warn: true });
  }
  const details = [];
  const { totalAmount, totalCount, unpaidAmount, unpaidCount } = bill.summary;
  if (totalAmount != null || totalCount != null) {
    details.push({ label: '累计账单',
      text: `${totalCount != null ? totalCount + ' 期 · ' : ''}${totalAmount != null ? currencyText(totalAmount) : '—'}` });
  }
  if (unpaidCount != null && unpaidCount > 0) {
    details.push({ label: '未缴账单', text: `${unpaidCount} 期${unpaidAmount != null ? ' · ' + currencyText(unpaidAmount) : ''}`, warn: true });
  } else if (unpaidCount === 0) {
    details.push({ label: '未缴账单', text: '无' });
  }
  if (bill.records.length) {
    const months = new Set(bill.records.map(row => row.month.substring(0, 4)));
    details.push({ label: '历史记录', text: `${bill.records.length} 个月（${[...months].sort().join('、')}）` });
  }
  return { primary, aux, details, history: bill.records.slice(0, 12), tiers: bill.tiers, readings: { main } };
}

function airView(spec, bindings, getState) {
  const readings = Object.fromEntries(spec.roles.map(role => [role.key, roleReading(spec, bindings, getState, role.key)]));
  const grade = airQualityGrade({
    co2: readings.co2.status === 'ok' ? readings.co2.value : null,
    pm25: readings.pm25.status === 'ok' ? readings.pm25.value : null,
  });
  const primaryReading = spec.primary.concat(spec.compact, 'noise', 'battery', 'pm10')
    .map(key => readings[key]).find(reading => reading?.status === 'ok') || null;
  const primary = primaryReading ? {
    label: primaryReading.role.label, value: formatMetricNumber(primaryReading.value),
    text: primaryReading.text, unit: primaryReading.unit, currency: false,
  } : { label: '环境读数', value: null, text: '—', unit: '', currency: false };
  const aux = spec.compact.filter(key => readings[key].status !== 'unbound')
    .map(key => ({ key, label: readings[key].role.label,
      text: readings[key].status === 'ok' ? readings[key].text : '—', warn: readings[key].status !== 'ok' }));
  const details = spec.roles
    .filter(role => !spec.compact.includes(role.key) && role.key !== 'co2')
    .map(role => {
      const reading = readings[role.key];
      if (reading.status === 'ok') return { label: role.label, text: reading.text, unit: reading.unit };
      return { label: role.label, text: roleStatusText[reading.status] || '—', muted: true };
    });
  return { primary, aux, details, history: [], grade, readings };
}

// ---------------------------------------------------------------------------
// Rich card view sections (visible tiles, scale bars, comparisons, filters)
// ---------------------------------------------------------------------------

export const HUMIDITY_COMFORT_RANGE = Object.freeze([40, 60]);
const AIR_SCALE_MAX = Object.freeze({ co2: 2500, pm25: 100 });
const FILTER_LEVEL_LABELS = Object.freeze({ normal: '正常', caution: '注意', alarm: '建议更换', unknown: '未知' });

const boundedRatio = value => Math.min(1, Math.max(0, value));
const boundRoles = (spec, view) => spec.roles.filter(role => view.readings[role.key]?.status !== 'unbound');

function tileFromReading(reading, extra = {}) {
  const role = reading.role;
  if (reading.status !== 'ok') {
    return { key: role.key, label: role.label, value: roleStatusText[reading.status] || '—', unit: '',
      text: roleStatusText[reading.status] || '—', muted: true, warn: false, ...extra };
  }
  const value = role.format === 'currency' ? currencyText(reading.value) : formatMetricNumber(reading.value);
  const unit = role.format === 'currency' ? '' : reading.unit || '';
  return { key: role.key, label: role.label, value, unit, text: reading.text, muted: false, ...extra };
}

function filterItems(spec, readings) {
  return spec.roles.filter(role => role.slot === 'filter' && readings[role.key]?.status !== 'unbound').map(role => {
    const reading = readings[role.key];
    const value = reading.status === 'ok' ? reading.value : null;
    const level = value == null ? 'unknown' : value <= WATER_PURIFIER_THRESHOLDS.filterAlarm ? 'alarm'
      : value <= WATER_PURIFIER_THRESHOLDS.filterCaution ? 'caution' : 'normal';
    return {
      key: role.key, label: role.label, value, numberText: value == null ? null : formatMetricNumber(value),
      text: value == null ? (roleStatusText[reading.status] || '—') : `${formatMetricNumber(value)} %`,
      percent: value == null ? null : Math.min(100, Math.max(0, value)),
      level, levelLabel: value == null ? (roleStatusText[reading.status] || FILTER_LEVEL_LABELS.unknown) : FILTER_LEVEL_LABELS[level],
      warn: level === 'caution' || level === 'alarm',
    };
  });
}

function airScaleMeter(key, reading) {
  const steps = AIR_QUALITY_THRESHOLDS[key];
  const max = AIR_SCALE_MAX[key];
  const value = reading.value;
  const grade = value <= steps[0].max ? 'good' : value <= steps[1].max ? 'fair' : value <= steps[2].max ? 'caution' : 'poor';
  const stops = [0, ...steps.map(step => step.max), max];
  const tones = ['good', 'fair', 'caution', 'poor'];
  const bands = tones.map((tone, index) => ({ tone, from: stops[index], to: stops[index + 1],
    width: (stops[index + 1] - stops[index]) / max * 100 }));
  const unit = reading.unit || reading.role.unit;
  return {
    key, label: reading.role.label, text: reading.text, value, min: 0, max, ratio: boundedRatio(value / max),
    mode: 'scale', grade, gradeLabel: AIR_QUALITY_GRADE_LABELS[grade], bands,
    caption: `${tones.map((tone, i) => i < steps.length
      ? `${AIR_QUALITY_GRADE_LABELS[tone]} ≤${formatMetricNumber(steps[i].max)}`
      : `${AIR_QUALITY_GRADE_LABELS[tone]} >${formatMetricNumber(steps[i - 1].max)}`).join(' · ')}${unit ? ' ' + unit : ''}`,
  };
}

function attachRichSections(spec, view) {
  const { readings } = view;
  view.tiles = [];
  view.meters = [];
  view.metaRows = [];
  view.comparisons = [];
  view.filters = [];
  if (spec.auxiliary) {
    view.filters = filterItems(spec, readings);
    if (spec.slots?.includes('filter')) {
      const consumablesLabel = spec.consumablesLabel || '滤芯寿命';
      const lowest = view.filters.filter(item => item.value != null).sort((a, b) => a.value - b.value)[0];
      view.primary = lowest ? { label: `最低${consumablesLabel}`, value: lowest.value, text: lowest.text, unit: '%' }
        : { label: consumablesLabel, value: null, text: '—', unit: '' };
      view.grade = lowest ? { id: lowest.level, label: WATER_PURIFIER_GRADE_LABELS[lowest.level],
        basis: `${lowest.label} ${lowest.text}` } : { id: 'unknown', label: WATER_PURIFIER_GRADE_LABELS.unknown, basis: '' };
    } else {
      // Non-consumable auxiliary specs (speakers, displays) only show bound
      // companion readings and controls; they have no cartridge grade to rate.
      view.grade = null;
    }
    view.metaRows = spec.roles
      .filter(role => role.slot !== 'filter' && !role.control && readings[role.key]?.status !== 'unbound')
      .map(role => readings[role.key].status === 'ok'
        ? { key: role.key, label: role.label, text: readings[role.key].text }
        : { key: role.key, label: role.label, text: roleStatusText[readings[role.key].status] || '—', muted: true });
    view.aux = [];
    view.details = [];
    return view;
  }
  if (spec.id === 'climate-sensor') {
    view.tiles = spec.primary.filter(key => readings[key].status !== 'unbound').map(key => tileFromReading(readings[key]));
    const humidity = readings.humidity;
    if (humidity.status === 'ok') {
      const [lo, hi] = HUMIDITY_COMFORT_RANGE;
      const inRange = humidity.value >= lo && humidity.value <= hi;
      view.meters.push({ key: 'humidity-comfort', label: '湿度舒适参考', text: humidity.text, value: humidity.value,
        min: 0, max: 100, ratio: boundedRatio(humidity.value / 100), mode: 'scale',
        band: { from: lo, to: hi }, grade: inRange ? 'good' : 'fair', gradeLabel: inRange ? '参考区间内' : humidity.value < lo ? '偏干' : '偏湿',
        caption: `相对湿度参考区间 ${lo}–${hi}%` });
    }
    view.metaRows = view.details.filter(row => !row.muted || row.text !== '未绑定');
    return view;
  }
  if (spec.graded === 'air') {
    view.tiles = ['co2', 'pm25', 'pm10', 'tvoc'].filter(key => readings[key].status !== 'unbound')
      .map(key => tileFromReading(readings[key]));
    view.meters = ['co2', 'pm25'].filter(key => readings[key].status === 'ok').map(key => airScaleMeter(key, readings[key]));
    view.metaRows = spec.roles.filter(role => !['co2', 'pm25', 'pm10', 'tvoc'].includes(role.key) && readings[role.key].status !== 'unbound')
      .map(role => readings[role.key].status === 'ok'
        ? { key: role.key, label: role.label, text: readings[role.key].text }
        : { key: role.key, label: role.label, text: roleStatusText[readings[role.key].status] || '—', muted: true });
    return view;
  }
  if (spec.id === 'electricity-meter') {
    const compact = new Set(spec.compact);
    view.tiles = boundRoles(spec, view).filter(role => compact.has(role.key)).map(role => tileFromReading(readings[role.key]));
    view.metaRows = view.readings.balance && readings.balance.status !== 'unbound' && view.primary.key !== 'balance'
      ? [{ key: 'balance', label: readings.balance.role.label,
        text: readings.balance.status === 'ok' ? readings.balance.text : roleStatusText[readings.balance.status] || '—',
        muted: readings.balance.status !== 'ok' }]
      : [];
    const comparisons = [
      { key: 'cost', title: '电费金额对比', roles: ['monthCost', 'yearCost'] },
      { key: 'usage', title: '用电量对比', roles: ['monthUsage', 'yearUsage'] },
    ];
    view.comparisons = comparisons.map(group => {
      const items = group.roles.map(key => readings[key]).filter(reading => reading?.status === 'ok');
      const max = Math.max(...items.map(reading => Math.abs(reading.value)), 0);
      return { key: group.key, title: group.title,
        items: items.map(reading => ({ key: reading.role.key, label: reading.role.label, text: reading.text,
          ratio: max > 0 ? boundedRatio(Math.abs(reading.value) / max) : 0 })) };
    }).filter(group => group.items.length);
    return view;
  }
  if (spec.attributes) {
    view.tiles = view.aux.map(row => ({ key: row.key, label: row.label, value: row.text, unit: '', text: row.text, warn: !!row.warn }));
    view.metaRows = view.details;
    return view;
  }
  // Water purifier and gas safety: non-filter highlights as tiles, filter bars
  // separately, and remaining bound readings as visible rows.
  if (spec.slots?.includes('filter')) view.filters = filterItems(spec, readings);
  const filterKeys = new Set(view.filters.map(item => item.key));
  view.tiles = view.aux.filter(row => !filterKeys.has(row.key))
    .map(row => ({ key: row.key, label: row.label, value: row.text, unit: '', text: row.text, warn: !!row.warn }));
  view.metaRows = view.details;
  return view;
}

/**
 * Build the presentation view for one metric device.
 * Returns null for ordinary devices.
 */
export function computeMetricView(device, getState) {
  const spec = metricSpecFor(device);
  if (!spec) return null;
  const bindings = metricBindingsOf(device);
  let view;
  if (spec.auxiliary) view = { primary: null, aux: [], details: [], history: [], readings: Object.fromEntries(
    spec.roles.map(role => [role.key, roleReading(spec, bindings, getState, role.key)])) };
  else if (spec.attributes) view = gasView(spec, bindings, getState);
  else if (spec.graded === 'air') view = airView(spec, bindings, getState);
  else {
    view = rolesView(spec, bindings, getState);
    if (spec.graded === 'gas') {
      const { concentration, status } = view.readings;
      view.grade = gasSafetyGrade(concentration, status.status === 'unbound' ? null : status.text ?? roleStatusText[status.status]);
    } else if (spec.graded === 'water') {
      view.grade = waterPurifierGrade(view.readings);
    }
  }
  attachRichSections(spec, view);
  const statuses = Object.values(view.readings || {});
  view.spec = spec;
  view.boundCount = Object.keys(bindings).length;
  view.knownCount = statuses.filter(reading => reading.status && reading.status !== 'unbound' && reading.status !== 'missing').length;
  view.ok = view.primary?.value != null || (view.primary?.text != null && view.primary.text !== '—');
  return view;
}

/**
 * Mirror the primary reading into the classic sensor fields so labels, the
 * device list and persisted snapshots keep working with one code path.
 * Auxiliary fan metrics never overwrite the fan entity's state or availability.
 */
export function refreshMetricDevice(device, getState) {
  const spec = metricSpecFor(device);
  if (!spec) {
    if (device?.metricView) delete device.metricView;
    return false;
  }
  const view = computeMetricView(device, getState);
  device.metricView = view;
  if (spec.auxiliary) return true;
  // Only judge availability from entities HA actually knows; a disconnected
  // cache keeps the last persisted reading like any other sensor.
  if (view.knownCount || !device.entityId) {
    const liveControl = spec.binding && Object.values(view.readings).some(r => r.role?.control && r.status === 'ok');
    device.haUnavailable = view.boundCount > 0 && !view.ok && !liveControl;
  }
  device.stateText = view.ok ? (view.primary.value ?? view.primary.text) : '';
  device.unit = view.ok ? (view.primary.currency ? '元' : view.primary.unit || '') : '';
  return true;
}

export function refreshMetricDevices(devices, getState) {
  let refreshed = 0;
  for (const device of Array.isArray(devices) ? devices : []) {
    if (refreshMetricDevice(device, getState)) refreshed++;
  }
  return refreshed;
}

/** Label face text: primary reading, plus the grade for air quality. */
export function metricLabelValue(device) {
  const view = device?.metricView;
  if (!view?.spec || view.spec.auxiliary || view.spec.id !== metricSpecFor(device)?.id) return null;
  const name = device.name || view.spec.shortTitle;
  let on = true;
  if (view.spec.binding) {
    if (view.readings.power.status === 'ok') on = !!device.on;
    else {
      // No live power switch: show the actual independent operation, never a
      // simulated main power state or an old value from an unbound switch.
      const active = Object.values(view.readings).find(r => r.role?.raw && r.status === 'ok' && r.entity.state === 'on');
      on = !!active;
      if (!view.ok && view.boundCount && !device.haUnavailable) return { name, value: active?.text || '待机', on };
    }
  }
  if (!view.ok) return null;
  const grade = view.grade && view.grade.id !== 'unknown' ? ` · ${view.grade.label}` : '';
  return { name, value: view.primary.text + grade, on };
}
