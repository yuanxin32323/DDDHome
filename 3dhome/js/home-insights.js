// Only report quantities supplied by HA. Never add whole-house meters and
// individual plugs together, or confuse a lifetime total with today's use.
export function reading(entity) {
  if (!entity || entity.state == null || !String(entity.state).trim()) return null;
  const n = Number(entity.state);
  if (!Number.isFinite(n)) return null;
  const attrs = entity.attributes || {};
  const unit = attrs.unit_of_measurement || '';
  const kind = attrs.device_class;
  if (/^(°C|℃|°F)$/.test(unit)) return ['temperature',unit === '°F' ? (n-32)*5/9 : n,'℃'];
  if (kind === 'humidity' && unit==='%' && n>=0 && n<=100) return ['humidity',n,'%'];
  if (kind === 'carbon_dioxide' && unit==='ppm' && n>=0) return ['co2',n,'ppm'];
  if (kind === 'pm25' && /^[μµu]g\/m[³3]$/.test(unit) && n>=0) return ['pm25',n,'µg/m³'];
  if (kind === 'power' && /^(W|kW)$/.test(unit)) return ['power',n*(unit==='kW'?1000:1),'W'];
  if (kind === 'energy' && /^(Wh|kWh|MWh)$/.test(unit)) return ['energy',n,unit];
  if (kind === 'battery' && unit==='%' && n>=0 && n<=100) return ['battery',n,'%'];
  return null;
}

export const ENVIRONMENT_LABELS = Object.freeze({
  temperature: '温度', humidity: '湿度', pm25: 'PM2.5', co2: 'CO₂',
});
const summaryLabels = { ...ENVIRONMENT_LABELS, power: '最高功率', presence: '' };

export function summarizeReading(entities, key) {
  if (key === 'presence') {
    const sensors = entities.filter(entity => ['motion','occupancy','presence'].includes(entity?.attributes?.device_class));
    if (sensors.some(entity => entity.state === 'on')) return '有活动';
    return sensors.length && sensors.every(entity => entity.state === 'off') ? '无活动' : null;
  }
  const values = [];
  let unit;
  for (const entity of entities) {
    const sample = reading(entity);
    if (sample?.[0] !== key) continue;
    values.push(sample[1]);
    unit = sample[2];
  }
  if (!values.length) return null;
  // Mean for ambient samples; peak for power to avoid double counting meters.
  const value = key === 'power' ? Math.max(...values) : values.reduce((a, b) => a + b, 0) / values.length;
  return Number(value.toFixed(1)) + unit;
}

export function roomInsight(items, ha, zone) {
  const entities = items.filter(item=>ha.ready && item.entityId && ['sensor','binary_sensor'].includes(item.type))
    .map(item=>ha.getState(item.entityId));
  const summary=[];
  for (const [key, label] of Object.entries(summaryLabels)) {
    if (zone?.environment?.[key]) continue; // The explicitly bound value is shown separately.
    const text = summarizeReading(entities, key);
    if (text) summary.push(label ? label + ' ' + text : text);
  }
  return {summary:summary.join(' · ')};
}

// HA compressed history: lu is epoch seconds, s is state, a is attributes.
// Require a known midnight baseline and uninterrupted, monotone meter values.
export function meterSeries(history, entity, midnight, now) {
  const current=reading(entity);
  if (!current || !['power','energy'].includes(current[0])) return null;
  const unit=current[2];
  const samples=[];
  let start=null, previous=null, complete=true;
  for (const row of history || []) {
    const at=Number(row.lu)*1000;
    if (!Number.isFinite(at) || at>now) continue;
    const attrs=row.a || {};
    const value=reading({state:row.s,attributes:attrs});
    const n=value?.[0]===current[0] && value[2]===unit ? value[1] : null;
    samples.push({at,n});
    if (at<=midnight) { start=n; complete=n!==null; }
    else if (n===null || previous===null || n<previous) complete=false;
    previous=n;
  }
  if (!samples.length) return null;
  const total=['total','total_increasing'].includes(entity.attributes.state_class);
  const today=current[0]==='energy' && total && start!==null && complete && current[1]>=previous
    ? current[1]-start : null;
  samples.push({at:now,n:current[1]});
  return {samples,unit,today};
}
