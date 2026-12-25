function clone(value) {
  return structuredClone(value);
}

export function snapshotsEqual(a, b) {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-6;
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => snapshotsEqual(a[key], b[key]));
}

export function createEntityTransaction(before, after) {
  if (!before?.id || before.id !== after?.id || snapshotsEqual(before, after)) return null;
  return { type: "editEntity", id: before.id, value: clone(before) };
}

export function parseFiniteInput(value, min = -Infinity, max = Infinity) {
  if (String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

export function createFloorTransaction(before, after, label = "绘制墙体") {
  if (!before || !after || JSON.stringify(before) === JSON.stringify(after)) return null;
  return { type: "floorTransaction", label, value: clone(before) };
}

export function swapFloorTransaction(action, current) {
  if (action?.type !== "floorTransaction" || !action.value || !current) return null;
  const next = clone(action.value);
  // Structural floor edits must not undo later HA events or local simulation.
  // Keep only operational fields, and only when identity/type/binding match.
  for (const [list, fields] of [
    ['devices', ['on', 'brightness', 'kelvin', 'stateText', 'unit', 'haUnavailable', 'deviceClass', 'hvacMode', 'temperature']],
    ['furniture', ['openness', 'running', 'fanSpeed']],
  ]) {
    const live = new Map((current[list] || []).map(item => [item.id, item]));
    for (const saved of next[list] || []) {
      const item = live.get(saved.id);
      if (!item || item.type !== saved.type || (item.entityId || null) !== (saved.entityId || null)) continue;
      for (const field of fields) {
        if (field in item) saved[field] = clone(item[field]);
        else delete saved[field];
      }
    }
  }
  return {
    next,
    inverse: { ...action, value: clone(current) },
  };
}
