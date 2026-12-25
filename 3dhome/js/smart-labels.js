import { paintLabelContent } from './label-style.js';
import { layoutSmartLabels, smartDetail } from './smart-label-layout.js';

// Spatial piles exist only in this projection. They have no device bindings,
// collection actions, persistence or life outside the current floor/category.
export function createSmartLabels(root, requestRender, place, placeLeader) {
  const piles = new Map(), lines = new Map(), opened = new Set();
  let last = null;

  function collapse() {
    if (!opened.size) return;
    opened.clear();
    last = null;
    requestRender();
  }

  function clear() {
    for (const el of piles.values()) el.remove();
    for (const el of lines.values()) el.remove();
    piles.clear();
    lines.clear();
    opened.clear();
    last = null;
  }

  function pileButton(members) {
    const key = JSON.stringify(members);
    let button = piles.get(key);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'device-label smart-label-pile';
      button.dataset.kind = 'pile';
      button.dataset.smartMode = 'icon';
      button.title = '展开附近 ' + members.length + ' 个标注';
      button.setAttribute('aria-label', button.title);
      paintLabelContent(button, 'smart', { kind: 'pile', count: members.length });
      button.addEventListener('pointerdown', event => event.stopPropagation());
      button.addEventListener('click', event => {
        event.stopPropagation();
        for (const id of members) opened.add(id);
        last = null;
        requestRender();
      });
      piles.set(key, button);
      root.appendChild(button);
    }
    return button;
  }

  function project(targets, options, navigating, glide) {
    // During an orbit keep offsets relative to each anchor, including a
    // pile's representative anchor. Repack once on the settled projection.
    const same = last && last.revision === options.revision && last.targets.length === targets.length &&
      targets.every((t, i) => t.id === last.targets[i].id && t.size === last.targets[i].size);
    const band = smartDetail(options.zoom);
    if (!same || (!navigating && (last.band !== band ||
      targets.some((t, i) => t.x !== last.targets[i].x || t.y !== last.targets[i].y)))) {
      const slots = layoutSmartLabels(targets, { ...options, opened });
      const placements = new Map();
      const used = new Set();
      for (const { target, members, x, y, mode, side, rect } of slots) {
        const button = members && pileButton(members);
        if (button) used.add(button);
        const iconX = target.kind === 'collection' ? x : side === 'left' ? rect.right - 24 : rect.left + 24;
        placements.set(target.id, { button, dx: x - target.x, dy: y - target.y, stem: iconX - target.x, mode, side });
      }
      for (const [key, el] of piles) if (!used.has(el)) { el.remove(); piles.delete(key); }
      last = { targets, placements, revision: options.revision, band };
    }
    const drawn = new Set();
    for (const target of targets) {
      const { el, id, x, y } = target;
      const slot = last.placements.get(id);
      if (!slot || slot.button) {
        place(el, null);
        if (slot) place(slot.button, glide.at(slot.button, target, { x: x + slot.dx, y: y + slot.dy }));
        continue;
      }
      if (el.dataset.smartMode !== slot.mode) el.dataset.smartMode = slot.mode;
      if (el.dataset.smartSide !== slot.side) el.dataset.smartSide = slot.side;
      // Animate the disc, not the changing text width. A named collection
      // uses its centre and retains its original footprint through packing.
      const origin = target.origin || target;
      const pin = glide.at(el, origin, { x: x + slot.stem, y: y + slot.dy });
      place(el, { x: pin.x + slot.dx - slot.stem, y: pin.y });
      // Packing and animation use the label plane; the line tracks the
      // physical device. A collection has only its own projected origin.
      const { leaderTarget = origin } = target;
      if (!leaderTarget || Math.hypot(pin.x - leaderTarget.x, pin.y - leaderTarget.y) <= 20) continue;
      let leader = lines.get(id);
      if (!leader) {
        leader = document.createElement('span');
        leader.className = 'device-label-leader smart-label-leader';
        leader.dataset.id = id;
        root.prepend(leader);
        lines.set(id, leader);
      }
      placeLeader(leader, pin, leaderTarget);
      drawn.add(id);
    }
    for (const [id, el] of lines) if (!drawn.has(id)) { el.remove(); lines.delete(id); }
  }
  return { project, clear, collapse };
}
