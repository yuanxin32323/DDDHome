/**
 * Card-internal weather background animation (Canvas 2D).
 * Draws behind the card content layer only; never touches the house or layout.
 *
 * Physics and Canvas drawing adapted from clock-weather-card v3.2.2
 * (https://github.com/pkissling/clock-weather-card):
 * - src/utils/weather-scene.ts via ./weather-physics.js
 * - src/components/clock-weather-card-weather-animation.ts (draw, prewarm, soften, sun)
 * Upstream commit: ba33e2cff1f63fff7eb8fb6e69cd418e48eee2a1.
 * License: MIT, Copyright (c) 2026 Patrick Kissling (see THIRD_PARTY_NOTICES.md).
 *
 * Keeps DDDHome lifecycle contract: one persistent canvas inside card, one rAF loop
 * guarded by rafPending, DPR-aware resize, reduced-motion static prewarmed frame,
 * and pause when card/page hidden or dialog open (via isVisible()).
 */
import {
  BOLT_LIFE, createScene, DROP_LENGTH, DROPLET_LIFE, effectsFor, seededRandom, step, twinkle, windDrift,
} from './weather-physics.js';

const PREWARM_SECONDS = 2;
const MAX_FRAME_SECONDS = 0.05;
const SUN_COLOR = [253, 184, 19];
const SUN_RAYS = 12;
// How far outside the card's top left corner the sun sits.
const SUN_OFFSET = 30;
// Soft shapes are drawn with one pixel per this many CSS pixels and stretched: the bigger, the blurrier.
// Reduced from upstream 6 to 3 for the narrow ~278px card so cloud/sun-ray edges stay soft without blocks.
const SOFT_CELL = 3;
const DEFAULT_COLOR = '#dcebf7';
// Night starlight styling: cool tiny points + sparse 4-point sparkles in the upper sky band.
// Physics (positions, counts and RNG sequence) stays 100% upstream; only drawing changes.
const STAR_SKY_RATIO = 0.7;
const STAR_COLOR = '#a9cfff';

// Legacy six-kind setKind() compatibility for standalone/demo callers.
const LEGACY_TO_OFFICIAL = {
  sunny: { state: 'sunny', isNight: false },
  cloudy: { state: 'partlycloudy', isNight: false },
  rain: { state: 'rainy', isNight: false },
  snow: { state: 'snowy', isNight: false },
  storm: { state: 'lightning-rainy', isNight: false },
  fog: { state: 'fog', isNight: false },
};
const OFFICIAL_TO_LEGACY = {
  sunny: 'sunny', partlycloudy: 'cloudy', cloudy: 'cloudy', rainy: 'rain', pouring: 'rain',
  'lightning-rainy': 'storm', lightning: 'storm', snowy: 'snow', 'snowy-rainy': 'snow', hail: 'snow',
  fog: 'fog', windy: 'cloudy', 'windy-variant': 'cloudy', 'windy-exceptional': 'storm',
};

