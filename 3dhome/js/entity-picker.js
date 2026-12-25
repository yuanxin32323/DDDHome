/** Shared HA binding chooser. Native selects remain the compatibility and commit boundary. */
const pickers = new WeakMap();
let active = null;

export function attachEntityPicker(select, options = {}) {
  if (!select) return;
  let picker = pickers.get(select);
  if (!picker) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `${select.id}-picker-button`;
    button.className = 'btn entity-picker-trigger';
    button.setAttribute('aria-haspopup', 'dialog');
    select.hidden = true;
    select.after(button);
    picker = { select, button, options };
    pickers.set(select, picker);
    button.addEventListener('click', () => openEntityPickerForSelect(select));
    select.addEventListener('change', () => updateTrigger(picker));
  }
  picker.options = options;
  updateTrigger(picker);
  if (active?.picker === picker) active.refresh();
  return picker.button;
}

function updateTrigger(picker) {
  const { select, button } = picker;
  const name = select.selectedOptions[0]?.textContent || select.value;
  button.textContent = !select.value ? picker.options.emptyLabel || '选择 HA 实体' : picker.options.compactTrigger ? name : `更改绑定 · ${name}`;
  button.title = select.value || '搜索并绑定 Home Assistant 实体';
}

export function refreshEntityPickers() {
  active?.refresh();
}

export function closeEntityPicker() {
  active?.close();
}

