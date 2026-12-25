// Field drafts belong to the UI, never to the saved layout or HA state.
const fields = new WeakMap();

export function syncEditorField(input, value, owner, reset = false) {
  if (!input) return;
  // Display coordinates without floating-point tails; the model retains its precision.
  const next = input.type === 'number' && typeof value === 'number' && Number.isFinite(value)
    ? String(Number(value.toFixed(3))) : String(value ?? '');
  let entry = fields.get(input);
  if (reset || !entry || entry.owner !== owner) {
    entry = { owner, saved: next, dirty: false };
    fields.set(input, entry);
    input.value = next;
    clearFieldError(input);
  } else {
    entry.saved = next;
    if (!entry.dirty && document.activeElement !== input) input.value = next;
  }
  if (input.dataset.draftTracked) return;
  input.dataset.draftTracked = 'true';
  input.addEventListener('input', () => { fields.get(input).dirty = true; });
}

export function commitEditorField(input) {
  const entry = fields.get(input);
  if (entry) { entry.saved = input.value; entry.dirty = false; }
  clearFieldError(input);
}

export function clearFieldError(input) {
  input.setCustomValidity?.('');
  input.setAttribute('aria-invalid', 'false');
  document.getElementById(`${input.id}-error`)?.remove();
}

export function showFieldError(input, message, restoreValue = fields.get(input)?.saved) {
  input.setCustomValidity(message);
  input.setAttribute('aria-invalid', 'true');
  let error = document.getElementById(`${input.id}-error`);
  if (!error) {
    error = document.createElement('div');
    error.id = `${input.id}-error`;
    error.className = 'field-error';
    error.setAttribute('role', 'alert');
    const text = document.createElement('span');
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.textContent = '还原';
    restore.addEventListener('click', () => {
      input.value = fields.get(input)?.saved ?? restoreValue ?? input.defaultValue;
      commitEditorField(input);
      input.focus();
    });
    error.append(text, restore);
    input.after(error);
  }
  error.firstElementChild.textContent = message;
}
