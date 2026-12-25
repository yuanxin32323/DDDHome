import { state } from './state.js';
import { currentDeviceRecords, furnitureDeviceRecord } from './device-runtime.js';
import { matchesPreviewLayer } from './device-organization.js';
import { getPreviewFloorSlide, getPreviewFloorStack, isFloorSceneReady } from './floors.js';
import { orbit, orthoCamera, requestRender, wrap } from './scene.js';
import { deviceGlyph } from './device-glyphs.js';
import { bindDevicePress } from './device-press.js';
import { initLabelStyleMenu } from './label-style.js';
import { initRoomPower } from './room-power.js';
import { initSceneDeck } from './scene-deck.js';
import { demoSamplesByArea, zoneReadings } from './zone-environment.js';

const DECK_SECONDS = .32;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let motion = null;
let fade = null;
let stackMotion = null;

// Sample both panels before redirecting an in-flight slide. The same fraction
// moves the panels and the projection, including a direct left/right swap.
function panelTrack(element, open, direction) {
  const alpha = element.hidden ? 0 : Number(element.style.opacity || 1);
  element.hidden = !open && !alpha;
  const travel = direction * (element.offsetWidth + 28);
  const x = !alpha ? travel : element.style.transform ? new DOMMatrixReadOnly(element.style.transform).m41 : 0;
  return { element, open, alpha, travel, x };
}

function drawFrame({ from, scale, shift, lift, panels, plan }, p) {
  const mix = (a, b) => a + (b - a) * p;
  orbit.setWorkspaceFrame(mix(from.scale, scale), mix(from.x, shift), mix(from.y, lift));
  if (plan) {
    const { width, height, inset, down, planScale } = plan;
    const alpha = mix(panels[1].alpha, Number(panels[1].open));
    const zoom = mix(1, planScale, alpha);
    if (!alpha) orthoCamera.clearViewOffset();
    else orthoCamera.setViewOffset(width * zoom, height * zoom, ((zoom - 1) * width + inset * alpha) / 2,
      (zoom - 1) * height / 2 - down * alpha, width, height);
  }
  for (const { element, open, alpha, travel, x } of panels) {
    // A compact device dialog can open while the scene drawer slides out.
    // Its cards are no longer a sidebar and must stay usable throughout.
    if (element.parentElement?.open) continue;
    element.inert = p < 1;
    if (p === 1) {
      element.hidden = !open;
      element.style.transform = element.style.opacity = '';
    } else if (!element.hidden) {
      element.style.transform = `translateX(${mix(x, open ? 0 : travel)}px)`;
      element.style.opacity = String(mix(alpha, Number(open)));
    }
  }
}

// The stack camera moves between the deck's right-hand viewport and the
// callouts' left-hand viewport. Keep both on the floor tween's playhead.
function tickStackFrame(t) {
  const { start } = stackMotion;
  const p = t === 1 ? 1 : (t - start) / (1 - start);
  drawFrame(stackMotion, p);
  if (t >= .5 && stackMotion.swap) {
    stackMotion.swap();
    stackMotion.swap = null;
  }
  const headingAlpha = t < .5 ? stackMotion.headingAlpha * (1 - 2 * t) : 2 * t - 1;
  for (const title of stackMotion.titles) title.style.opacity = t === 1 ? '' : String(headingAlpha);
}

function tickFloorFade() {
  const { parts, slide, startAlpha, returning } = fade;
  const t = slide.progress;
  if (t >= .5 && fade.swap) {
    fade.swap();
    fade.swap = null;
  }
  const p = returning ? t : Math.abs(2 * t - 1);
  const eased = p * p * (3 - 2 * p);
  const alpha = String(returning ? startAlpha + (1 - startAlpha) * eased
    : t < .5 ? startAlpha * eased : eased);
  for (const el of parts) el.style.opacity = alpha;
}

