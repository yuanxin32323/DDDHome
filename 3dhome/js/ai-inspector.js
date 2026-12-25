import { FURNITURE_CATALOG } from './defaults.js';
import { describeFront, frontOffset, widthAlongZ } from './furniture-facing.js';

export function renderAiInspector(host, selection, recognition, { scale, floorHeight, metrics, change, remove, flip, resetFacing }) {
  host.replaceChildren();
  const item = selection && recognition?.[selection.kind]?.find(v => v.id === selection.id);
  if (!item) { const p = document.createElement('p'); p.className = 'ai-hint'; p.textContent = '点击图上的墙、门窗、区域名称或家具，可修改属性。选中后可拖动，墙体端点可单独拖动。'; host.append(p); return; }
  const heading = document.createElement('h3'); heading.textContent = { walls: '墙体', openings: '门窗', rooms: '区域', furniture: '家具' }[selection.kind]; host.append(heading);
  if (selection.kind === 'rooms') {
    const hint = document.createElement('p'); hint.className = 'ai-hint';
    hint.textContent = '将名称拖到闭合墙线内。每个空间只放一个名称，无法确定边界的区域可在新增楼层后补画。';
    host.append(hint);
  }
  const furniture = selection.kind === 'furniture', syncFields = new Map();
  let showFacing;
  function pair() {
    const row = document.createElement('div'); row.className = 'ai-pairs'; host.append(row); return row;
  }
  function field(title, key, value, { type = 'number', step = '.01', min, max, convert = v => v, options } = {}, parent = host) {
    const label = document.createElement('label'); label.className = 'ai-field'; label.append(document.createTextNode(title));
    const input = document.createElement(options ? 'select' : 'input'); input.dataset.field = key;
    if (options) for (const [id, name] of options) { const option = document.createElement('option'); option.value = id; option.textContent = name; input.append(option); }
    else { input.type = type; if (type === 'number') input.step = step; if (min !== undefined) input.min = min; if (max !== undefined) input.max = max; }
    input.value = value ?? '';
    let lastValid = input.value;
    if (furniture) syncFields.set(key, value => {
      input.value = value; lastValid = input.value; input.removeAttribute('aria-invalid');
    });
    input.addEventListener(options ? 'change' : 'input', () => {
      const number = input.value.trim() === '' ? null : Number(input.value);
      const next = type === 'text' || options ? input.value : number;
      const invalid = type === 'number' && !options && (!Number.isFinite(next) || next < min || next > max);
      input.setAttribute('aria-invalid', String(invalid));
      // A blank field while typing isn't a request to delete a dimension.
      if (invalid) return;
      lastValid = input.value;
      const current = change(key, convert(next), !!options);
      // Position/size edits can change the inferred orientation and its local
      // dimensions. Leave the active editor (including its caret) untouched.
      if (furniture && current && !options) {
        showFacing?.(current);
        if (key !== 'rotation') syncFields.get('rotation')(current.rotation ?? 0);
        for (const axis of ['width', 'depth']) if (key !== axis) syncFields.get(axis)(metres(current[axis]));
      }
    });
    input.addEventListener('blur', () => {
      if (input.getAttribute('aria-invalid') !== 'true') return;
      input.value = lastValid; input.removeAttribute('aria-invalid');
    });
    label.append(input); parent.append(label); return input;
  }
  field('名称', 'name', item.name || '', { type: 'text' });
  if (furniture) {
    const options = FURNITURE_CATALOG.map(v => [v.type, v.name]);
    if (!options.some(v => v[0] === item.type)) options.unshift([item.type, '待确认类型']);
    field('模型', 'type', item.type, { options });
    if (frontOffset(item.type) !== null) {
      const hint = document.createElement('p'); hint.className = 'ai-hint'; hint.id = 'ai-facing-state';
      const row = document.createElement('div'); row.className = 'ai-actions';
      function action(id, label, handle) {
        const button = document.createElement('button');
        button.type = 'button'; button.id = id; button.textContent = label;
        button.addEventListener('click', handle); row.append(button); return button;
      }
      action('ai-flip-facing', '翻转 180°', flip);
      const reset = action('ai-reset-facing', '恢复自动', resetFacing);
      showFacing = current => {
        const locked = current.facingLocked === true;
        hint.textContent = describeFront(current) + (locked ? ' · 手动固定' : '');
        reset.disabled = !locked;
      };
      showFacing(item);
      host.append(hint, row);
    }
  }
  if (selection.kind === 'openings') {
    field('类型', 'type', item.type, { options: [['door', '门'], ['window', '窗']] });
    field('所属墙体', 'wallId', item.wallId || '', { options: [['', '请选择墙体'], ...recognition.walls.map((w, i) => [w.id, `${i + 1} · ${w.name || '墙体'}`])] });
  }
  const s = scale || 10 / recognition.imageWidth;
  const metres = value => value == null ? '' : (value * s).toFixed(3);
  const unconfirmed = scale ? '' : ' · 暂定';
  const coordinates = selection.kind === 'walls' ? ['x1', 'y1', 'x2', 'y2'] : ['x', 'y'];
  const position = furniture ? pair() : host;
  for (const axis of coordinates) {
    const extent = axis[0] === 'x' ? recognition.imageWidth : recognition.imageHeight;
    const title = `${axis.endsWith('1') ? '起点' : axis.endsWith('2') ? '终点' : '位置'} ${axis[0] === 'x' ? 'X' : 'Z'}（米${unconfirmed}）`;
    field(title, axis, Number.isFinite(item[axis]) ? ((item[axis] - extent / 2) * s).toFixed(3) : '',
      { min: -extent * s / 2, max: extent * s / 2, convert: v => v / s + extent / 2 }, position);
  }
  const size = { min: Math.max(.05, s), max: Math.max(recognition.imageWidth, recognition.imageHeight) * s, convert: v => v / s };
  if (furniture) {
    const [width, depth] = widthAlongZ(item.type) ? ['depth', 'width'] : ['width', 'depth'];
    const footprint = pair(), pose = pair();
    const title = frontOffset(item.type) === null ? '宽度' : '正面宽度';
    field(`${title}（米${unconfirmed}）`, width, metres(item[width]), size, footprint);
    field(`深度（米${unconfirmed}）`, depth, metres(item[depth]), size, footprint);
    field('高度（米）', 'height', item.height ?? Number((metrics?.(item.type)?.height ?? 1).toFixed(3)), { min: .02, max: floorHeight }, pose);
    field('顺时针角度（度）', 'rotation', item.rotation || 0, { step: '1', min: -3600, max: 3600 }, pose);
  }
  if (selection.kind === 'openings') {
    field(`宽度（米${unconfirmed}）`, 'width', metres(item.width), size);
    field('高度（米）', 'height', item.height ?? (item.type === 'door' ? Math.min(2.05, floorHeight) : 1), { min: .1, max: floorHeight });
    if (item.type === 'window') field('窗台高度（米）', 'sillHeight', item.sillHeight ?? .9, { min: 0, max: floorHeight });
  }
  const button = document.createElement('button'); button.type = 'button'; button.className = 'ai-danger'; button.textContent = '删除此项'; button.addEventListener('click', remove); host.append(button);
}