export function openEntityPickerForSelect(select) {
  const picker = pickers.get(select);
  if (!picker || picker.options.isEnabled?.() === false) return false;
  active?.close();
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'entity-picker-dialog';
  dialog.setAttribute('aria-labelledby', 'entity-picker-title');
  dialog.innerHTML = `<header><h2 id="entity-picker-title">绑定 HA 实体</h2><button type="button" data-action="clear-candidate" hidden>取消待选</button><button type="button" data-action="close" aria-label="关闭绑定选择器">×</button></header>
    <p class="entity-picker-current"><span class="entity-picker-binding"></span><span class="entity-picker-pending" hidden><span class="entity-picker-pending-label"></span><span class="entity-picker-pending-name"></span><span class="entity-picker-pending-id"></span></span></p>
    <input class="entity-picker-search" type="search" aria-label="搜索 HA 实体" placeholder="搜索名称或 entity_id" autocomplete="off">
    <div class="entity-picker-results"><p class="entity-picker-status" role="status"></p>
    <div class="entity-picker-list" role="listbox" aria-label="兼容实体"></div></div>
    <p class="entity-picker-conflict" role="status" hidden></p>
    <footer><button type="button" data-action="settings">连接 HA</button><button type="button" data-action="unbind">解除绑定</button><button type="button" data-action="confirm">确认绑定</button>
      <button type="button" data-action="cancel" hidden>取消</button><button type="button" data-action="transfer" hidden>转移绑定</button><button type="button" data-action="share" hidden>共享绑定</button></footer>`;
  const search = dialog.querySelector('input');
  const list = dialog.querySelector('.entity-picker-list');
  const results = dialog.querySelector('.entity-picker-results');
  const status = dialog.querySelector('.entity-picker-status');
  const current = dialog.querySelector('.entity-picker-current');
  const binding = dialog.querySelector('.entity-picker-binding');
  const pending = dialog.querySelector('.entity-picker-pending');
  const pendingLabel = dialog.querySelector('.entity-picker-pending-label');
  const pendingName = dialog.querySelector('.entity-picker-pending-name');
  const pendingId = dialog.querySelector('.entity-picker-pending-id');
  const clearCandidate = dialog.querySelector('[data-action="clear-candidate"]');
  const confirm = dialog.querySelector('[data-action="confirm"]');
  const unbind = dialog.querySelector('[data-action="unbind"]');
  const settings = dialog.querySelector('[data-action="settings"]');
  const conflict = dialog.querySelector('.entity-picker-conflict');
  const cancel = dialog.querySelector('[data-action="cancel"]');
  const share = dialog.querySelector('[data-action="share"]');
  const transfer = dialog.querySelector('[data-action="transfer"]');
  let owners = [];
  let candidate = select.value;
  let candidateName = '';
  let closed = false;
  const connected = () => picker.options.isConnected?.() !== false;
  function refresh() {
    if (!select.isConnected || picker.options.isEnabled?.() === false) { close(); return; }
    const scrollTop = list.scrollTop;
    const resultsScrollTop = results.scrollTop;
    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.entityId : null;
    const query = search.value.trim().toLocaleLowerCase();
    const online = connected();
    const occupied = picker.options.getBindingOwners?.();
    if (online && picker.options.getEntities) {
      // Reconnect and HA discovery can change the compatible list while this
      // dialog is open. Keep the binding independent from the pending choice.
      const value = select.value;
      const oldOptions = new Map([...select.options].map(option => [option.value, option]));
      const options = [oldOptions.get('') || new Option('— 未绑定 —', '')];
      for (const remote of picker.options.getEntities()) {
        const option = oldOptions.get(remote.entity_id) || new Option('', remote.entity_id);
        option.textContent = `${remote.attributes?.friendly_name || remote.entity_id} (${remote.entity_id})`;
        option.disabled = picker.options.isEntityAvailable?.(remote.entity_id) === false && remote.entity_id !== value;
        options.push(option);
      }
      if (value && !options.some(option => option.value === value)) options.push(oldOptions.get(value) || new Option(value, value));
      select.replaceChildren(...options);
      select.value = value;
      updateTrigger(picker);
    }
    binding.textContent = `当前绑定：${select.value || '未绑定'}`;
    binding.title = binding.textContent;
    const candidateOption = [...select.options].find(option => option.value === candidate && !option.disabled);
    const hasPending = !!candidate && candidate !== select.value;
    current.classList.toggle('has-pending', hasPending);
    const invalidCandidate = hasPending && online && !candidateOption;
    if (candidateOption) {
      const suffix = ` (${candidate})`;
      const name = candidateOption.textContent || candidate;
      candidateName = picker.options.getState?.(candidate)?.attributes?.friendly_name
        || (name.endsWith(suffix) ? name.slice(0, -suffix.length) : name);
    }
    pending.hidden = !hasPending;
    pending.dataset.entityId = hasPending ? candidate : '';
    pending.classList.toggle('is-invalid', invalidCandidate);
    pendingLabel.textContent = invalidCandidate ? '待选失效：' : '待绑定：';
    pendingName.textContent = candidateName || candidate;
    pendingId.textContent = candidateName && candidateName !== candidate ? ` · ${candidate}` : '';
    pending.title = `${pendingLabel.textContent}${candidateName || candidate}${pendingId.textContent}`;
    clearCandidate.hidden = !hasPending;
    const rows = [...select.options].filter(option => option.value && !option.disabled && (!query || `${picker.options.getState?.(option.value)?.attributes?.friendly_name || ''} ${option.textContent} ${option.value}`.toLocaleLowerCase().includes(query)));
    const existingRows = new Map([...list.children].map(row => [row.dataset.entityId, row]));
    const nextRows = [];
    if (online) for (const option of rows) {
      const remote = picker.options.getState?.(option.value);
      let row = existingRows.get(option.value);
      if (!row) {
        row = document.createElement('button');
        row.type = 'button';
        row.className = 'entity-picker-option';
        row.dataset.entityId = option.value;
        row.setAttribute('role', 'option');
        row.append(document.createElement('strong'), document.createElement('span'));
        row.addEventListener('click', () => { candidate = option.value; refresh(); });
      }
      row.setAttribute('aria-selected', String(candidate === option.value));
      const title = row.querySelector('strong');
      title.textContent = remote?.attributes?.friendly_name || option.textContent;
      const details = row.querySelector('span');
      const count = occupied?.get(option.value)?.length || 0;
      details.textContent = `${option.value} · ${remote?.state ?? '状态未知'}${select.value === option.value ? ' · 当前绑定' : ''}${count ? ' · 另有 ' + count + ' 个模型绑定' : ''}`;
      nextRows.push(row);
    }
    // State events must not detach the pressed row between pointerdown and click.
    if (nextRows.length !== list.children.length || nextRows.some((row, index) => row !== list.children[index])) list.replaceChildren(...nextRows);
    status.textContent = online ? `${rows.length} 个兼容实体${!rows.length ? ' · 没有匹配结果' : ''}${invalidCandidate ? ' · 待选实体已失效，请重新选择' : ''}` : 'HA 未连接，保留当前绑定。连接后可搜索和更改绑定。';
    settings.hidden = online;
    owners = (online && hasPending && candidateOption && occupied?.get(candidate)) || [];
    const shared = owners.length > 0;
    confirm.hidden = unbind.hidden = shared;
    conflict.hidden = cancel.hidden = share.hidden = transfer.hidden = !shared;
    transfer.disabled = owners.some(owner => !owner.editable);
    if (shared) {
      const names = owners.slice(0, 2).map(owner => owner.name || owner.id).join('、');
      conflict.textContent = `本层「${names}」${owners.length > 2 ? '等' : ''}共 ${owners.length} 个模型已绑定。共享后同步控制；`
        + (transfer.disabled ? '原模型所在图层已冻结或隐藏，不能转移。' : '转移会解除这些模型的绑定。');
    }
    confirm.disabled = !online || !hasPending || !candidateOption;
    unbind.disabled = !online || !select.value;
    if (focusedId) [...list.children].find(row => row.dataset.entityId === focusedId)?.focus({ preventScroll: true });
    list.scrollTop = scrollTop;
    results.scrollTop = resultsScrollTop;
  }
  function resize() {
    const viewport = window.visualViewport;
    dialog.style.setProperty('--picker-height', `${Math.max(180, (viewport?.height || window.innerHeight) - 24)}px`);
    const availableHeight = viewport?.height || window.innerHeight;
    dialog.classList.toggle('entity-picker-compact', availableHeight <= 420);
    const keyboard = availableHeight < window.innerHeight * .78;
    const height = Math.min(660, availableHeight - 24);
    dialog.style.top = `${(viewport?.offsetTop || 0) + (keyboard ? 12 : Math.max(12, (availableHeight - height) / 2))}px`;
  }
  function close() {
    if (closed) return;
    closed = true;
    window.visualViewport?.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('scroll', resize);
    window.removeEventListener('resize', resize);
    dialog.close();
    dialog.remove();
    if (active?.picker === picker) active = null;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }
  function commit(value, mode) {
    if (!connected() || !select.isConnected || picker.options.isEnabled?.() === false) { refresh(); return; }
    if (value && ![...select.options].some(option => option.value === value && !option.disabled)) { refresh(); return; }
    if (value && picker.options.getEntities && !picker.options.getEntities().some(st => st.entity_id === value)) { refresh(); return; }
    close();
    if (value === select.value) return;
    select.value = value;
    select.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { mode, owners } }));
    updateTrigger(picker);
  }
  dialog.querySelector('[data-action="close"]').addEventListener('click', close);
  clearCandidate.addEventListener('click', () => { candidate = select.value; candidateName = ''; refresh(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  search.addEventListener('input', () => { list.scrollTop = 0; results.scrollTop = 0; refresh(); });
  confirm.addEventListener('click', () => commit(candidate));
  cancel.addEventListener('click', close);
  share.addEventListener('click', () => commit(candidate, 'share'));
  transfer.addEventListener('click', () => commit(candidate, 'transfer'));
  unbind.addEventListener('click', () => commit(''));
  settings.addEventListener('click', () => { close(); document.getElementById('btn-settings')?.click(); });
  document.body.append(dialog);
  active = { picker, refresh, close };
  refresh();
  resize();
  dialog.showModal();
  window.visualViewport?.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('scroll', resize);
  window.addEventListener('resize', resize);
  // Avoid raising the tablet keyboard until the user explicitly taps search.
  dialog.querySelector('[data-action="close"]').focus({ preventScroll: true });
  return true;
}
