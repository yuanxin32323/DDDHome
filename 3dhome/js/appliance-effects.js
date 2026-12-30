import * as THREE from 'three';
import { state } from './state.js';
import { home, furnitureGroup, requestRender } from './scene.js';
import { WALL_H } from './constants.js';
import { furnitureBaseType, supportsPowerFeedback } from './defaults.js';
import { kitchenPowerId } from './kitchen-bindings.js';
import { furnitureActivity } from './furniture-controls.js';
import { getDeviceModel } from './device-models.js';
import { deviceModel } from './device-presentation.js';
import { fanRunningFromHa, fanSpeedRatioFromHa } from './home-logic.js';
import { createFloorHeating } from './floor-heating.js';
import { createAirflow, createVerticalAirflow } from './airflow.js';
import { createPowerIndicator, hasPower } from './power-feedback.js';
import { createHaloRing, paintHaloRing } from './speaker-halo.js';
import { metricBindingsOf } from './metric-device.js';

// Effects are siblings of the live scene, never part of the editable model.
// This keeps its bounds, shared materials, hit tests and saved data intact.
const root = new THREE.Group();
root.name = 'appliance-effects';
const heating = createFloorHeating();
const active = new Map();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
reduced.addEventListener('change', requestRender);
let floorId;

function attach(obj, base, mode) {
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.userData.applianceId = obj.userData.id;
  const power = mode === 'power';
  let paint;
  if (power) paint = createPowerIndicator(group, base);
  else if (mode === 'halo') {
    group.add(createHaloRing());
    // The hue phase advances with elapsed time while the speaker runs; freezing
    // it under prefers-reduced-motion keeps a steady glow instead of a cycle.
    let phase = 0;
    paint = (dt, _, speed, strength, still) => {
      if (!still) phase += dt * (.25 + .75 * Math.min(1, speed));
      paintHaloRing(group.children[0], phase, strength);
    };
  } else if (obj.userData.kind === 'device') {
    const exhaust = base === 'exhaust-fan';
    const room = exhaust ? obj.position.y : (state.floorHeight ?? WALL_H) - obj.position.y;
    paint = createVerticalAirflow(group, exhaust, room / obj.scale.y);
  } else paint = createAirflow(group, base === 'fan');
  for (const mesh of group.children) mesh.raycast = () => {};
  root.add(group);
  const effect = { group, paint, power, progress: 0 };
  active.set(obj, effect);
  return effect;
}

function activate(obj, base, mode, speed) {
  const effect = active.get(obj) || attach(obj, base, mode);
  effect.running = true;
  effect.speed = speed;
  effect.group.userData.mode = mode;
}

// A disconnected fan can retain its last on/percentage in the saved layout.
function deviceFanSpeed(device, ha) {
  if (!device.entityId) return device.on ? THREE.MathUtils.clamp((device.brightness ?? 60) / 100, 0, 1) : 0;
  if (device.haUnavailable || !device.entityId.startsWith('fan.') || !ha?.ready || ha.status !== 'connected') return 0;
  const entity = ha.getState(device.entityId);
  return fanRunningFromHa(entity) ? fanSpeedRatioFromHa(entity) : 0;
}

function remove(obj, effect) {
  effect.group.removeFromParent();
  for (const mesh of effect.group.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  active.delete(obj);
}

export function canSpinFan(obj) {
  return !reduced.matches && active.get(obj)?.running;
}

export function tickApplianceEffects(dt, ha, ready) {
  const preview = ready && !state.editMode && !state.showAllFloors && state.viewMode === '3d'
    && !state.viewTweening && furnitureGroup.visible;
  if (!preview || floorId !== state.activeFloorId) {
    if (root.parent) {
      for (const [obj, effect] of active) remove(obj, effect);
      heating.dispose();
      root.removeFromParent();
      requestRender();
    }
    floorId = state.activeFloorId;
    if (!preview) return false;
  }
  if (!root.parent) home.add(root);
  const still = reduced.matches;
  const count = root.children.length;
  let changed = heating.update(root, dt, still, ha);
  for (const effect of active.values()) effect.running = false;
  for (const obj of furnitureGroup.children) {
    const data = obj.userData;
    if (data.kind !== 'furniture' || !obj.visible || data.modelHidden) continue;
    const base = furnitureBaseType(data.type);
    let mode;
    if (base === 'wallAc' || base === 'fan') mode = furnitureActivity(obj);
    else if (supportsPowerFeedback(data.type)) {
      // Explicit dishwasher power wins, including when unavailable. A legacy
      // indicator may only display a state and never supplies a write target.
      const power = kitchenPowerId(data);
      const lit = power ? ha.ready && ha.status === 'connected' && ha.getState(power)?.state === 'on'
        : data.feedbackDeviceId && hasPower(data.feedbackDeviceId, ha);
      if (lit) mode = 'power';
    }
    if (mode) activate(obj, base, mode, data.fanSpeed ?? 1);
  }
  for (const device of state.devices) {
    if (!device.modelId || device.modelHidden) continue;
    const obj = getDeviceModel(device.id);
    if (!obj?.visible || obj.userData.modelHidden || obj.parent !== furnitureGroup) continue;
    const base = deviceModel(obj.userData.modelId)?.groupId;
    if (base === 'smart-speaker') {
      // A bound light-effect switch drives the halo directly; without one it
      // mirrors the speaker's media state. No service call is issued from here.
      // Media players keep their own state names, so hasPower() (switch-only)
      // cannot be reused.
      const effectId = metricBindingsOf(device).lightEffect;
      let lit;
      if (effectId?.startsWith('switch.') && ha.ready && ha.status === 'connected') {
        lit = ha.getState(effectId)?.state === 'on';
      } else if (device.type === 'media_player' && !device.haUnavailable && !!device.entityId) {
        lit = ha.ready && ha.status === 'connected'
          && ['on', 'playing', 'paused'].includes(ha.getState(device.entityId)?.state);
      } else lit = !device.entityId && device.on;
      if (lit) activate(obj, base, 'halo', 1);
      continue;
    }
    if (device.type !== 'fan') continue;
    if (base !== 'air-purifier' && base !== 'exhaust-fan') continue;
    const speed = deviceFanSpeed(device, ha);
    if (speed > 0) activate(obj, base, base, speed);
  }
  for (const [obj, effect] of active) {
    if (obj.parent !== furnitureGroup || !obj.visible || obj.userData.modelHidden) {
      remove(obj, effect);
      continue;
    }
    const { running, group, progress, power } = effect;
    const step = still ? 1 : dt / (running ? .4 : .5);
    effect.progress = THREE.MathUtils.clamp(progress + (running ? step : -step), 0, 1);
    if (!effect.progress && !running) { remove(obj, effect); continue; }
    obj.updateMatrix();
    group.matrix.multiplyMatrices(furnitureGroup.matrix, obj.matrix);
    group.matrixWorldNeedsUpdate = true;
    const strength = THREE.MathUtils.smoothstep(effect.progress, 0, 1);
    if (power) effect.paint(strength);
    else effect.paint(dt, group.userData.mode, effect.speed, strength, still);
    // Any non-power effect (airflow, halo) repaints every frame while it glows,
    // because its look keeps advancing even when progress has settled.
    if (progress !== effect.progress || (!power && !still)) changed = true;
  }
  return changed || count !== root.children.length;
}
