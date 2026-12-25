// HA's RGBWW order is red, green, blue, cold white, warm white. The raw
// channels and the light's overall brightness are separate controls.
const chromatic = ['rgbww', 'rgbw', 'rgb', 'hs', 'xy'];
const knownModes = new Set([...chromatic, 'color_temp', 'white', 'brightness', 'onoff']);
const between = (n, max) => Number.isFinite(n) && n >= 0 && n <= max;
const byte = n => Number.isInteger(n) && between(n, 255);
const validTuple = (value, count, check = byte) =>
  Array.isArray(value) && value.length === count && Array.from(value).every(check);
const unique = items => [...new Set(items)];

// Read live color only; do not write HA attributes back into layout JSON.
let readAttributes;
export function registerLightColorSource(read) { readAttributes = read; }

export function renderedLightRgb(dev) {
  const attrs = dev.entityId && readAttributes?.(dev.entityId);
  if (!attrs || !chromatic.includes(attrs.color_mode)) return null;
  const { rgb, whites } = readLightColor(attrs, { colorMode: attrs.color_mode, colorModes: [attrs.color_mode] });
  const white = Math.max(0, ...whites);
  return rgb.map(channel => Math.min(255, channel + white) / 255);
}

export function lightCapabilities(attrs = {}) {
  const features = Number(attrs.supported_features);
  const bits = Number.isSafeInteger(features) && features > 0 ? features : 0;
  const declared = attrs.supported_color_modes;
  const colorModes = Array.isArray(declared) ? unique(declared.filter(mode => knownModes.has(mode))) : [];
  // Older integrations used SUPPORT_BRIGHTNESS / COLOR_TEMP / COLOR.
  // An explicit mode list always wins; converted HA state attributes alone
  // don't imply a light accepts that color format.
  if (declared == null) {
    if (bits & 1) colorModes.push('brightness');
    if (bits & 2) colorModes.push('color_temp');
    if (bits & 16) colorModes.push('hs');
  }
  const colorMode = knownModes.has(attrs.color_mode) ? attrs.color_mode : null;
  const effects = (bits & 4) && Array.isArray(attrs.effect_list)
    ? unique(attrs.effect_list.filter(value => typeof value === 'string' && value.trim())) : [];
  return {
    colorModes, colorMode, effects,
    brightness: colorModes.some(mode => mode !== 'onoff'),
    kelvin: colorModes.includes('color_temp'),
    white: colorModes.includes('white'),
    color: colorModes.some(mode => chromatic.includes(mode)),
    rgbw: colorModes.includes('rgbw'),
    rgbww: colorModes.includes('rgbww'),
  };
}

// Validate again against the current entity just before sending. Never pass
// through arbitrary service fields or combine competing color parameters.
export function lightColorService(attrs, payload) {
  if (!attrs || !payload || Object.keys(payload).length !== 1) return null;
  const caps = lightCapabilities(attrs);
  const [[key, value]] = Object.entries(payload);
  if (key === 'effect') return caps.effects.includes(value) ? { effect: value } : null;
  if (key === 'white') return caps.white && byte(value) && value > 0 ? { white: value } : null;
  if (key === 'color_temp_kelvin') {
    const min = Number(attrs.min_color_temp_kelvin) || Math.round(1e6 / attrs.max_mireds) || 2000;
    const max = Number(attrs.max_color_temp_kelvin) || Math.round(1e6 / attrs.min_mireds) || 6500;
    return caps.kelvin && Number.isInteger(value) && value >= min && value <= max ? { [key]: value } : null;
  }
  const mode = chromatic.find(candidate => key === candidate + '_color');
  if (!mode || !caps.colorModes.includes(mode)) return null;
  const valid = mode === 'hs' ? validTuple(value, 2, (n, i) => between(n, i ? 100 : 360))
    : mode === 'xy' ? validTuple(value, 2, n => between(n, 1)) && value[0] + value[1] <= 1.000001
      : validTuple(value, mode.length);
  return valid ? { [key]: [...value] } : null;
}