export function createWeatherCardAnimation({ card, isVisible }) {
  if (!card) throw new Error('weather card element is required');
  const canvas = document.createElement('canvas');
  canvas.className = 'weather-bg-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let kind = 'cloudy';
  let officialState = 'partlycloudy';
  let isNight = false;
  let wind = 0;
  let effects = effectsFor(officialState, false) || {};
  let scene = null;
  let color = DEFAULT_COLOR;
  let softCanvas = null;

  let w = 0, h = 0, dpr = 1;
  let rafId = null;
  let rafPending = false;
  let startCount = 0;
  let frameCount = 0;
  let lastTime = null;
  let destroyed = false;

  function shouldRun() {
    return !destroyed && !motionQuery.matches && Boolean(isVisible?.()) && w > 1 && h > 1;
  }

  function resolveColor() {
    const custom = getComputedStyle(card).getPropertyValue('--weather-particle-color').trim();
    return custom || DEFAULT_COLOR;
  }

  // Softens paint via a low-resolution offscreen canvas stretched with browser smoothing
  // (same approach as upstream; no ctx.filter or shadowBlur needed).
  function soften(paint) {
    if (!ctx || !scene) return;
    if (!softCanvas) softCanvas = document.createElement('canvas');
    const width = Math.ceil(scene.width / SOFT_CELL);
    const height = Math.ceil(scene.height / SOFT_CELL);
    if (softCanvas.width !== width || softCanvas.height !== height) Object.assign(softCanvas, { width, height });
    const soft = softCanvas.getContext('2d');
    if (!soft) return;
    soft.imageSmoothingEnabled = true;
    soft.imageSmoothingQuality = 'high';
    soft.setTransform(1 / SOFT_CELL, 0, 0, 1 / SOFT_CELL, 0, 0);
    soft.clearRect(0, 0, width * SOFT_CELL, height * SOFT_CELL);
    paint(soft);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(softCanvas, 0, 0, width * SOFT_CELL, height * SOFT_CELL);
  }

  // Official sun sits outside the top left corner; only glow and softened rays enter the card.
  function drawSun(s) {
    const [r, g, b] = SUN_COLOR;
    const cx = -SUN_OFFSET;
    const cy = -SUN_OFFSET;
    const rayLength = Math.hypot(s.width - cx, s.height - cy);

    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(s.height * 0.7, 160));
    glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.2)`);
    glow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.globalAlpha = 1;
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, s.width, s.height);

    const rays = ctx.createRadialGradient(cx, cy, 0, cx, cy, rayLength);
    rays.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.05)`);
    rays.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.03)`);
    rays.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    soften(soft => {
      soft.fillStyle = rays;
      soft.beginPath();
      for (let i = 0; i < SUN_RAYS; i++) {
        const angle = s.sunAngle + (i * Math.PI * 2) / SUN_RAYS;
        soft.moveTo(cx, cy);
        soft.lineTo(cx + Math.cos(angle - 0.09) * rayLength, cy + Math.sin(angle - 0.09) * rayLength);
        soft.lineTo(cx + Math.cos(angle + 0.09) * rayLength, cy + Math.sin(angle + 0.09) * rayLength);
      }
      soft.fill();
    });
    ctx.fillStyle = color;
  }

  // Restrained deep-blue night wash and upper-right moonlight radial halo behind card content.
  function drawNightSky(s) {
    ctx.globalAlpha = 1;
    const sky = ctx.createLinearGradient(0, 0, 0, s.height);
    sky.addColorStop(0, 'rgba(26, 54, 108, 0.2)');
    sky.addColorStop(0.65, 'rgba(20, 40, 82, 0.1)');
    sky.addColorStop(1, 'rgba(20, 40, 82, 0.03)');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, s.width, s.height);

    const mx = s.width * 0.84, my = s.height * 0.12;
    const mr = Math.min(s.width, s.height) * 0.42;
    const moon = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
    moon.addColorStop(0, 'rgba(126, 186, 255, 0.16)');
    moon.addColorStop(0.5, 'rgba(96, 148, 232, 0.06)');
    moon.addColorStop(1, 'rgba(80, 130, 220, 0)');
    ctx.fillStyle = moon;
    ctx.fillRect(0, 0, s.width, s.height);
  }

  function render() {
    if (!ctx || !scene || canvas.width === 0 || canvas.height === 0 || w <= 0 || h <= 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (scene.sun) drawSun(scene);

    if (isNight && scene.stars.length) drawNightSky(scene);
    if (scene.stars.length) {
      ctx.fillStyle = STAR_COLOR;
      for (let i = 0; i < scene.stars.length; i++) {
        const star = scene.stars[i];
        const tw = twinkle(star, scene.time);
        const sx = star.x, sy = star.y * STAR_SKY_RATIO;
        if (i % 5 === 0) {
          // Crisp four-point star sparkle, size and brightness modulated by official twinkle.
          const k = tw / 0.85;
          const arm = (2.4 + star.r * 1.5) * (0.68 + 0.32 * k);
          const waist = 0.55 + 0.2 * k;
          ctx.globalAlpha = Math.min(0.95, 0.35 + 0.75 * tw);
          ctx.beginPath();
          ctx.moveTo(sx, sy - arm);
          ctx.lineTo(sx + waist, sy - waist);
          ctx.lineTo(sx + arm, sy);
          ctx.lineTo(sx + waist, sy + waist);
          ctx.lineTo(sx, sy + arm);
          ctx.lineTo(sx - waist, sy + waist);
          ctx.lineTo(sx - arm, sy);
          ctx.lineTo(sx - waist, sy - waist);
          ctx.closePath();
          ctx.fill();
        } else {
          // Small cool starlight point (smaller and dimmer than falling snow dots).
          ctx.globalAlpha = 0.72 * tw;
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(0.42, star.r * 0.52), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = color;
    }

    // All puffs go into one path, so overlapping puffs don't darken each other.
    ctx.globalAlpha = 0.14;
    if (scene.clouds.length) {
      soften(soft => {
        soft.fillStyle = color;
        soft.beginPath();
        for (const { x, y, r } of scene.clouds) {
          for (const [dx, dy, size] of [[-1.3, 0.25, 0.65], [-0.5, -0.15, 0.85], [0.4, -0.3, 1], [1.3, 0.2, 0.7], [0, 0.35, 0.8]]) {
            soft.moveTo(x + dx * r + size * r, y + dy * r);
            soft.arc(x + dx * r, y + dy * r, size * r, 0, Math.PI * 2);
          }
        }
        soft.fill();
      });
    }

    ctx.globalAlpha = 0.3;
    for (const band of scene.fog) {
      ctx.save();
      ctx.translate(band.x + band.w / 2, band.y);
      ctx.scale(band.w / band.h, 1);
      const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, band.h / 2);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(-band.h / 2, -band.h / 2, band.h, band.h);
      ctx.restore();
    }
    ctx.fillStyle = color;

    // Streaks point along the drop's velocity, so wind slants them.
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const drop of scene.drops) {
      const speed = Math.hypot(scene.wind, drop.vy) || 1;
      ctx.moveTo(drop.x, drop.y);
      ctx.lineTo(drop.x - (scene.wind / speed) * DROP_LENGTH, drop.y - (drop.vy / speed) * DROP_LENGTH);
    }
    ctx.stroke();

    for (const droplet of scene.droplets) {
      ctx.globalAlpha = (0.5 * droplet.life) / DROPLET_LIFE;
      ctx.fillRect(droplet.x - 0.75, droplet.y - 1.5, 1.5, 1.5);
    }

    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    for (const p of [...scene.flakes, ...scene.hail]) {
      ctx.moveTo(p.x + p.r, p.y);
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    for (const gust of scene.gusts) {
      const tail = gust.x - Math.sign(scene.wind || 1) * gust.len;
      const sway = Math.sin(scene.time * 3 + gust.phase) * 4;
      ctx.moveTo(gust.x, gust.y);
      ctx.quadraticCurveTo((gust.x + tail) / 2, gust.y + sway, tail, gust.y);
    }
    ctx.stroke();

    if (scene.bolt) {
      ctx.globalAlpha = (0.8 * scene.bolt.life) / BOLT_LIFE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      scene.bolt.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    if (scene.flash) {
      ctx.globalAlpha = 0.18 * scene.flash;
      ctx.fillRect(0, 0, scene.width, scene.height);
    }
    ctx.globalAlpha = 1;
  }

  function rebuildScene() {
    if (w <= 1 || h <= 1) return;
    effects = effectsFor(officialState, isNight) || {};
    scene = createScene(effects, w, h, wind, seededRandom(1));
    // Prewarm so the card starts mid-shower instead of with an empty sky (upstream behavior).
    for (let t = 0; t < PREWARM_SECONDS; t += 1 / 60) step(scene, 1 / 60);
    render();
  }

  function resize() {
    if (destroyed) return;
    if (card.hidden || !card.clientWidth || !card.clientHeight) { sync(); return; }
    const cssW = Math.round(card.clientWidth);
    const cssH = Math.round(card.clientHeight);
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cssW !== w || cssH !== h || nextDpr !== dpr || canvas.width !== Math.round(cssW * nextDpr)) {
      w = cssW; h = cssH; dpr = nextDpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (ctx) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; }
      color = resolveColor();
      rebuildScene();
    }
    sync();
  }

  function pixelHash() {
    if (!ctx || canvas.width === 0 || canvas.height === 0) return 0;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    for (let i = 0; i < data.length; i += 64) {
      hash ^= data[i] + (data[i + 1] << 8) + (data[i + 2] << 16) + (data[i + 3] << 24);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash >>> 0;
  }

  function scheduleTick() {
    if (rafPending || destroyed) return;
    rafPending = true;
    rafId = requestAnimationFrame(tick);
  }

  function tick(now) {
    rafPending = false;
    rafId = null;
    if (!shouldRun()) {
      if (motionQuery.matches) render();
      return;
    }
    const dt = lastTime === null ? 0 : Math.max(0, Math.min(MAX_FRAME_SECONDS, (now - lastTime) / 1000));
    lastTime = now;
    if (scene && dt > 0) step(scene, dt);
    render();
    frameCount++;
    scheduleTick();
  }

  function sync() {
    if (destroyed) return;
    if (!card.hidden && card.clientWidth > 1 && card.clientHeight > 1 && Math.round(card.clientWidth) !== w) {
      resize();
      return;
    }
    const run = shouldRun();
    if (run) {
      if (rafId === null && !rafPending) {
        startCount++;
        lastTime = null;
        scheduleTick();
      }
    } else {
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; rafPending = false; }
      if (motionQuery.matches && scene && w > 0) render();
    }
  }

  function setWeather(input = {}) {
    const nextState = String(input.state || input.weatherState || 'partlycloudy');
    const nextNight = Boolean(input.isNight);
    const nextWind = Number.isFinite(input.wind)
      ? input.wind
      : Number.isFinite(Number(input.windSpeed)) && input.windSpeed !== undefined
        ? windDrift(input.windSpeed, input.windUnit || 'm/s')
        : wind;
    const nextKind = input.kind || OFFICIAL_TO_LEGACY[nextState] || kind || 'cloudy';
    const needsRebuild = !scene || nextState !== officialState || nextNight !== isNight || (w > 1 && h > 1 && scene.width !== w);

    kind = nextKind;
    officialState = nextState;
    isNight = nextNight;
    wind = nextWind;
    if (needsRebuild) {
      rebuildScene();
    } else if (scene) {
      // Wind changes update scene.wind in place without reseeding particles (upstream behavior).
      scene.wind = wind;
      if (!shouldRun()) render();
    }
    sync();
  }

  function setKind(nextKind) {
    const legacy = nextKind || 'cloudy';
    const mapped = LEGACY_TO_OFFICIAL[legacy] || { state: 'partlycloudy', isNight: false };
    setWeather({ state: mapped.state, isNight: mapped.isNight, wind: 0, kind: legacy });
  }

  motionQuery.addEventListener?.('change', sync);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  observer?.observe(card);

  card.prepend(canvas);
  resize();
  if (!scene) rebuildScene();
  sync();

  return {
    canvas,
    setKind,
    setWeather,
    sync,
    getState() {
      const s = scene;
      return {
        kind,
        officialState,
        weatherState: officialState,
        isNight,
        wind: s ? s.wind : wind,
        effects: { ...effects },
        softCell: SOFT_CELL,
        smoothing: {
          enabled: Boolean(ctx?.imageSmoothingEnabled),
          quality: ctx?.imageSmoothingQuality || '',
          offscreenEnabled: softCanvas ? softCanvas.getContext('2d')?.imageSmoothingEnabled !== false : true,
          offscreenQuality: softCanvas ? softCanvas.getContext('2d')?.imageSmoothingQuality : 'high',
        },
        scene: s ? {
          width: s.width, height: s.height, wind: s.wind, terminal: s.terminal, time: s.time,
          drops: s.drops.length, droplets: s.droplets.length, flakes: s.flakes.length, hail: s.hail.length,
          clouds: s.clouds.length, fog: s.fog.length, stars: s.stars.length, gusts: s.gusts.length,
          starSkyRatio: STAR_SKY_RATIO,
          starMaxDrawnY: s.stars.length ? Math.max(...s.stars.map(st => st.y * STAR_SKY_RATIO)) : 0,
          starXyHash: s.stars.reduce((h, st) => Math.imul(h ^ Math.round(st.x * 1000), 16777619) ^ Math.imul(h ^ Math.round(st.y * 1000), 16777619), 2166136261) >>> 0,
          sun: s.sun, sunAngle: s.sunAngle, lightning: s.lightning, flash: s.flash, hasBolt: Boolean(s.bolt),
          particleCount: s.drops.length + s.flakes.length + s.hail.length + s.clouds.length + s.fog.length + s.stars.length + s.gusts.length,
        } : null,
        running: rafId !== null || rafPending,
        pendingRafs: rafPending ? 1 : 0,
        startCount,
        frameCount,
        width: canvas.width,
        height: canvas.height,
        cssWidth: w,
        cssHeight: h,
        dpr,
        inCard: card.contains(canvas) && canvas === card.querySelector('canvas.weather-bg-canvas'),
        pixelHash: pixelHash(),
      };
    },
    destroy() {
      destroyed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null; rafPending = false;
      motionQuery.removeEventListener?.('change', sync);
      observer?.disconnect();
      canvas.remove();
      softCanvas = null;
    },
  };
}
