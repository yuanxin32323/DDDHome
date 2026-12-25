import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { state } from './state.js';
import { scene, orthoCamera, requestRender } from './scene.js';
import { computeBoundsFromWalls } from './entities.js';
import { isFloorSceneReady, captureCurrentFloorData } from './floors.js';
import { setViewMode } from './view.js';
import { loadFloorPlanFile, rotateFloorPlan } from './ai-image.js';
import { createPlanCanvas } from './ai-plan-canvas.js';
import { calibrationScale } from './ai-floor-plan.js';
import { toast } from './utils.js';

// Local drawing aid only. Neither the model tree nor the floor snapshots own it.
export function initPlanUnderlay(button) {
  const plans = new Map();
  let mesh, active;
  const layer = 29;
  orthoCamera.layers.enable(layer);

  function sync() {
    const plan = plans.get(state.activeFloorId);
    const show = plan?.visible && state.editMode && state.viewMode === 'plan' && isFloorSceneReady();
    button.classList.toggle('has-underlay', !!plan);
    if (active === (show ? plan : undefined)) return;
    if (mesh) {
      mesh.removeFromParent();
      mesh.material.map.dispose();
      mesh.material.dispose();
      mesh.geometry.dispose();
      mesh = null;
    }
    active = show ? plan : undefined;
    if (active) {
      const { canvas, scale, x, z, transparency } = active;
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      mesh = new Mesh(new PlaneGeometry(canvas.width * scale, canvas.height * scale),
        new MeshBasicMaterial({ map: texture, transparent: true, opacity: 1 - transparency / 100,
          depthWrite: false, toneMapped: false, fog: false }));
      mesh.name = 'plan-underlay';
      mesh.layers.set(layer); // Main orthographic camera only, never the mini preview.
      mesh.raycast = () => {};
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -(active.angle || 0) * Math.PI / 180;
      mesh.position.set(x, 0, z); // Floor top is -.004, drawing grid is .03.
      scene.add(mesh);
    }
    requestRender();
  }

  const dialog = document.createElement('dialog');
  dialog.id = 'plan-underlay';
  dialog.setAttribute('aria-labelledby', 'underlay-title');
  dialog.innerHTML = `
    <header>
      <div><h2 id="underlay-title">户型底图</h2><p>仅本页本层可用，不上传、不随户型保存。刷新后清除。</p></div>
      <button type="button" id="underlay-choose">选择图片</button>
      <input type="file" id="underlay-file" accept="image/png,image/jpeg,image/webp" hidden>
    </header>
    <div id="underlay-content" hidden>
      <section>
        <div class="underlay-tools" role="group" aria-label="图纸视图">
          <button type="button" id="underlay-zoom-out" aria-label="缩小图纸">−</button>
          <button type="button" id="underlay-fit" title="显示整张图纸">适应</button>
          <button type="button" id="underlay-zoom-in" aria-label="放大图纸">＋</button>
          <button type="button" id="underlay-pan" aria-pressed="false">平移</button>
          <button type="button" id="underlay-rotate" title="顺时针旋转图纸">旋转 90°</button>
        </div>
        <svg id="underlay-canvas" xmlns="http://www.w3.org/2000/svg" aria-label="底图比例校准区"></svg>
      </section>
      <aside>
        <h3>两点校准</h3>
        <p id="underlay-hint" aria-live="polite"></p>
        <button type="button" id="underlay-reset">重新选点</button>
        <label for="underlay-length">两点实际距离（米）</label>
        <input type="number" id="underlay-length" min="0.05" max="500" step="any" inputmode="decimal" placeholder="例如 3.6">
        <output id="underlay-size" for="underlay-length"></output>
        <label for="underlay-transparency">透明度 <output id="underlay-value"></output></label>
        <input type="range" id="underlay-transparency" min="0" max="95" step="1">
        <label><input type="checkbox" id="underlay-visible"> 在平面中显示底图</label>
        <details><summary>精确对齐 · 坐标与角度</summary>
          <label>中心 X（米）<input type="number" id="underlay-x" step="0.01"></label>
          <label>中心 Z（米）<input type="number" id="underlay-z" step="0.01"></label>
          <label>顺时针角度（°）<input type="number" id="underlay-angle" step="0.1"></label>
          <button type="button" id="underlay-align">用校准线对齐墙体</button>
          <p>将两个校准点对准下方选中墙的两端。请先核对墙长与标定距离。</p>
          <select id="underlay-wall" aria-label="对齐目标墙"></select>
        </details>
      </aside>
    </div>
    <p id="underlay-status" role="status"></p>
    <footer>
      <button type="button" id="underlay-remove" hidden>移除底图</button>
      <button type="button" id="underlay-cancel">取消</button>
      <button type="button" id="underlay-apply" disabled>应用到平面</button>
    </footer>`;
  document.body.append(dialog);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', dialog.id);
  const ui = id => dialog.querySelector('#underlay-' + id);
  let draft, floorId, image, pan, generation = 0;
  const view = createPlanCanvas(ui('canvas'), {
    calibrate(point) {
      draft.points = draft.points.length === 2 ? [point] : [...draft.points, point];
      draw();
    },
  });
  function checkScale() {
    if (!draft) return;
    const { points: [a, b], canvas: { width, height } } = draft;
    const metres = ui('length').valueAsNumber;
    const scale = calibrationScale({ a, b, metres, confirmed: true }, width, height);
    ui('hint').textContent = pan ? '拖动图纸。再点「平移」继续选点。'
      : !a ? '在图上点选一段已知长度的起点。'
      : !b ? '再点这段长度的终点。'
      : Math.hypot(a.x - b.x, a.y - b.y) < 5 ? '两点太近，请重新选点。' : '已选两点。输入它们之间的实际距离。';
    ui('size').textContent = scale ? `图纸 ${(width * scale).toFixed(2)} × ${(height * scale).toFixed(2)} 米` : '距离范围 0.05 – 500 米';
    ui('apply').disabled = !scale;
    ui('reset').disabled = !a;
    return scale;
  }
  function draw() {
    const { canvas: { width, height }, points } = draft;
    ui('pan').setAttribute('aria-pressed', String(pan));
    view.draw({ image, width, height, mode: pan ? 'pan' : 'calibrate', calibrationPoints: points });
    checkScale();
  }
  function showDraft(plan) {
    draft = plan;
    pan = false;
    dialog.classList.toggle('has-image', !!plan);
    ui('content').hidden = !plan;
    ui('choose').textContent = plan ? '更换图片' : '选择图片';
    ui('apply').disabled = true;
    ui('status').textContent = plan ? '滚轮或双指缩放 · 展开精确对齐可设置底图位置' : '支持 PNG、JPEG 或 WebP，文件不超过 20 MB。';
    if (!plan) return;
    // This small local preview is used only inside the calibration dialog.
    image = plan.canvas.toDataURL('image/jpeg', .9);
    ui('length').value = plan.metres ?? '';
    ui('transparency').value = plan.transparency;
    ui('value').textContent = plan.transparency + '%';
    ui('visible').checked = plan.visible;
    const bounds = computeBoundsFromWalls() || state.floorBounds;
    ui('x').value = plan.x ?? (bounds ? (bounds.minX+bounds.maxX)/2 : 0);
    ui('z').value = plan.z ?? (bounds ? (bounds.minZ+bounds.maxZ)/2 : 0);
    ui('angle').value = plan.angle ?? 0;
    const walls = captureCurrentFloorData().walls;
    ui('wall').replaceChildren(...walls.flatMap((w,i) => [false,true].map(reverse =>
      new Option((i+1)+' · '+(w.name || '墙')+' '+Math.hypot(w.x2-w.x1,w.z2-w.z1).toFixed(2)+'m '+(reverse?'反向':'正向'), i*2+Number(reverse)))));
    ui('align').disabled = !walls.length;
    ui('align').onclick=()=>{
      const scale = checkScale();
      if (!scale) return;
      const n = Number(ui('wall').value), wall = walls[Math.floor(n/2)];
      const [a,b]=draft.points;
      const from = n%2 ? [wall.x2,wall.z2] : [wall.x1,wall.z1];
      const vx = (wall.x2-wall.x1)*(n%2?-1:1), vz = (wall.z2-wall.z1)*(n%2?-1:1);
      const angle = Math.atan2(vz,vx)-Math.atan2(b.y-a.y,b.x-a.x);
      const x = (a.x-draft.canvas.width/2)*scale, z=(a.y-draft.canvas.height/2)*scale;
      ui('angle').value = angle*180/Math.PI;
      ui('x').value = from[0]-x*Math.cos(angle)+z*Math.sin(angle);
      ui('z').value = from[1]-x*Math.sin(angle)-z*Math.cos(angle);
      ui('status').textContent = '已按墙体起点与方向对齐 · 长度偏差 '+Math.abs(Math.hypot(vx,vz)-ui('length').valueAsNumber).toFixed(3)+' 米';
    };
    view.reset();
    draw();
  }
  ui('choose').onclick = () => ui('file').click();
  ui('file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const token = ++generation;
    ui('content').inert = true;
    ui('apply').disabled = true;
    ui('status').textContent = '正在读取本地图片…';
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ||
          !(/^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name))) {
        throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
      }
      if (file.size > 20 * 1024 * 1024) throw new Error('图片不能超过 20 MB。');
      const source = await loadFloorPlanFile(file);
      // A tracing underlay must retain the complete sheet, independent of AI framing.
      const canvas = await source.page(1, { autoCrop: false }).finally(() => source.dispose());
      if (generation !== token || !dialog.open) return;
      showDraft({ canvas, points: [], transparency: 45, visible: true });
    } catch (error) {
      if (generation === token && dialog.open) ui('status').textContent = error.message;
    } finally {
      if (generation === token && dialog.open) {
        ui('content').inert = false;
        checkScale();
      }
    }
  };
  ui('zoom-in').onclick = view.zoomIn;
  ui('zoom-out').onclick = view.zoomOut;
  ui('fit').onclick = view.fit;
  ui('pan').onclick = () => { pan = !pan; draw(); };
  ui('reset').onclick = () => { draft.points = []; pan = false; draw(); };
  ui('rotate').onclick = () => {
    const { canvas, points } = draft;
    showDraft({ ...draft, x:ui('x').valueAsNumber, z:ui('z').valueAsNumber, angle:ui('angle').valueAsNumber,
      canvas: rotateFloorPlan(canvas), points: points.map(p => ({ x: canvas.height - p.y, y: p.x })),
      metres: ui('length').value, transparency: ui('transparency').valueAsNumber, visible: ui('visible').checked });
  };
  ui('length').oninput = checkScale;
  ui('transparency').oninput = event => { ui('value').textContent = event.target.value + '%'; };
  ui('cancel').onclick = () => dialog.close();
  ui('remove').onclick = () => { plans.delete(floorId); dialog.close(); sync(); };
  ui('apply').onclick = () => {
    const scale = checkScale();
    if (!scale || !state.editMode || floorId !== state.activeFloorId || !isFloorSceneReady()) return;
    const [x,z,angle] = ['x','z','angle'].map(id=>ui(id).valueAsNumber);
    if (![x,z,angle].every(Number.isFinite)) { ui('status').textContent='请填写有效的坐标和角度'; return; }
    plans.set(floorId, { ...draft, scale, x,z,angle, metres: ui('length').valueAsNumber,
      transparency: ui('transparency').valueAsNumber, visible: ui('visible').checked });
    dialog.close();
    if (state.viewMode !== 'plan') setViewMode('plan', { instant: true, silent: true });
    sync();
  };
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    generation++;
    view.clear();
    draft = image = null;
  });
  button.addEventListener('click', () => {
    if (!state.editMode || dialog.open) return;
    if (!isFloorSceneReady()) return toast('楼层切换中，请稍后再试', 'warn');
    generation++;
    ui('content').inert = false;
    floorId = state.activeFloorId;
    const plan = plans.get(floorId);
    ui('remove').hidden = !plan;
    showDraft(plan && { ...plan });
    dialog.showModal();
  });

  // The floor store is cloned on save. Only the stable ID identifies a sheet.
  function refresh() {
    if (dialog.open && (!state.editMode || state.activeFloorId !== floorId)) dialog.close();
    for (const id of plans.keys()) if (!state.floorsStore.some(f => f.id === id)) plans.delete(id);
    sync();
  }
  document.addEventListener('layout-replaced', () => {
    plans.clear();
    if (dialog.open) dialog.close();
    sync();
  });
  for (const event of ['floor-metadata-change', 'floor-scene-ready', 'device-edit-mode-change']) {
    document.addEventListener(event, () => queueMicrotask(refresh));
  }
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