export function rgbFromHue(hue, saturation, peak = 255) {
  const chroma = peak * saturation / 100;
  const h = hue / 60;
  const x = chroma * (1 - Math.abs(h % 2 - 1));
  const sectors = [[chroma,x,0], [x,chroma,0], [0,chroma,x], [0,x,chroma], [x,0,chroma], [chroma,0,x]];
  return sectors[Math.floor(h) % 6].map(component => Math.round(component + peak - chroma));
}

export function hueFromRgb([r, g, b], fallback = 0) {
  const peak = Math.max(r, g, b);
  const chroma = peak - Math.min(r, g, b);
  if (!chroma) return [fallback, 0];
  const sector = peak === r ? (g - b) / chroma : peak === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return [(Math.round(60 * sector) + 360) % 360, Math.round(100 * chroma / peak)];
}

// Wide RGB D65, as used by HA's light color conversions. XY has no
// brightness component, so normalize by the largest channel on the way back.
function xyFromRgb(rgb) {
  const [r, g, b] = rgb.map(n => n / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const x = .664511 * r + .154324 * g + .162028 * b;
  const y = .283881 * r + .668433 * g + .047685 * b;
  const z = .000088 * r + .07231 * g + .986039 * b;
  return x + y + z ? [x, y].map(n => Number((n / (x + y + z)).toFixed(5))) : [0, 0];
}

function rgbFromXy([x, y]) {
  const z = 1 - x - y;
  const values = [1.656492*x - .354851*y - .255038*z, -.707196*x + 1.655397*y + .036152*z,
    .051713*x - .121364*y + 1.01153*z].map(n => Math.max(n, 0));
  const peak = Math.max(...values) || 1;
  return values.map(n => n / peak).map(c => Math.round(255 * (c <= .0031308 ? 12.92*c : 1.055*c**(1/2.4) - .055)));
}

export function readLightColor(attrs, caps = lightCapabilities(attrs)) {
  const format = chromatic.includes(caps.colorMode) && caps.colorModes.includes(caps.colorMode)
    ? caps.colorMode : chromatic.find(mode => caps.colorModes.includes(mode));
  const white = caps.colorMode === 'color_temp' || caps.colorMode === 'white';
  const native = !white && format && attrs[format + '_color'];
  let rgb = [255, 255, 255], whites = [], hs;
  if (format?.startsWith('rgb') && validTuple(native, format.length)) {
    rgb = native.slice(0, 3);
    whites = native.slice(3);
  } else if (format === 'xy' && validTuple(native, 2, n => between(n, 1))) {
    rgb = rgbFromXy(native);
  } else if (!white && validTuple(attrs.hs_color, 2, (n, i) => between(n, i ? 100 : 360))) {
    hs = attrs.hs_color.map(Math.round);
    rgb = rgbFromHue(...hs);
  } else if (!white && validTuple(attrs.rgb_color, 3)) {
    rgb = [...attrs.rgb_color];
  }
  const [hue, saturation] = hs || hueFromRgb(rgb);
  const tab = (white || !caps.colorMode && caps.kelvin) && (caps.kelvin || caps.white) ? 'white'
    : whites.some(Boolean) ? 'mix' : 'color';
  return { format, tab, hue, saturation, rgb, whites, effect: attrs.effect || '' };
}

export function colorPayload({ format, hue, saturation, rgb, whites, tab }) {
  if (format === 'hs') return { hs_color: [hue, saturation] };
  if (format === 'xy') return { xy_color: xyFromRgb(rgb) };
  if (!format?.startsWith('rgb')) return null;
  const extra = Array.from({ length: format.length - 3 }, (_, i) => tab === 'mix' ? whites[i] ?? 0 : 0);
  return { [format + '_color']: [...rgb, ...extra] };
}