function clearFloorFade(keepOpacity = false) {
  if (!fade) return;
  if (!keepOpacity) for (const el of fade.parts) el.style.opacity = '';
  fade = null;
}

// Floor transitions own the playhead until the live scene is ready.
export function tickRoomDeck(dt) {
  if (stackMotion) {
    const stack = getPreviewFloorStack();
    if (stackMotion.stack === stack) tickStackFrame(stack.progress);
    else if (!stack) {
      tickStackFrame(1);
      stackMotion = null;
      document.dispatchEvent(new Event('workspacelayoutchange'));
    }
  }
  if (fade && fade.slide === getPreviewFloorSlide()) tickFloorFade();
  if (!motion) return;
  const t = motion.time = reducedMotion.matches ? 1 : Math.min(1, motion.time + dt / DECK_SECONDS);
  drawFrame(motion, t * t * (3 - 2 * t));
  requestRender();
  if (t === 1) {
    motion = null;
    document.dispatchEvent(new Event('workspacelayoutchange'));
  }
}

const inHeading = entry => entry.key === 'temperature' || entry.key === 'humidity';

function smallRoom(devices, area) {
  if (devices.length > 2 || state.currentMode === 'env' && area) return false;
  if (!area) return true;
  const metrics = area.entries.filter(inHeading);
  return metrics.length === 1 && metrics[0].simulated && metrics[0].text.length <= 6;
}

function roomsFor(devices, environments) {
  const rooms = new Map();
  for (const device of devices) {
    const id = device.areaId;
    if (!rooms.has(id)) rooms.set(id, []);
    rooms.get(id).push(device);
  }
  if (state.currentMode === 'env') {
    for (const id of environments.keys()) if (!rooms.has(id)) rooms.set(id, []);
  }
  // Wide groups go first, then pairs of smaller groups. Keep the DOM and tab
  // order identical to the visual order. Each area retains its own heading.
  const small = ([id, group]) => smallRoom(group, environments.get(id));
  return [...rooms].sort((a, b) => Number(small(a)) - Number(small(b)));
}

// Pass layout offsets separately so they never erase a user pan.
function frameWorkspace(deck, scenes, dock, open, sceneOpen, animate, stack, titles) {
  // A dock, view or viewport change takes over from any pending slide.
  motion = null;
  const previous = stackMotion;
  stackMotion = null;
  if (previous && !stack) for (const title of titles) title.style.opacity = '';
  const panels = [panelTrack(deck, open, -1), panelTrack(scenes, sceneOpen, 1)];
  const width = wrap.clientWidth, height = wrap.clientHeight;
  if (!width || !height) return;
  // In a narrow portrait view, keep the model below the upper-right list.
  // A full-height gutter would leave almost no width for All and its names.
  const below = !scenes.hidden && scenes.classList.contains('above-model');
  const insetRight = scenes.hidden ? 0 : below ? width * .08 : width - scenes.offsetLeft + 12;
  const down = below ? (scenes.offsetTop + scenes.offsetHeight - 110) * .43 : 0;
  const planScale = Math.min(1, (width - insetRight) / Math.min(width, height * 1.23),
    below ? Math.max(.35, (height - scenes.offsetTop - scenes.offsetHeight - 90) / width) : 1);
  const right = sceneOpen ? insetRight : 0;
  let scale = 1, shift = 0, lift = 0;
  orthoCamera.clearViewOffset();
  if (state.showAllFloors) {
    // Reserve a right gutter for the projected floor names. Keep the camera
    // pivot on the building while rotating, panning and resizing.
    const gutter = right + Math.min(width * .25, 174);
    scale = Math.min(.91, (width - gutter) / Math.min(width, height));
    shift = -gutter / 2;
  } else if (open || sceneOpen) {
    // During the plan morph the deck is translated off-screen. Measure the
    // untransformed layout so the 3D endpoint keeps its full sidebar margin.
    const inset = right || deck.offsetLeft + deck.offsetWidth + 12;
    scale = Math.min(1, (width - inset) / Math.min(width, height));
    shift = (right ? -inset : inset) / 2;
  } else if (width >= 768 && dock && !state.showAllFloors) {
    // Both editor panels use the same width, so changing contents keeps the projection.
    const left = state.editMode ? document.getElementById('edit-toolbar').getBoundingClientRect().right : 0;
    const free = dock.left - left;
    if (free > 200 && dock.height > height / 3) {
      shift = (left + dock.left - width) / 2;
      lift = state.editMode ? 30 : 0;
      scale = Math.min(1, (free - 24) / Math.min(width, height));
      const planScale = Math.min(1, (free - 24) / Math.min(width, height * 1.23));
      orthoCamera.setViewOffset(width * planScale, height * planScale, (planScale - 1) * width / 2 - shift,
        (planScale - 1) * height / 2 - lift, width, height);
    }
  }
  if (sceneOpen && below) {
    lift = down;
    scale = Math.min(scale, planScale);
  }
  const frame = { panels, scale, shift, lift, from: { ...orbit.frame },
    plan: insetRight && !dock && !state.showAllFloors ? { width, height, inset: insetRight, down, planScale } : null };
  if (stack) {
    stackMotion = { ...frame, stack, titles,
      headingAlpha: Number(titles[0].style.opacity || 1),
      start: previous?.stack === stack ? stack.progress : 0 };
    tickStackFrame(stack.progress);
  } else if (animate) {
    motion = { ...frame, time: 0 };
    drawFrame(motion, 0);
  } else drawFrame(frame, 1);
  requestRender();
}

