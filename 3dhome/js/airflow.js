import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const colors = {
  cool: 0x51caff, heat: 0xff9344, dry: 0x86acff, fan_only: 0x62edda, fan: 0x62edda, auto: 0x95e6ff,
};
const transparent = { transparent: true, depthWrite: false, toneMapped: false };

// One draw for all six streams. The cross section faces the camera, even
// when looking along a wall. No particle objects or per-frame buffer uploads.
function streamGeometry() {
  const positions = [], indices = [];
  const steps = 32;
  for (let lane = 0; lane < 6; lane++) {
    for (let i = 0; i <= steps; i++) {
      const n = positions.length / 3;
      positions.push(-1, i / steps, lane, 1, i / steps, lane);
      if (i) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  // Positions above encode parameters, not local coordinates.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -.35, 1), 1.8);
  return geometry;
}

const flowVertex = `
  uniform float phase, speed, radius, vertical;
  varying vec3 laneUv;
  vec3 path(float t, float lane) {
    float s = lane / 2.5 - 1.;
    float wave = sin(6.283185 * (t - phase) + lane * 1.45);
    if (vertical != 0.) {
      // t is always distance from the grille. Intake pulses travel back
      // down this parameter, spiralling into the ceiling from below.
      bool intake = vertical < 0.;
      float spread = intake ? .52 * t : .32 * t * t;
      float r = .089 + spread * (.72 + .28 * speed) + .025 * wave * t;
      float angle = lane * 1.047198 + (intake ? 1.75 : .68) * t + .09 * wave * t;
      return vec3(cos(angle) * r, t * vertical, sin(angle) * r);
    }
    if (radius > 0.) {
      float angle = lane * 1.256637 + .9 * t + .14 * wave * t;
      float r = lane < 5. ? radius * (.52 + t * .94) : .04 * t;
      return vec3(cos(angle) * r, sin(angle) * r - .14 * t * t, t * (.95 + speed * 1.15));
    }
    return vec3(s * (.31 + .33 * t) + .03 * t * wave,
      -.38 * t - .63 * t * t + t * (.06 * wave + .1 * s * s), t * 1.67);
  }
  void main() {
    laneUv = position;
    float t = position.y;
    vec3 point = path(t, position.z);
    vec4 center = modelViewMatrix * vec4(point, 1.);
    vec3 tangent = mat3(modelViewMatrix) * (path(t + .01, position.z) - point);
    vec2 side = vec2(-tangent.y, tangent.x);
    float width = (.062 + .05 * t) * length(modelViewMatrix[0].xyz);
    // Taper a vortex strand as it turns directly towards the camera.
    float span = vertical == 0. ? .0001 : max(.0001, .52 * length(tangent));
    center.xy += width * position.x * side / max(span, length(side));
    gl_Position = projectionMatrix * center;
  }`;

const flowFragment = `
  uniform vec3 tint;
  uniform float phase, strength;
  varying vec3 laneUv;
  void main() {
    float t = laneUv.y, x = abs(laneUv.x);
    float pulse = .5 + .5 * cos(6.283185 * (1.8 * t - phase + laneUv.z * .37));
    float core = 1. - smoothstep(.025, .2 + .13 * pulse, x);
    float mist = 1. - smoothstep(.0, 1., x);
    float trail = .08 + .86 * pulse * pulse;
    float fade = smoothstep(0., .04, t) * (1. - smoothstep(.42, 1., t));
    float alpha = (.22 * mist + .78 * core) * trail + mist * .15 * (1. - t);
    gl_FragColor = vec4(mix(tint, vec3(1.), .34 * core * pulse), alpha * fade * strength);
    #include <colorspace_fragment>
  }`;

function streams(tint, radius = 0) {
  const uniforms = { phase: { value: 0 }, speed: { value: 1 }, strength: { value: 0 },
    tint: { value: tint }, radius: { value: radius }, vertical: { value: 0 } };
  const flow = new THREE.Mesh(streamGeometry(), new THREE.ShaderMaterial({
    ...transparent, uniforms, vertexShader: flowVertex, fragmentShader: flowFragment,
    side: THREE.DoubleSide, forceSinglePass: true,
  }));
  flow.name = 'air-streams';
  return flow;
}

export function createVerticalAirflow(group, exhaust, room) {
  // Local y matches the outlet cap and the underside of the ceiling fan in
  // white-devices. The speed, distance and sign describe the air, not the motor.
  const vent = exhaust ? -.07 : .64;
  const clearance = Math.max(0, room - Math.abs(vent));
  const direction = exhaust ? -1 : 1;
  const tint = new THREE.Color(exhaust ? 0x41baff : 0x35f2bd);
  const flow = streams(tint);
  const uniforms = flow.material.uniforms;
  flow.position.y = vent;
  flow.visible = clearance > .04;
  flow.geometry.boundingSphere.set(new THREE.Vector3(0, direction * .8, 0), 1.25);
  // The top of a ceiling fan is visible from above even when its intake is not.
  const rim = new THREE.Mesh(new THREE.RingGeometry(.111, .134, 48),
    new THREE.MeshBasicMaterial({ ...transparent, color: tint }));
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = exhaust ? .002 : vent + .002;
  group.add(rim, flow);
  return (dt, mode, speed, strength, reduced) => {
    const rate = reduced || !uniforms.strength.value ? speed
      : THREE.MathUtils.damp(uniforms.speed.value, speed, 8, dt);
    uniforms.strength.value = strength;
    uniforms.speed.value = rate;
    uniforms.vertical.value = direction * Math.min(clearance, .85 + rate * .75);
    uniforms.phase.value = reduced ? 0 : (uniforms.phase.value + direction * dt * (.62 + 1.4 * rate)) % 1;
    rim.material.opacity = .92 * strength;
  };
}

export function createAirflow(group, fan) {
  const radius = fan ? .262 : 0;
  const height = fan ? 1.035 : 1.953;
  const tint = new THREE.Color(), target = new THREE.Color();
  const flow = streams(tint, radius);
  const uniforms = flow.material.uniforms;
  flow.position.set(0, height, fan ? .1 : .157);
  const rim = new THREE.MeshBasicMaterial(transparent);
  const accent = new THREE.Mesh(fan ? new THREE.TorusGeometry(radius, .011, 6, 48)
    : new RoundedBoxGeometry(.72, .022, .02, 2, .009), rim);
  accent.position.set(0, height, fan ? .084 : flow.position.z);
  const shell = new THREE.Mesh(fan ? new THREE.CircleGeometry(radius, 48)
    : new RoundedBoxGeometry(.968, .325, .28, 3, .065),
    new THREE.MeshBasicMaterial({ ...transparent, side: THREE.DoubleSide, forceSinglePass: true }));
  shell.position.set(0, fan ? height : 2.05, fan ? flow.position.z : .01);
  group.add(shell, accent, flow);
  return (dt, mode, speed, strength, reduced) => {
    target.setHex(colors[mode] ?? colors.auto);
    if (!uniforms.strength.value || reduced) tint.copy(target);
    else tint.lerp(target, 1 - Math.exp(-dt * 9));
    uniforms.speed.value = speed;
    uniforms.strength.value = strength;
    uniforms.phase.value = reduced ? 0 : (uniforms.phase.value + dt * (fan ? .56 + speed * 1.35 : 1.04)) % 1;
    rim.color.copy(tint);
    rim.opacity = .95 * strength;
    shell.material.color.copy(tint);
    shell.material.opacity = (fan ? .22 : .36) * strength;
  };
}
