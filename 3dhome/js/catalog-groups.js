/** The four placement libraries share navigation, but remember their own search and scroll. */
export function createGroupedCatalog({ panel, list, search, preview, createItem }) {
  const memories = new Map();
  const tiles = matchMedia('(min-width: 768px)');
  const detail = document.createElement('div');
  detail.className = 'catalog-detail';
  const resetDetail = () => { detail.hidden = !tiles.matches; detail.textContent = '点选添加到中心 · 鼠标可拖入画布'; };
  resetDetail();
  panel.append(detail);
  function describe(event) {
    const item = event.target.closest('[data-description]');
    if (item && tiles.matches) detail.textContent = item.dataset.description;
    else resetDetail();
  }
  for (const event of ['pointerover', 'focusin']) list.addEventListener(event, describe);
  for (const event of ['pointerleave', 'focusout']) list.addEventListener(event, resetDetail);
  tiles.addEventListener('change', () => { if (current) render(); });
  let current, active, restoreFrame;
  const groupCount = panel.querySelector('.catalog-group-count');
  const popup = document.createElement('section');
  popup.className = 'catalog-models';
  popup.id = panel.id + '-models';
  popup.hidden = true;
  popup.innerHTML = `
    <header>
      <span class="catalog-parent"></span><strong></strong>
      <button type="button" aria-label="返回分组" title="返回分组 (Esc)">✕</button>
    </header>
    <div class="catalog-options thin-scroll"></div>`;
  const heading = popup.querySelector('strong');
  const close = popup.querySelector('button');
  const options = popup.querySelector('.catalog-options');
  heading.id = popup.id + '-title';
  popup.setAttribute('aria-labelledby', heading.id);
  panel.append(popup);

  function collapse(returnFocus = false) {
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    popup.hidden = true;
    options.replaceChildren();
    if (returnFocus) active.focus({ preventScroll: true });
    active = null;
  }
  function align() {
    if (!active) return;
    const bounds = panel.getBoundingClientRect();
    const top = active.getBoundingClientRect().top - bounds.top;
    popup.style.top = Math.max(8, Math.min(top, bounds.height - popup.offsetHeight - 8)) + 'px';
  }
  function expand(button, group) {
    if (active === button) return collapse(true);
    collapse();
    active = button;
    button.setAttribute('aria-expanded', 'true');
    heading.textContent = group.name;
    const query = search.value.trim().toLowerCase();
    options.replaceChildren(...group.models.map(model => {
      const item = createItem(model);
      if (query && !group.name.toLowerCase().includes(query) && model.name.toLowerCase().includes(query)) {
        item.classList.add('catalog-match');
      }
      return item;
    }));
    popup.hidden = false;
    options.scrollTop = 0;
    align();
    const first = options.querySelector('.catalog-match.catalog-item:enabled') ||
      options.querySelector('.catalog-item:enabled, .device-catalog-item[aria-disabled="false"]');
    (first || close).focus({ preventScroll: true });
    if (first?.classList.contains('catalog-match')) first.scrollIntoView({ block: 'nearest' });
  }
  function groupButton(group, query) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'catalog-group';
    button.dataset.catalogGroup = group.id;
    button.setAttribute('aria-controls', popup.id);
    button.setAttribute('aria-expanded', 'false');
    const title = document.createElement('span');
    title.textContent = group.name;
    const total = document.createElement('small');
    total.textContent = group.models.filter(model => model.modelId !== null).length + ' 款';
    // Show a matching style in the search results, without changing the
    // order of choices or turning the no-model action into a preview.
    const cover = group.models.find(m => m.modelId !== null && m.name.toLowerCase().includes(query));
    button.append(preview(cover ?? group.models[0]), title, total);
    // Touch opens the choices on pointerup. The subsequent compatibility
    // mousedown must not move focus from the matching style back to its group.
    button.addEventListener('mousedown', event => {
      if (active === button && options.contains(document.activeElement)) event.preventDefault();
    });
    button.addEventListener('click', () => expand(button, group));
    return button;
  }

  function groupTiles(group, query) {
    const section = document.createElement('section');
    if (group.id === 'standalone') section.dataset.standalone = '';
    else section.dataset.catalogGroup = group.id;
    const title = document.createElement('h3');
    title.textContent = group.name;
    const grid = document.createElement('div');
    grid.className = 'catalog-tiles';
    const all = [group.id, group.name].some(value => value.toLowerCase().includes(query));
    for (const model of group.models) {
      if (!all && !model.name.toLowerCase().includes(query)) continue;
      const tile = createItem(model);
      if (query && !all) tile.classList.add('catalog-match');
      grid.append(tile);
    }
    section.append(title, grid);
    return section;
  }

  function render() {
    collapse();
    resetDetail();
    list.classList.toggle('catalog-sections', tiles.matches);
    const query = search.value.trim().toLowerCase();
    const matches = current.groups.filter(group =>
      [group.name, group.id, ...group.models.map(m => m.name)].some(text => text.toLowerCase().includes(query)));
    const rows = matches.map(group => tiles.matches ? groupTiles(group, query) : groupButton(group, query));
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'catalog-empty';
      empty.textContent = '没有匹配的模型';
      rows.push(empty);
    }
    // Standalone control points have no model choices, and always stay last.
    if (current.extra) rows.push(tiles.matches
      ? groupTiles({ id: 'standalone', name: '控制点', models: [current.extra] }, '')
      : createItem(current.extra));
    list.replaceChildren(...rows);
    groupCount.textContent = (query ? '匹配 ' : '') + matches.length + ' 组';
  }
  function remember() {
    if (!current || restoreFrame || !list.getClientRects().length) return;
    memories.set(current.id, { search: search.value, scroll: list.scrollTop });
  }
  function restore() {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = 0;
      list.scrollTop = memories.get(current.id)?.scroll || 0;
    });
  }

  search.addEventListener('input', () => {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = 0;
    render();
    list.scrollTop = 0;
    remember();
  });
  list.addEventListener('scroll', () => { remember(); align(); }, { passive: true });
  close.addEventListener('click', () => collapse(true));
  document.addEventListener('keydown', event => {
    if (!active || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    collapse(true);
  }, true);
  document.addEventListener('panel-hiding', event => {
    if (event.detail.id === panel.id) { remember(); collapse(); resetDetail(); }
  });
  document.addEventListener('panel-shown', event => {
    if (event.detail.id === panel.id) restore();
  });
  new ResizeObserver(align).observe(panel);

  return {
    show(workspace) {
      remember();
      current = workspace;
      panel.querySelector('.panel-title').textContent = workspace.title;
      popup.querySelector('.catalog-parent').textContent = workspace.title;
      search.placeholder = '搜索' + workspace.title;
      search.setAttribute('aria-label', search.placeholder);
      search.value = memories.get(workspace.id)?.search || '';
      render();
      restore();
    },
    render,
  };
}