function paintRooms(deck, groups, environments, openPower) {
  const fragment = document.createDocumentFragment();
  const cards = new Map();
  const readings = new Map();
  if (!groups.length) {
    const empty = document.createElement('p');
    empty.className = 'room-deck-empty';
    empty.textContent = state.currentMode === 'env'
      ? '本层暂无环境设备。可在编辑模式为区域绑定传感器和地暖，或添加空调、恒温器。'
      : '本层暂无此类设备';
    fragment.append(empty);
  }
  for (const [id, devices] of groups) {
    const area = environments.get(id);
    const name = devices[0]?.room?.trim() || area?.name || '未分区';
    const section = document.createElement('section');
    section.dataset.room = name;
    const entries = state.currentMode === 'env' && area?.entries;
    if (smallRoom(devices, area)) section.classList.add('small-area');
    section.innerHTML = '<h2><span></span><i></i><small></small></h2><div class="room-cards"></div>';
    const title = section.querySelector('h2 span');
    title.textContent = title.title = name;
    const heading = section.querySelector('h2');
    heading.tabIndex = 0;
    heading.setAttribute('role','button');
    heading.setAttribute('aria-label',name+' · 区域控制');
    heading.setAttribute('aria-haspopup', 'dialog');
    heading.onclick = () => openPower(id, name);
    heading.onkeydown = e => {
      if (['Enter',' '].includes(e.key)) { e.preventDefault(); heading.click(); }
    };
    const summary = heading.querySelector('small');
    summary.textContent = devices.length + ' 台';
    if (area) readings.set(id, { summary });
    if (entries) {
      const bar = document.createElement('div');
      bar.className = 'zone-readings';
      for (const { key, label } of entries) {
        const cell = document.createElement('span');
        cell.dataset.reading = key;
        if (key === 'floorHeating') cell.title = '区域供暖状态，温度调节请使用恒温器';
        cell.append(document.createTextNode(label), document.createElement('b'));
        bar.append(cell);
      }
      section.querySelector('h2').after(bar);
      readings.get(id).bar = bar;
    }
    for (const dev of devices) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'room-tile';
      b.dataset.device = dev.id;
      b.setAttribute('aria-keyshortcuts', 'Shift+Enter');
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span></span><small></small>';
      b.querySelector('path').setAttribute('d', deviceGlyph(dev));
      section.lastChild.append(b);
      cards.set(dev.id, b);
    }
    fragment.append(section);
  }
  deck.replaceChildren(fragment);
  return { cards, readings };
}

