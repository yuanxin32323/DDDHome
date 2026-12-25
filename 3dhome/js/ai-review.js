import { FURNITURE_CATALOG } from './defaults.js';

function item(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function renderList(host, rows, locate) {
  host.replaceChildren(...rows.map(row => {
    const li = item('li', '', 'ai-issue-' + (row.level || 'fix'));
    const el = item(row.id ? 'button' : 'span', row.message);
    if (row.id) el.onclick = () => locate(row);
    li.append(el);
    return li;
  }));
  host.hidden = !rows.length;
}

function summarize(section, title, rows, locate) {
  section.hidden = !rows.length;
  section.querySelector('summary').textContent = title;
  renderList(section.querySelector('ul'), rows, locate);
}

// Do not guess a model from a generic provider type. Assigning one model to
// identical labels is an explicit, single undoable action.
function unmatched(section, entries, locate, match) {
  section.hidden = !entries.length;
  section.querySelector('summary').textContent = '未匹配 · 暂不导入 ' + entries.length + ' 件';
  const host = section.querySelector('#ai-matches');
  host.replaceChildren(item('p', '可按名称批量指定模型，或跳过这些物品。', 'ai-hint'));
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.name?.trim() || '未命名 ' + entry.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  for (const [name, group] of groups) {
    const row = item('div', '', 'ai-match');
    const locateBtn = item('button', name + (group.length > 1 ? ' × ' + group.length : ''));
    locateBtn.title = '在图上查看 ' + name;
    locateBtn.onclick = () => locate({ kind: 'furniture', id: group[0].id });
    const select = item('select');
    select.setAttribute('aria-label', '为' + name + '指定模型');
    select.append(new Option('跳过', ''));
    for (const entry of FURNITURE_CATALOG) select.append(new Option(entry.name, entry.type));
    select.onchange = () => { if (select.value) match(group.map(v => v.id), select.value); };
    row.append(locateBtn, select);
    host.append(row);
  }
}

export function renderReview($, draft, recognition, locate, match) {
  const { floor, issues, skippedFurniture, repairs } = draft;
  const counts = [
    ['墙段', floor?.walls], ['门', floor?.doors], ['窗', floor?.windows], ['家具', floor?.furniture]
  ];
  $('ai-counts').replaceChildren(...counts.map(([name, values]) => {
    const entry = item('div');
    entry.append(item('strong', String(values?.length ?? '–')), item('small', name));
    return entry;
  }));
  $('ai-furniture-row').hidden = !recognition.furniture.length;
  $('ai-orient-row').hidden = !floor?.furniture.length;
  const errors = issues.filter(v => v.level === 'error' && (draft.scale || v.kind || !v.message.includes('实际长度')));
  renderList($('ai-blockers'), errors, locate);
  summarize($('ai-fixes'), '查看自动调整 · ' + repairs.length + ' 项', repairs, locate);
  unmatched($('ai-unmatched'), skippedFurniture, locate, match);
  const checks = issues.filter(v => v.kind === 'furniture' && v.id && v.level === 'warning');
  summarize($('ai-facing-notes'), '家具需核对 · ' + checks.length + ' 项', checks, locate);
  const warnings = issues.filter(v => v.level === 'warning' && v.kind !== 'furniture');
  const pending = warnings.filter(v => v.kind === 'rooms' && v.message.includes('待确认区域'));
  const notes = warnings.filter(v => !pending.includes(v));
  if (pending.length) {
    const names = pending.map(p => recognition.rooms.find(room => room.id === p.id)?.name).filter(Boolean);
    notes.unshift({ level: 'warning', message: '未定边界：' + names.join('、') + '。保留名称，生成后可在编辑器补画区域。' });
  }
  const inferred = recognition.openings.filter(o => o.inferred);
  for (const opening of inferred) notes.push({ level: 'warning', id: opening.id, kind: 'openings',
    message: (opening.name || (opening.type === 'door' ? '门' : '窗')) + ' · 位置由缺口推测，点此核对' });
  summarize($('ai-notes'), '建议核对 · ' + notes.length + ' 项', notes, locate);
  return { errors: errors.length, pending: pending.length, inferred: inferred.length, furnitureChecks: checks.length };
}
