// Shared by the browser and the SQLite API; no renderer or storage dependency.
const isColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const isTransparency = value => Number.isInteger(value) && value >= 0 && value <= 100;

function finish(value, defaultColor) {
  return {
    color: isColor(value?.color) ? value.color.toUpperCase() : defaultColor,
    transparency: isTransparency(value?.transparency) ? value.transparency : 70,
  };
}

/** Always detach both finishes from the input, including for undo snapshots. */
export function normalizeModelPalette(value) {
  return {
    wall: finish(value?.wall, '#668EB2'),
    floor: finish(value?.floor, '#9DAFCD'),
  };
}

/** Old layouts omit the palette. Imports and writes must supply both finishes if present. */
export function validateModelPalette(value) {
  if (value === undefined) return;
  for (const key of ['wall', 'floor']) {
    const item = value?.[key];
    if (!isColor(item?.color)) throw new RangeError(`modelPalette.${key}.color 必须为 #RRGGBB`);
    if (!isTransparency(item?.transparency)) throw new RangeError(`modelPalette.${key}.transparency 必须为 0 到 100 的整数`);
  }
}