const isSwitch = dev => dev.kind === 'device' && ['light', 'fan', 'switch'].includes(dev.type);

export function initRoomDeck(hooks, schedule) {
  const deck = document.getElementById('room-deck');
  const power = initRoomPower(deck, hooks.powerTask);
  const scenes = initSceneDeck(hooks, schedule);
  const dialog = document.getElementById('room-deck-dialog');
  const summary = document.getElementById('room-deck-summary');
  const toast = document.getElementById('toast-container');
  const toastHome = document.createComment('device deck notices');
  toast.before(toastHome);
  const floorParts = [deck, document.getElementById('ui-stage-title'), document.getElementById('ui-stage-subtitle')];
  const handle = document.createElement('button');
  handle.id = 'room-deck-handle';
  handle.type = 'button';
  handle.hidden = true;
  handle.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 5l-5 5 5 5m6-10-5 5 5 5"/></svg><span></span>';
  document.querySelector('.ui-stage-heading').append(handle);
  const action = handle.querySelector('span');
  const tags = document.getElementById('scene-tags-toggle');
  const tagControls = document.getElementById('scene-tag-controls');
  const stage = document.querySelector('.stage');
  const wide = matchMedia('(min-width: 1024px) and (min-height: 620px) and (orientation: landscape)');
  let signature, frameKey, deckOpen, scenesOpen, cards, readings, lastStack;
  let expanded = hooks.preferences?.deckExpanded !== false, showTags = true;
  function toggleDeck() {
    if (scenes.open) {
      scenes.close();
      if (wide.matches && expanded) return;
    }
    if (!wide.matches) {
      if (handle.hidden || state.viewTweening || !isFloorSceneReady()) return;
      dialog.append(deck);
      deck.inert = false;
      deck.style.transform = deck.style.opacity = '';
      dialog.showModal();
      schedule();
      return;
    }
    expanded = !expanded;
    // Only explicit choices persist. A temporary dock, plan view or a small
    // viewport must not overwrite the preference, even during a resize.
    void hooks.savePreference('deckExpanded', expanded);
    schedule();
  }
  handle.addEventListener('click', toggleDeck);
  document.getElementById('room-deck-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', schedule);
  tags.addEventListener('click', () => { showTags = !showTags; schedule(); });
  const closeStyles = initLabelStyleMenu(hooks.preferences?.labelStyle, style => {
    void hooks.savePreference('labelStyle', style);
    showTags = true;
    schedule();
    requestRender();
  });
  window.addEventListener('resize', schedule);
  new MutationObserver(schedule).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const tile = event => event.target.closest('.room-tile');
  function activate(b, details) {
    if (!deck.contains(b) || deck.hidden || deck.inert || state.editMode || state.viewMode !== '3d'
      || !isFloorSceneReady() || deck.dataset.floor !== state.activeFloorId) return;
    const device = currentDeviceRecords().find(d => d.id === b.dataset.device && matchesPreviewLayer(d.layerId, state.currentMode));
    if (!device) return;
    if (device.kind === 'furniture') hooks.openFurnitureControls(device.object);
    else if (!details && isSwitch(device) && hooks.canControl(device)) hooks.toggleDevicePower(device.id);
    else hooks.openPanel(device.id);
  }
  const cancelPress = bindDevicePress(deck, {
    getButton: tile,
    onTap: button => activate(button, false),
    onHold: button => activate(button, true),
  });
  deck.addEventListener('scroll', cancelPress);
  deck.addEventListener('contextmenu', event => { if (tile(event)) event.preventDefault(); });
  deck.addEventListener('keydown', event => {
    const button = tile(event);
    if (!button || event.key !== 'Enter' || !event.shiftKey) return;
    event.preventDefault();
    if (!event.repeat) activate(button, true);
  });

  function paintDevices(devices, environments) {
    const next = JSON.stringify([state.activeFloorId, state.currentMode,
      devices.map(d => [d.id, d.areaId, d.room, d.type, d.name, d.modelId]),
      [...environments].map(([id, { name, entries }]) => [id, name, entries.map(entry => entry.key)])]);
    if (signature !== next) {
      cancelPress();
      signature = next;
      deck.dataset.floor = state.activeFloorId;
      deck.dataset.mode = state.currentMode;
      ({ cards, readings } = paintRooms(deck, roomsFor(devices, environments), environments, power.open));
      deck.scrollTop = 0;
    }
    // HA readings update in place without moving the scroll position or a pressed tile.
    for (const [id, { entries }] of environments) {
      const view = readings.get(id);
      if (!view) continue;
      const { bar, summary } = view;
      const metrics = entries.filter(inHeading);
      if (metrics.length) {
        const text = metrics.map(e => /离线|无数据/.test(e.text) ? e.label + e.text : e.text).join(' · ');
        if (summary.textContent !== text) summary.textContent = text;
        summary.title = metrics[0].simulated ? '示例读数 · 本地模拟' : '区域传感器';
      }
      if (!bar) continue;
      entries.forEach(({ key, text, heating }, index) => {
        const cell = bar.children[index];
        if (cell.lastElementChild.textContent !== text) cell.lastElementChild.textContent = text;
        if (key === 'floorHeating') cell.classList.toggle('heating', heating);
      });
    }
    for (const dev of devices) {
      const b = cards.get(dev.id);
      const info = dev.kind === 'furniture' ? hooks.furnitureLabelInfo(dev.object) : hooks.formatLabel(dev);
      const on = info.on && info.value !== '离线' && dev.type !== 'sensor';
      const action = isSwitch(dev) && hooks.canControl(dev);
      b.classList.toggle('lit', !!on);
      if (action) b.setAttribute('aria-pressed', String(!!on));
      else b.removeAttribute('aria-pressed');
      const name = b.querySelector('span'), value = b.querySelector('small');
      if (name.textContent !== info.name) name.textContent = info.name;
      const reading = String(info.value ?? '—').replace(' · 本地模拟', '');
      if (value.textContent !== reading) value.textContent = reading;
      const title = [info.name, info.value, action ? '点击切换开关，长按或按 Shift+Enter 查看详情' : '点击或长按查看详情'].join(' · ');
      if (b.title !== title) b.title = title;
    }
  }

  return function syncDeck(records, slide, paintSummary, areas) {
    const stack = getPreviewFloorStack();
    const sceneOpen = scenes.sync();
    // Keep the perspective endpoint framed until the switch is complete.
    const preview = !state.editMode && !state.showAllFloors && (state.viewMode === '3d' || state.viewTweening);
    const devices = records.filter(d => matchesPreviewLayer(d.layerId, state.currentMode));
    const environments = new Map();
    if (preview) {
      const samples = demoSamplesByArea(records);
      for (const area of areas) {
        if (!area.environment && !samples.has(area.id)) continue;
        const entries = zoneReadings(area, hooks.ha, samples.get(area.id));
        if (!entries.length || (state.currentMode !== 'env' && !entries.some(inHeading))) continue;
        environments.set(area.id, { name: area.name, entries });
      }
    }
    // Use the same right-hand viewport even when only one of the floors
    // has devices in this category. A collapsed deck still stays collapsed.
    const available = preview && !stage.classList.contains('workspace-has-dock')
      && (state.currentMode === 'env' || devices.length > 0 || state.floorsStore.some(floor => floor.id !== state.activeFloorId &&
        (floor.devices.some(d => matchesPreviewLayer(d.layerId, state.currentMode)) ||
          floor.furniture.some(f => matchesPreviewLayer(furnitureDeviceRecord(f)?.layerId, state.currentMode)))));
    const sidebar = available && wide.matches;
    const compact = available && !wide.matches && !state.viewTweening && !slide && !stack;
    if ((!compact || sceneOpen) && dialog.open) dialog.close();
    if (!dialog.open && dialog.contains(deck)) {
      cancelPress();
      deck.hidden = true;
      dialog.before(deck);
      if (dialog.contains(toast)) toastHome.after(toast);
    }
    tagControls.hidden = !preview;
    if (!preview || state.viewTweening) closeStyles();
    tags.setAttribute('aria-pressed', String(showTags));
    stage.classList.toggle('without-markers', preview && !showTags);
    handle.hidden = !sidebar && !compact;
    handle.setAttribute('aria-controls', compact ? dialog.id : deck.id);
    if (compact) handle.setAttribute('aria-haspopup', 'dialog');
    else handle.removeAttribute('aria-haspopup');
    const open = sidebar && expanded && !sceneOpen;
    const visible = open || dialog.open;
    if (!visible || slide || stack) cancelPress();
    power.sync(visible && !slide && !stack);
    const caption = visible ? '收起设备栏' : '展开设备栏';
    if (action.textContent !== caption) action.textContent = caption;
    handle.title = caption;
    handle.setAttribute('aria-expanded', String(visible));
    // The inspector can be hidden while the catalog borrows the same gutter.
    // Measure its visible replacement, including when the inspector was collapsed.
    const inspector = document.getElementById('panel-dock');
    const panel = state.editMode && inspector.inert ? document.getElementById('editor-library') : inspector;
    const dock = !panel.hidden && !panel.classList.contains('device-card-open') && document.getElementById('model-focus-return')?.hidden !== false
      ? panel.getBoundingClientRect() : null;
    // Only a docked sidebar reserves space in the 3D projection.
    const key = [sidebar, compact, state.editMode, state.showAllFloors, dock?.left, dock?.height, wrap.clientWidth, wrap.clientHeight].join('/');
    if (frameKey !== key || deckOpen !== open || scenesOpen !== sceneOpen || stack !== lastStack) {
      // A callout can be pressed just as the stack settles, before the next
      // layout pass clears lastStack. Its drawer still gets a full slide.
      const animate = !stack && (!lastStack || sceneOpen) && frameKey === key && !reducedMotion.matches;
      clearFloorFade(!!stack);
      frameKey = key;
      deckOpen = open;
      scenesOpen = sceneOpen;
      lastStack = stack;
      frameWorkspace(deck, scenes.deck, dock, open, sceneOpen, animate, stack, floorParts.slice(1));
      if (!animate) document.dispatchEvent(new Event('workspacelayoutchange'));
    }
    if (stack && stackMotion) {
      if (open) paintDevices(devices, environments);
      if (stack.progress < .5) stackMotion.swap = paintSummary;
      else paintSummary();
      return;
    }
    if (dialog.open) {
      // A nested device card temporarily owns the notices until it closes.
      if (toast.parentElement === document.body) dialog.append(toast);
      deck.hidden = false;
      paintSummary();
      const context = floorParts[1].textContent + ' · ' + floorParts[2].textContent;
      if (summary.textContent !== context) summary.textContent = context;
      return paintDevices(devices, environments);
    }
    if (!open) return paintSummary();
    // A floor name, its counts and its cards must change on the same frame.
    const paint = () => { paintSummary(); paintDevices(devices, environments); };
    if (slide && !motion) {
      if (fade?.slide !== slide) {
        fade = { parts: floorParts, slide, startAlpha: Number(deck.style.opacity || 1),
          returning: deck.dataset.floor === state.activeFloorId };
      }
      deck.inert = true;
      if (!fade.returning && slide.progress < .5) {
        fade.swap = paint;
        tickFloorFade();
        return;
      }
      tickFloorFade();
    } else if (fade) {
      clearFloorFade();
      deck.inert = false;
    }
    paint();
  };
}
