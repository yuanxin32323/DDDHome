/**
 * Daylight cycle: adjusts scene lighting based on time-of-day slider.
 */
import * as THREE from "three";
import { scene, amb, hemi, key, fill, rim, SCENE_BG, applySceneFog, requestRender } from "./scene.js";
import { state } from "./state.js";

export const DEFAULT_DAYLIGHT_TIME = 22;
let currentTime = DEFAULT_DAYLIGHT_TIME;
let sceneCorrection = 1;

export function setSceneLightCorrection(mode) {
  sceneCorrection = { reading: 0.98, entertainment: 1, away: 0.86, sleep: 0.8 }[mode] ?? 1;
  applyDaylight(currentTime);
}

/** Interpolate color between two hex colors */
function lerpColor(a, b, t) {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  return ca.lerp(cb, t);
}

/**
 * Apply daylight settings for a given hour (6~22).
 */
export function applyDaylight(hour = currentTime) {
  hour = Math.max(6, Math.min(22, Number(hour) || DEFAULT_DAYLIGHT_TIME));
  currentTime = hour;
  const t = (hour - 6) / 16; // 0 at 6:00, 1 at 22:00

  const sunAngle = t * Math.PI;
  const noon = Math.max(0, Math.cos((hour - 13) / 9 * Math.PI / 2));
  const night = 1 - THREE.MathUtils.smoothstep(noon, 0, 0.45);
  // Both workspaces use the same fog and light response behind the palette.
  scene.background.setHex(SCENE_BG);
  scene.fog?.color.copy(scene.background);
  document.documentElement.style.setProperty('--scene-background', `#${scene.background.getHexString()}`);
  key.position.set(-3 + Math.cos(sunAngle) * 1.2, 9, 6);
  key.intensity = (0.17 + noon * 0.76) * sceneCorrection;

  const warmth = Math.abs(t - 0.45) * 2;
  // Neutral moonlight keeps graphite surfaces grey. Device lights still use
  // their own color temperatures, independent of the time of day.
  key.color.copy(lerpColor(0xf2f4f8, 0xe8c8a0, warmth * 0.35)).lerp(new THREE.Color(0xaeb7c7), night);

  amb.intensity = (0.09 + noon * 0.35) * sceneCorrection;
  amb.color.copy(lerpColor(0x909caf, 0xb8c4d0, noon));

  hemi.intensity = (0.11 + noon * 0.23) * sceneCorrection;
  hemi.color.copy(lerpColor(0xadb8c9, 0xdce4ee, noon));
  fill.intensity = (0.025 + noon * 0.135) * sceneCorrection;
  rim.color.copy(lerpColor(0xb5bdc9, 0xc8d0dc, noon));
  rim.intensity = (0.12 - noon * 0.02) * sceneCorrection;
  scene.environmentIntensity = (0.055 + noon * 0.225) * sceneCorrection;

  applySceneFog(state.viewMode, 1 - noon);
  requestRender();
}

export function getDaylightTime() {
  return currentTime;
}
