// Scene, HUD and inset share one clock. Waking the clock does not imply
// repainting WebGL (e.g. a label glide or the inset's independent camera).
let tick = null;
let scheduled = false;

export function requestFrame() {
  if (!tick || scheduled) return;
  scheduled = true;
  requestAnimationFrame(run);
}

function run() {
  scheduled = false;
  tick();
}

export function startFrameLoop(callback) {
  tick = callback;
  tick();
}
