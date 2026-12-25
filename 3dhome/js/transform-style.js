import * as THREE from "three";

/** Appearance-only adapter. Native hit targets and transform math stay intact. */
export function styleTransformControls(control, canvas) {
  const gizmo = control._gizmo;
  if (!gizmo?.gizmo || gizmo.userData.projectStyle) return;
  gizmo.userData.projectStyle = true;
  const neutral = new THREE.Color(0xe5e8eb);
  const active = new THREE.Color(0xf5c518);
  const visualHandles = [];
  for (const group of [...Object.values(gizmo.gizmo), ...Object.values(gizmo.helper)]) {
    group.traverse((handle) => {
      if (!handle.material?.color) return;
      // Clone only visible materials: picker materials must never be changed.
      handle.material = handle.material.clone();
      handle.material.color.copy(neutral);
      handle.material._color = neutral.clone();
      handle.material.opacity = handle.name.length > 1 ? 0.32 : 0.85;
      handle.material._opacity = handle.material.opacity;
      handle.material.linewidth = 1;
      visualHandles.push(handle);
    });
  }

  const legend = document.createElement("div");
  legend.className = "transform-axis-labels";
  legend.setAttribute("aria-hidden", "true");
  const badges = Object.fromEntries(["X", "Y", "Z"].map((axis) => {
    const badge = document.createElement("span");
    badge.textContent = axis;
    legend.appendChild(badge);
    return [axis, badge];
  }));
  canvas.parentElement.appendChild(legend);
  const tips = {};
  for (const mode of ["translate", "scale"]) {
    tips[mode] = {};
    for (const axis of ["X", "Y", "Z"]) {
      let best = null;
      for (const handle of gizmo.gizmo[mode].children) {
        if (handle.name !== axis || !handle.geometry) continue;
        handle.geometry.computeBoundingBox();
        const center = handle.geometry.boundingBox.getCenter(new THREE.Vector3());
        if (!best || center[axis.toLowerCase()] > best.center[axis.toLowerCase()]) best = { handle, center };
      }
      tips[mode][axis] = best;
    }
  }
  const projected = new THREE.Vector3();
  const update = gizmo.updateMatrixWorld;
  gizmo.updateMatrixWorld = function (force) {
    // A detached gizmo has neither a world-space anchor nor an active picker.
    // Three will update the entire handle tree again when it is attached.
    if (!control.object && !control.getHelper().visible) {
      if (!legend.hidden) legend.hidden = true;
      return;
    }
    update.call(this, force);
    for (const handle of visualHandles) {
      const selected = control.enabled && control.axis && (handle.name === control.axis || (handle.name.length === 1 && control.axis.includes(handle.name)));
      if (selected) handle.material.color.copy(active);
    }
    const visible = Boolean(control.object && control.enabled && control.getHelper().visible && tips[control.mode]);
    if (legend.hidden === visible) legend.hidden = !visible;
    if (!visible) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    for (const axis of ["X", "Y", "Z"]) {
      const tip = tips[control.mode][axis];
      const badge = badges[axis];
      badge.hidden = !tip?.handle.visible;
      if (badge.hidden) continue;
      projected.copy(tip.center).applyMatrix4(tip.handle.matrixWorld).project(control.camera);
      badge.hidden = projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1;
      badge.style.transform = `translate(${(projected.x + 1) * width / 2 + 9}px, ${(1 - projected.y) * height / 2 - 22}px)`;
      badge.classList.toggle("active", Boolean(control.axis?.includes(axis)));
    }
  };
  control.addEventListener("object-changed", () => { if (!control.object) legend.hidden = true; });
  control.addEventListener("enabled-changed", () => { if (!control.enabled) legend.hidden = true; });
  legend.hidden = true;
}
