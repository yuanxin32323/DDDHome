import { deviceGlyph } from './device-glyphs.js';

// The default comes first. Keep the original design-sheet numbers (05 is omitted).
export const LABEL_STYLES = [
  { id: 'smart', number: '11', name: '智能微标' },
  { id: 'pill', number: '01', name: '微光胶囊' },
  { id: 'tile', number: '02', name: '图标双行' },
  { id: 'bubble', number: '03', name: '雾白浮标' },
  { id: 'edge', number: '04', name: '侧边光轨' },
  { id: 'split', number: '06', name: '暖光分栏' },
  { id: 'leader', number: '07', name: '折线引标' },
  { id: 'badge', number: '08', name: '悬浮徽章' },
  { id: 'scale', number: '09', name: '分段灯尺' },
  { id: 'bare', number: '10', name: '无框微标' },
];

const layers = 'm2.5 7.5 9.5-5 9.5 5-9.5 5zM2.5 12l9.5 5 9.5-5m-19 4.5 9.5 5 9.5-5';
const bulb = 'M9 16.5c0-3-3.5-3.6-3.5-8a6.5 6.5 0 1 1 13 0c0 4.4-3.5 5-3.5 8Zm.5 3h5M11 22h2M12 16.5v-5L9.7 9.2m2.3 2.3 2.3-2.3';

// Small face inside the editor's existing keyboard/touch target. The count
// describes membership here, not how many lights are switched on.
export function paintEditorFace(button, item) {
  if (!button.firstElementChild?.classList.contains('editor-label-face')) {
    button.classList.remove('styled-label');
    button.innerHTML = '<span class="editor-label-face"><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>' +
      '<span class="editor-label-text"><span class="name"></span><span class="value"></span></span>' +
      '<span class="editor-label-count" aria-hidden="true"></span></span>';
  }
  const group = item.kind === 'collection';
  const path = button.querySelector('path');
  const glyph = group ? layers : deviceGlyph(item);
  if (path.getAttribute('d') !== glyph) path.setAttribute('d', glyph);
  for (const [key, text] of [['name', item.name], ['value', item.value], ['editor-label-count', group ? String(item.count) : '']]) {
    const child = button.querySelector('.' + key);
    if (child.textContent !== text) child.textContent = text;
    child.hidden = !text;
  }
}

function smartCaption({ name = '', value = '', room, type, expandedMember }) {
  // Preserve the reading when the value is the useful part of a small label.
  if (!name || (type === 'sensor' && value)) return value;
  const match = /^[\[【]([^\]】]+)[\]】]\s*(.*)$/u.exec(name);
  // Within a room, repeating the same room prefix would make every lamp look alike.
  if (match) return (expandedMember && match[2]) || match[1];
  if (expandedMember) {
    const local = room && name.startsWith(room) ? name.slice(room.length).trim() : '';
    return local.length >= 2 ? local : name;
  }
  return name.replace(/^(.+?)(?:全部灯组|吸顶灯|灯组|主灯)$/, '$1');
}

function paintSmartFace(face, item, counts) {
  const { name = '', value = '', kind, type } = item;
  const pile = kind === 'pile';
  if (face.dataset.style !== 'smart') {
    face.dataset.style = 'smart';
    face.innerHTML = '<span class="face-surface"><span class="smart-disc">' +
      '<svg class="face-icon" viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span class="smart-count"></span></span>' +
      '<span class="smart-short"></span><span class="smart-full"><span class="name"></span><span class="value"></span></span></span>';
  }
  face.toggleAttribute('data-pile', pile);
  face.toggleAttribute('data-offline', value === '离线');
  const level = ['light', 'fan', 'cover'].includes(type) && /^(\d+)%(?: · 本地模拟)?$/.exec(value);
  face.toggleAttribute('data-meter', !!level);
  if (level) face.style.setProperty('--face-level', Math.min(100, Number(level[1])) + '%');
  const path = face.querySelector('path');
  const glyph = kind === 'collection' ? layers : deviceGlyph(item);
  if (path.getAttribute('d') !== glyph) path.setAttribute('d', glyph);
  const fields = {
    'smart-count': pile ? String(item.count) : counts ? counts[1] : '',
    'smart-short': smartCaption(item),
    name, value,
  };
  for (const [key, text] of Object.entries(fields)) {
    const el = face.querySelector('.' + key);
    if (el.textContent !== text) el.textContent = text;
    el.hidden = !text;
  }
}

// Menu swatches and live buttons use exactly the same content and metrics.
// The outer button owns input, accessible description and screen position.
export function paintLabelFace(face, styleId, item) {
  const { name = '', value = '', type, kind } = item;
  const group = kind === 'collection';
  const counts = group && /^开 (\d+) · 关 (\d+)$/.exec(value);
  face.toggleAttribute('data-group', group);
  face.toggleAttribute('data-lit', !!item.on && !!value && value !== '离线');
  if (styleId === 'smart') return paintSmartFace(face, item, counts);
  const total = counts ? Number(counts[1]) + Number(counts[2]) : 0;
  if (face.dataset.style !== styleId) {
    face.dataset.style = styleId;
    face.innerHTML = '<span class="face-surface"><span class="name"></span><span class="value"></span></span>';
  }
  const surface = face.firstElementChild;
  const title = surface.querySelector('.name');
  const reading = surface.querySelector('.value');
  title.hidden = !name;
  reading.hidden = !value;
  if (title.textContent !== name) title.textContent = name;
  const text = counts && styleId === 'badge' ? `${counts[1]}/${total}` : value;
  if (reading.textContent !== text) {
    if (counts && styleId !== 'badge') {
      const rest = document.createElement('span');
      rest.textContent = ` · 关 ${counts[2]}`;
      reading.replaceChildren(`开 ${counts[1]}`, rest);
    } else reading.textContent = text;
  }

  if (['tile', 'split', 'badge'].includes(styleId) || (styleId === 'pill' && group)) {
    if (!surface.querySelector('svg')) {
      surface.insertAdjacentHTML('afterbegin', '<svg class="face-icon" viewBox="0 0 24 24" aria-hidden="true"><path/></svg>');
    }
    const path = surface.querySelector('path');
    const shape = group ? layers : type === 'light' ? bulb : deviceGlyph(item);
    if (path.getAttribute('d') !== shape) path.setAttribute('d', shape);
  }

  if (styleId === 'scale' || styleId === 'edge') {
    // Don't turn temperatures, contact states or offline readings into brightness.
    const percent = /^(\d+)%$/.exec(value);
    const off = value === '关' && (type === 'light' || type === 'fan');
    const level = total ? Number(counts[1]) / total : percent ? Math.min(1, Number(percent[1]) / 100) : off ? 0 : null;
    face.toggleAttribute('data-meter', level !== null);
    if (level !== null) {
      // Quantize the LED row only. The slim line represents the actual reading.
      const steps = total ? Math.min(12, total) : 12;
      face.style.setProperty('--face-steps', steps);
      const fill = styleId === 'scale' ? Math.round(level * steps) / steps : level;
      face.style.setProperty('--face-level', `${fill * 100}%`);
    }
  }
}
