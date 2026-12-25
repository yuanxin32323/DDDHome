import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * Keep the orbit pivot on the house. Panning a 3D overview shifts the
 * projection, not the camera's world-space target. A fraction of the viewport
 * survives resize and composes with (rather than replacing) dock framing.
 */
export class PreviewOrbitControls extends OrbitControls {
  constructor(camera, canvas, app) {
    super(camera, canvas);
    this.previewCamera = camera;
    this.app = app;
    this.frame = { scale: 1, x: 0, y: 0 };
    this.allFloors = app.showAllFloors;
    // Both modes use the same camera and independent screen-space offsets.
    this.previewPan = { x: 0, y: 0 };
    this.editorPan = { x: 0, y: 0 };
    this.inspecting = false;
  }

  get pan() { return this.app.editMode ? this.editorPan : this.previewPan; }
  get panX() { return this.pan.x; }
  set panX(value) { this.pan.x = value; }
  get panY() { return this.pan.y; }
  set panY(value) { this.pan.y = value; }

  // Three r170 routes mouse pan and the centroid of DOLLY_PAN here in
  // CSS pixels. Leave its other gestures, capture and pinch zoom untouched.
  _pan(dx, dy) {
    if (this.inspecting || this.object !== this.previewCamera) {
      super._pan(dx, dy);
      return;
    }
    this.shiftProjection(dx, dy);
  }

  shiftProjection(dx, dy) {
    const { clientWidth: w, clientHeight: h } = this.domElement;
    if (!w || !h) return;
    this.panX += dx / w;
    this.panY += dy / h;
    this.applyFrame();
    this.dispatchEvent({ type: 'change' });
  }

  setWorkspaceFrame(scale, x, y) {
    this.frame = { scale, x, y };
    const all = this.app.showAllFloors;
    if (this.allFloors !== all) {
      this.allFloors = all;
      this.clearPans();
    }
    this.applyFrame();
  }

  // A stack transition resets the user's pan. Fold it into the first
  // keyframe so that the projection starts exactly where the user left it.
  captureWorkspaceFrame() {
    const { clientWidth, clientHeight } = this.domElement;
    if (!this.inspecting) {
      this.frame.x += this.panX * clientWidth;
      this.frame.y += this.panY * clientHeight;
    }
    this.clearPans();
    this.stopDamping();
  }

  // Pending plan momentum must not move the next 3D camera's world pivot.
  stopDamping() {
    this._sphericalDelta.set(0, 0, 0);
    this._panOffset.set(0, 0, 0);
  }

  setInspection(active) {
    this.inspecting = active;
    this.applyFrame();
  }

  clearPans() {
    this.previewPan.x = this.previewPan.y = this.editorPan.x = this.editorPan.y = 0;
  }

  resetPan({ both = false } = {}) {
    if (both) this.clearPans();
    else this.panX = this.panY = 0;
    this.applyFrame();
    this.dispatchEvent({ type: 'change' });
  }

  applyFrame() {
    const { clientWidth: w, clientHeight: h } = this.domElement;
    if (!w || !h) return;
    const { scale, x, y } = this.frame;
    const usePan = !this.inspecting;
    const dx = x + (usePan ? this.panX * w : 0);
    const dy = y + (usePan ? this.panY * h : 0);
    if (scale === 1 && !dx && !dy) this.previewCamera.clearViewOffset();
    else this.previewCamera.setViewOffset(w * scale, h * scale,
      (scale - 1) * w / 2 - dx, (scale - 1) * h / 2 - dy, w, h);
  }
}
