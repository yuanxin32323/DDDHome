import { state } from './state.js';
import { LABEL_STYLES, paintLabelFace, paintEditorFace } from './label-faces.js';

let selected = LABEL_STYLES[0];

// During a perspective/plan transition the visible labels change halfway
// through the animation, not when the user clicks the destination view.
export function previewLabelStyle() {
  if (state.editMode) return 'editor';
  return document.body.classList.contains('view-plan') ? '' : selected.id;
}

// Keep the outer button and its press handlers across style/view changes.
export function paintLabelContent(el, style, item, marker = '') {
  if (style !== 'smart' && el.firstElementChild?.dataset.style === 'smart') {
    delete el.dataset.smartMode;
    delete el.dataset.smartSide;
  }
  if (style === 'editor') return paintEditorFace(el, item);
  if (style) {
    if (el.firstElementChild?.dataset.style !== style) {
      const face = document.createElement('span');
      face.className = 'label-face';
      el.replaceChildren(face);
      el.classList.add('styled-label');
    }
    paintLabelFace(el.firstElementChild, style, item);
    return;
  }
  if (!el.firstElementChild || el.classList.contains('styled-label') || el.firstElementChild.classList.contains('editor-label-face')) {
    el.classList.remove('styled-label');
    el.innerHTML = (marker ? '<span class="device-label-icon" aria-hidden="true"></span>' : '') +
      '<div class="name"></div><div class="value"></div>';
  }
  if (marker) el.firstElementChild.textContent = marker;
  for (const key of ['name', 'value']) {
    const child = el.querySelector('.' + key);
    if (child.textContent !== item[key]) child.textContent = item[key];
    child.hidden = !item[key];
  }
}

// The two captions stay measurable off-flow. Read after batching face changes,
// without flipping modes or touching layout during camera movement.
export function measureSmartLabel(el) {
  return {
    short: 48 + el.querySelector('.smart-short').offsetWidth,
    full: 48 + el.querySelector('.smart-full').offsetWidth,
  };
}

// Coordinates are the centre of the button. On pin styles the *dot* should
// land on the projected device, not the text above or to the right of it.
export function labelCenter(anchor, style, size, viewportWidth) {
  if (!anchor) return null;
  if (!size) return anchor;
  if (style === 'bubble') return { x: anchor.x, y: anchor.y - size.height / 2 + 5 };
  if (style === 'leader') {
    const left = anchor.x + size.width > viewportWidth && anchor.x > viewportWidth / 2;
    return { x: anchor.x + (left ? -1 : 1) * (size.width / 2 - 7), y: anchor.y - size.height / 2 + 7 };
  }
  return anchor;
}

// The underline, stem and dot all belong to one face. Move only the elbow
// when the caption is displaced: the dot stays on the actual device. Use the
// cached button dimensions, never a DOM measurement during a camera frame.
export function placeLeaderFace(el, anchor, center, size) {
  const face = el?.firstElementChild;
  if (face?.dataset.style !== 'leader') return;
  if (!anchor || !center || !size) {
    face.removeAttribute('data-pinned');
    return;
  }
  const member = el.classList.contains('expanded-light');
  const x = anchor.x - center.x, y = anchor.y - center.y;
  // Carry the 23px gutter from one side to the other continuously, without
  // changing the overall size or flipping the text midway through a move.
  const gutter = member ? 0 : 23;
  const inset = gutter * Math.max(0, Math.min(1, .5 - x / Math.max(1, size.width - 14)));
  const rise = member ? 12 : 23;
  const left = inset - size.width / 2;
  const right = size.width / 2 - (gutter - inset);
  const dx = Math.max(left, Math.min(right, x)) - x;
  const dy = size.height / 2 - rise - .5 - y;
  face.toggleAttribute('data-pinned', true);
  face.style.setProperty('--pin-x', x + 'px');
  face.style.setProperty('--pin-y', y + 'px');
  face.style.setProperty('--pin-left', inset + 'px');
  face.style.setProperty('--pin-right', gutter - inset + 'px');
  face.style.setProperty('--pin-rise', rise + 'px');
  face.style.setProperty('--pin-length', Math.hypot(dx, dy) + 'px');
  face.style.setProperty('--pin-angle', Math.atan2(dy, dx) + 'rad');
}

export function initLabelStyleMenu(saved, onSelect) {
  selected = LABEL_STYLES.find(style => style.id === saved) ?? LABEL_STYLES[0];
  const toggle = document.getElementById('label-style-toggle');
  const menu = document.getElementById('label-style-menu');
  const sample = { kind: 'device', type: 'light', name: '客厅主灯', value: '75%', on: true, brightness: 75 };
  const options = LABEL_STYLES.map(style => {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.labelStyle = style.id;
    option.setAttribute('role', 'menuitemradio');
    option.setAttribute('aria-label', style.number + ' ' + style.name);
    option.tabIndex = -1;
    option.innerHTML = '<span class="style-number"></span><span class="style-name"></span>' +
      '<span class="label-face" aria-hidden="true"></span><span class="style-check" aria-hidden="true"></span>';
    option.querySelector('.style-number').textContent = style.number;
    option.querySelector('.style-name').textContent = style.name;
    paintLabelFace(option.querySelector('.label-face'), style.id, sample);
    option.addEventListener('click', () => {
      selected = style;
      sync();
      close(true);
      onSelect(style.id);
    });
    menu.append(option);
    return option;
  });

  function sync() {
    toggle.title = '标注样式：' + selected.name;
    options.forEach(option => option.setAttribute('aria-checked', String(option.dataset.labelStyle === selected.id)));
  }
  function close(restoreFocus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }
  function open(option = options[LABEL_STYLES.indexOf(selected)]) {
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    option.focus();
  }
  toggle.addEventListener('click', () => menu.hidden ? open() : close());
  toggle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open(event.key === 'ArrowUp' ? options.at(-1) : options[0]);
  });
  document.addEventListener('keydown', event => {
    if (menu.hidden) return;
    const index = options.indexOf(document.activeElement);
    const count = options.length;
    switch (event.key) {
      case 'ArrowDown': options[(index + 1) % count].focus(); break;
      case 'ArrowUp': options[(index + count - 1) % count].focus(); break;
      case 'Home': options[0].focus(); break;
      case 'End': options.at(-1).focus(); break;
      case 'Escape': close(true); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, true);
  const dismiss = event => {
    if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) close();
  };
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('focusin', dismiss);
  sync();
  return close;
}
