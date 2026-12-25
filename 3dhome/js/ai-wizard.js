import { aiRequest } from './ai-api.js';
import { loadFloorPlanFile, rotateFloorPlan, cropFloorPlan, imagePayload, canvasFromImage } from './ai-image.js';
import { studioMarkup } from './ai-studio.js';
import { renderReview } from './ai-review.js';
import { readPlanInk } from './ai-wall-profile.js';
import { refinePlan } from './ai-plan-alignment.js';
import { calibrationScale, compileFloorDraft } from './ai-floor-plan.js';
import { turnFurniture, changeFurnitureType } from './furniture-orientation.js';
import { createAiPreview, furnitureMetrics } from './ai-preview.js';
import { createPlanCanvas } from './ai-plan-canvas.js';
import { renderAiInspector } from './ai-inspector.js';
import { state } from './state.js';
import { setTool, setEditMode } from './editor.js';
import { prepareAiFloorAppend, applyLayout } from './floors.js';
import { appendAiFloor, hasPendingAiAppend } from './storage.js';
import { fitCameraToLayout } from './view.js';
import { FURNITURE_CATALOG } from './defaults.js';
import { nextAreaName } from './areas.js';

let dialog, view, preview, source, sourceCanvas, image, recognition, calibration = null, selected = null, compiled;
let job = null, step = 1, mode = 'select', crop = null, calibrationPoints = [], processing = false;
let polling = 0, pollEpoch = 0, draftTimer = 0, renderFrame = 0, draftQueue = Promise.resolve(), draftConflict = false, draftDirty = false;
let settingsLoaded = false, sourceGeneration = 0, returnFocus, closing = false;
let undo = [], redo = [];
let panel = 'plan', originalOnly = false, supportsLayered = false;
let cropPending = false, installedPage = '1', savedConnection = null, savingSettings = false;
let clientLogs = [], renderedLogs = '';
const $ = id => document.getElementById(id);
const isRunning = () => ['queued', 'running'].includes(job?.status);
function uploadBlocker() {
  if (!supportsLayered) return '当前服务尚未更新，请重启本地 DDDHome 后刷新。';
  if (savingSettings) return '正在保存连接设置…';
  if (!savedConnection?.baseUrl || !savedConnection.model) return '请先在设置中保存服务地址和模型。';
  if ($('ai-base-url').value.trim() !== savedConnection.baseUrl || $('ai-model').value.trim() !== savedConnection.model ||
      $('ai-api-key').value || $('ai-no-key').checked) return '连接设置尚未保存，请先保存或重新载入设置。';
  if (cropPending) return '请先应用或取消裁切。';
  return '';
}
const options = () => ({ autoRepair: $('ai-auto-repair').checked, autoOrient: $('ai-auto-orient').checked,
  includeFurniture: $('ai-include-furniture').checked });
const snapshot = () => ({ ...options(), recognition: structuredClone(recognition), calibration: structuredClone(calibration), name: $('ai-floor-name').value, floorHeight: Number($('ai-floor-height').value) });

function message(text, error = false) {
  $('ai-status').textContent = text;
  $('ai-status').classList.toggle('ai-error', error);
  $('ai-status').setAttribute('role', error ? 'alert' : 'status');
}
function renderLogs() {
  const entries = [...(job?.logs || []), ...clientLogs].sort((a, b) => a.at.localeCompare(b.at)).slice(-100);
  const signature = JSON.stringify(entries);
  if (signature === renderedLogs) return;
  renderedLogs = signature;
  const log = $('ai-log-output');
  const following = log.scrollTop + log.clientHeight >= log.scrollHeight - 24;
  const rows = entries.map(entry => {
    const row = document.createElement('li'); row.dataset.level = entry.level;
    const time = document.createElement('time'); time.dateTime = entry.at;
    time.textContent = new Date(entry.at).toLocaleTimeString('zh-CN', { hour12: false });
    const text = document.createElement('span'); text.textContent = entry.message;
    row.append(time, text); return row;
  });
  $('ai-log-lines').replaceChildren(...rows);
  $('ai-log-empty').hidden = entries.length > 0;
  $('ai-log-count').textContent = entries.length ? entries.length + ' 条' : '等待开始';
  if (following) log.scrollTop = log.scrollHeight;
}
function logEvent(text, level = 'info') {
  clientLogs.push({ at: new Date().toISOString(), stage: 'client', level, message: text });
  clientLogs = clientLogs.slice(-30); renderLogs();
}
function remember() {
  if (!recognition) return;
  undo.push(snapshot()); if (undo.length > 40) undo.shift(); redo = [];
}
function restore(value) {
  recognition = structuredClone(value.recognition); calibration = structuredClone(value.calibration);
  $('ai-floor-name').value = value.name || 'AI 户型'; $('ai-floor-height').value = value.floorHeight ?? 2.4;
  calibrationPoints = calibration ? [calibration.a, calibration.b] : [];
  $('ai-auto-repair').checked = value.autoRepair !== false;
  $('ai-auto-orient').checked = value.autoOrient !== false;
  $('ai-include-furniture').checked = value.includeFurniture !== false;
  selected = null; originalOnly = false; mode = calibration ? 'pan' : 'calibrate';
  $('ai-dimension').value = '';
  syncCalibrationFields(); refresh(); rebuildInspector();
}
function queueDraftSave() {
  if (job?.status !== 'ready' || !recognition) return;
  clearTimeout(draftTimer);
  draftDirty = true;
  if (draftConflict) return;
  $('ai-draft-retry').hidden = true;
  $('ai-draft-save').textContent = '草稿待保存';
  draftTimer = setTimeout(() => { void flushDraft(); }, 400);
}
function showDraftConflict() {
  draftDirty = draftConflict = true;
  $('ai-draft-conflict').hidden = false;
  $('ai-draft-retry').hidden = true;
  $('ai-draft-save').textContent = '草稿已在其他页面更新，请选择要使用的版本。';
  syncButtons();
}
function flushDraft() {
  clearTimeout(draftTimer); draftTimer = 0;
  if (!draftDirty || draftConflict) return draftQueue;
  const id = job.id;
  const operation = draftQueue.then(async () => {
    if (job?.id !== id || job.status !== 'ready' || !draftDirty || draftConflict) return;
    const draft = snapshot();
    try {
      if (!(draft.floorHeight >= 1 && draft.floorHeight <= 10)) throw new Error('请填写 1 到 10 米之间的层高');
      const result = await aiRequest(`jobs/${id}/draft`, { method: 'PUT', body: { draft, draftRevision: job.draftRevision } });
      if (job?.id !== id) return;
      job.draftRevision = result.draftRevision;
      job.draft = draft;
      draftDirty = JSON.stringify(draft) !== JSON.stringify(snapshot());
      $('ai-draft-retry').hidden = true;
      $('ai-draft-save').textContent = draftDirty ? '正在保存后续修改' : '草稿已保存到本地项目';
    } catch (error) {
      if (job?.id !== id) return;
      if (error.code === 'draft_conflict') return showDraftConflict();
      $('ai-draft-retry').hidden = false;
      $('ai-draft-save').textContent = `草稿未保存：${error.message}。修改仅在当前页面，刷新会丢失。`;
    }
  });
  draftQueue = operation.catch(() => {});
  return operation;
}
async function ensureDraftSaved() {
  await flushDraft();
  if (!draftDirty) return;
  setStep(3);
  throw new Error(draftConflict ? '请先处理草稿同步冲突' : '草稿尚未保存，请检查修改并重试保存');
}
function syncButtons() {
  const busy = processing || isRunning() || state.aiApplying;
  const pending = hasPendingAiAppend();
  $('ai-review').inert = pending || processing || !!state.aiApplying;
  $('ai-visuals').inert = pending || processing || !!state.aiApplying;
  const blocker = uploadBlocker();
  $('ai-generate').disabled = !sourceCanvas || busy || !!blocker;
  $('ai-connection-hint').textContent = blocker;
  $('ai-connection-hint').hidden = !blocker || cropPending || isRunning();
  $('ai-skip').hidden = !(job?.status === 'running' && job.mode === 'layered' && job.recognition);
  $('ai-skip').disabled = processing;
  $('ai-progress').hidden = step !== 2 || !isRunning();
  $('ai-phase').textContent = job?.recognition ? '结构已就绪，正在匹配家具…' : '正在识别墙体、门窗和区域…';
  $('ai-file-details').hidden = !sourceCanvas;
  $('ai-upload-label').textContent = isRunning() ? '识别进度' : !sourceCanvas ? '上传图纸' : step === 1 ? '返回图纸' : '替换图纸';
  $('ai-empty').hidden = step !== 2 || !!sourceCanvas || isRunning();
  $('ai-stage').hidden = step === 2 && !sourceCanvas;
  $('ai-upload').inert = busy;
  $('ai-browse').disabled = busy;
  $('ai-scale-fields').hidden = !!calibration;
  $('ai-recalibrate').hidden = !calibration;
  $('ai-confirm-calibration').disabled = calibrationPoints.length !== 2 || !Number($('ai-cal-length').value);
  $('ai-results').hidden = !calibration || !!selected;
  $('ai-selection').hidden = !selected;
  const warning = selected?.kind === 'furniture' && compiled?.issues.find(v =>
    v.level === 'warning' && v.kind === 'furniture' && v.id === selected.id);
  $('ai-selection-warning').hidden = !warning;
  $('ai-selection-warning').textContent = warning ? warning.message : '';
  $('ai-advanced').hidden = !calibration || !!selected;
  $('ai-calibration').hidden = !!selected;
  $('ai-history').hidden = !undo.length && !redo.length;
  $('ai-crop-box').hidden = !cropPending;
  $('ai-use-dimension').disabled = $('ai-dimension').value === '';
  $('ai-apply').disabled = busy || !compiled?.canApply || !['ready', 'applied'].includes(job?.status) || draftConflict;
  $('ai-cancel-job').hidden = !isRunning();
  $('ai-cancel-job').disabled = processing || state.aiApplying;
  $('ai-file').disabled = busy; $('ai-pdf-page').disabled = busy;
  for (const id of ['ai-rotate', 'ai-crop-select', 'ai-crop-apply']) $(id).disabled = busy || !sourceCanvas;
  $('ai-close').disabled = !!state.aiApplying;
  $('ai-draft-undo').disabled = !undo.length || busy; $('ai-draft-redo').disabled = !redo.length || busy;
  for (const button of dialog.querySelectorAll('[data-ai-step]')) {
    const value = Number(button.dataset.aiStep);
    button.disabled = processing || savingSettings || !!state.aiApplying || pending || (value === 3 && !recognition);
    button.setAttribute('aria-current', value === step ? 'step' : 'false');
  }
  $('ai-generate').hidden = step !== 2 || isRunning() || !sourceCanvas || ['failed','interrupted','cancelled'].includes(job?.status);
  $('ai-apply').hidden = step !== 3;
  if (pending) { $('ai-apply').textContent = '确认新建结果'; $('ai-query').hidden = false; }
  $('ai-next').hidden = step !== 1;
  $('ai-next').disabled = processing || savingSettings;
  $('ai-retry').hidden = !['failed', 'interrupted', 'cancelled'].includes(job?.status);
  $('ai-retry').disabled = busy || !sourceCanvas || !!blocker;
  for (const id of ['ai-plan-pan', 'ai-plan-fit']) $(id).disabled = !image?.width;
  syncPlanView(view.getView());
  syncPanels();
}
function syncPlanView(value) {
  $('ai-plan-zoom').textContent = `${value.percent}%`;
  $('ai-plan-zoom-in').disabled = !image?.width || !value.canZoomIn;
  $('ai-plan-zoom-out').disabled = !image?.width || !value.canZoomOut;
  $('ai-plan-pan').setAttribute('aria-pressed', String(mode === 'pan'));
}
function syncPanels() {
  const review = step === 3;
  const target = review && calibration ? panel : 'plan';
  $('ai-view-tabs').hidden = !review || !calibration;
  $('ai-stage').dataset.view = target;
  $('ai-plan-panel').hidden = target === 'model';
  $('ai-preview-panel').hidden = target === 'plan';
  $('ai-original').hidden = target === 'model' || !image?.image;
  $('ai-original').setAttribute('aria-pressed', String(originalOnly));
  for (const b of $('ai-view-tabs').querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === target));
  $('ai-plan-caption').textContent = !review ? '发送范围' : !calibration ? '尺寸标定' : originalOnly ? '原图' : '校正图';
  $('ai-plan-svg').style.cursor = mode === 'pan' ? 'grab' : ['calibrate','crop'].includes(mode) ? 'crosshair' : '';
  $('ai-plan-hint').textContent = mode === 'pan' && review && calibration && !originalOnly ? '拖动平移 · 点选对象编辑 · 滚轮或双指缩放' :
    mode === 'calibrate' ? ($('ai-cal-snap').checked
    ? '选取两端 · 靠近标注或墙线自动吸附，按住 Alt 可临时关闭' : '选取已知距离的两个端点 · 自由选点') :
    mode === 'crop' ? '拖出要保留的范围，再应用裁切' :
    review && calibration && !originalOnly ? (compiled?.floor?.furniture.length ? '箭头指向正面 · 点家具可翻转 · 选中后拖动' : '点击对象编辑 · 选中后可拖动 · 滚轮或双指缩放') : '滚轮或双指缩放 · 平移模式拖动';
}
function showPanel(target) {
  view.cancel(); panel = target; mode = target === 'plan' ? 'pan' : 'select'; originalOnly = false;
  if (target === 'model') { selected = null; rebuildInspector(); }
  syncButtons(); drawPlan(); renderPreview();
}
function drawPlan() {
  let shown = null;
  if (step === 3 && !originalOnly && calibration) {
    shown = compiled?.displayRecognition || recognition;
    if (selected && !shown[selected.kind]?.some(v => v.id === selected.id)) {
      const pending = recognition[selected.kind]?.find(v => v.id === selected.id);
      if (pending) shown = { ...shown, [selected.kind]: [...(shown[selected.kind] || []), pending] };
    }
  } else if (step === 3 && !image?.image) shown = recognition;
  else if (step === 2 && isRunning()) shown = job.recognition;
  view.draw({ ...image, recognition: shown, selection: selected, mode,
    snapSource: mode === 'calibrate' && $('ai-cal-snap').checked ? recognition : null,
    calibrationPoints: step === 3 && !calibration ? calibrationPoints : [], crop: step === 2 ? crop : null });
}
function renderPreview(reset = false) {
  if (step !== 3 || !dialog.open || $('ai-preview-panel').hidden) return;
  try {
    preview ||= createAiPreview($('ai-preview-canvas'));
    preview.update(compiled?.floor, { reset });
    $('ai-preview-failure').hidden = true;
  } catch { $('ai-preview-failure').hidden = false; }
}
function selectItem(selection, focus = false) {
  selected = selection && { kind: selection.kind, id: selection.id };
  if (selected) { panel = panel === 'compare' && !focus ? 'compare' : 'plan'; originalOnly = false; mode = 'select'; }
  else if (calibration && panel === 'plan') mode = 'pan';
  rebuildInspector(); syncButtons(); drawPlan();
  $('ai-review').scrollTop = 0;
  if (selected && focus) view.focus(selected);
}
function assignModels(ids, type) {
  remember();
  for (const f of recognition.furniture) if (ids.includes(f.id)) Object.assign(f, changeFurnitureType(f, type));
  refresh(); queueDraftSave();
}
function selectedFurniture() {
  if (selected?.kind !== 'furniture') return null;
  return recognition?.furniture.find(f => f.id === selected.id);
}
function shownFurniture() {
  const original = selectedFurniture();
  return original && (compiled?.displayRecognition.furniture.find(f => f.id === original.id) || original);
}
function setFacing(flip) {
  const item = selectedFurniture();
  if (!item) return;
  remember();
  // Start from the visible pose (including a corrected width/depth pair).
  if (flip) Object.assign(item, turnFurniture(shownFurniture(), 180), { facingLocked: true });
  else item.facingLocked = false;
  refresh(); rebuildInspector(); queueDraftSave();
}
function rebuildInspector() {
  const visible = shownFurniture();
  const data = visible ? { ...recognition, furniture: [visible] } : recognition;
  renderAiInspector($('ai-inspector'), selected, data, { scale: compiled?.scale,
    flip: () => setFacing(true), resetFacing: () => setFacing(false),
    floorHeight: Number($('ai-floor-height').value) || 2.4, metrics: type => FURNITURE_CATALOG.some(v => v.type === type) ? furnitureMetrics(type) : null,
    change(key, value, rerender) {
      const item = recognition?.[selected?.kind]?.find(v => v.id === selected.id);
      if (!item) return;
      remember();
      if (selected.kind === 'furniture' && key === 'type') {
        Object.assign(item, changeFurnitureType(shownFurniture(), value));
      } else {
        if (selected.kind === 'furniture' && ['width', 'depth', 'rotation'].includes(key)) {
          Object.assign(item, shownFurniture());
          if (key === 'rotation') item.facingLocked = true;
        }
        item[key] = value;
      }
      refresh(); queueDraftSave();
      if (rerender) rebuildInspector();
      return shownFurniture();
    }, remove() {
      if (!selected) return;
      remember(); recognition[selected.kind] = recognition[selected.kind].filter(v => v.id !== selected.id); selected = null;
      refresh(); rebuildInspector(); queueDraftSave();
    } });
}
function refresh({ reset = false } = {}) {
  if (recognition) {
    compiled = compileFloorDraft(recognition, { ...options(), calibration, name: $('ai-floor-name').value,
      floorHeight: Number($('ai-floor-height').value), furnitureMetrics });
    const { errors, inferred, furnitureChecks } = renderReview($, compiled, recognition, v => selectItem(v, true), assignModels);
    $('ai-scale-state').textContent = calibration
      ? '已标定 ' + calibration.metres + ' 米 · 层高请按实物核对'
      : calibrationPoints.length === 1 ? '已选起点，请点选终点。'
        : calibrationPoints.length === 2 ? '请核对图上红线与实际距离。' : '在图上点一段已知长度的两端，建议选择长墙。';
    if (!state.aiApplying && !hasPendingAiAppend() && step === 3 && job?.status === 'ready') {
      if (!calibration) message('请先确认一段真实长度，确定整层比例。');
      else if (!compiled.canApply) message(compiled.issues.find(item => item.level === 'error')?.message || '请检查楼层参数。', true);
      else if (errors) message('有 ' + errors + ' 项待校正，仍可生成新楼层，进入编辑器后继续调整。', true);
      else {
        const hints = [furnitureChecks && ('家具需核对 ' + furnitureChecks + ' 项'), compiled.skippedFurniture.length && ('跳过 ' + compiled.skippedFurniture.length + ' 件未匹配家具'),
          inferred && (inferred + ' 处门窗为推测')].filter(Boolean);
        message((hints.length ? hints.join('，') + '。' : '') + '只新增楼层，原有布局不变。');
      }
    }
  } else compiled = null;
  syncButtons(); drawPlan(); renderPreview(reset);
}
function scheduleRefresh() {
  if (!renderFrame) renderFrame = requestAnimationFrame(() => { renderFrame = 0; refresh(); });
}
function setStep(next) {
  if (hasPendingAiAppend() && next !== 3) return;
  if (next === 3 && !recognition) return;
  step = next; mode = 'select'; view.cancel();
  if (step === 3 && calibration && panel === 'plan' && !selected) mode = 'pan';
  if (step === 2 && cropPending) mode = 'crop';
  dialog.dataset.step = String(step);
  $('ai-settings').hidden = step !== 1; $('ai-upload').hidden = step !== 2; $('ai-review').hidden = step !== 3;
  $('ai-visuals').hidden = step === 1;
  if (step === 2) message(sourceCanvas ? '请确认图纸范围，识别不会改动已有楼层。' : '选择一张图纸，自动定位户型。');
  if (step === 1) message('连接配置保存在本地，之后可以直接上传图纸。');
  if (step === 3 && !calibration && !recognition.dimensions.length && calibrationPoints.length < 2) mode = 'calibrate';
  $('ai-log-panel').hidden = step === 1 || !job?.logs?.length && !clientLogs.length;
  $('ai-review').scrollTop = 0;
  if (step !== 3) { preview?.dispose(); preview = null; }
  refresh(); rebuildInspector();
  renderLogs();
}
function syncCalibrationFields() {
  const points = calibrationPoints.length === 2 ? calibrationPoints : [{ x: (image?.width || 100) * .1, y: (image?.height || 100) * .1 }, { x: (image?.width || 100) * .9, y: (image?.height || 100) * .1 }];
  ['a', 'b'].forEach((name, i) => { $(`ai-cal-${name}x`).value = (points[i].x / (image?.width || 100) * 100).toFixed(2); $(`ai-cal-${name}y`).value = (points[i].y / (image?.height || 100) * 100).toFixed(2); });
  $('ai-cal-length').value = calibration?.metres ?? '';
}
function dimensionOptions() {
  const select = $('ai-dimension'); select.replaceChildren(new Option('选择图中识别到的尺寸', ''));
  for (const [i, item] of (recognition?.dimensions || []).entries()) select.append(new Option(`${item.name || `尺寸 ${i + 1}`} · ${item.lengthMeters} 米`, String(i)));
  $('ai-dimension-row').hidden = !recognition?.dimensions?.length;
  if (recognition?.dimensions?.length && !calibration) {
    select.value = String(recognition.dimensions.reduce((best, item, i, list) => {
      const len = v => Math.hypot(v.x2 - v.x1, v.y2 - v.y1);
      return len(item) > len(list[best]) ? i : best;
    }, 0));
    select.onchange();
  }
}
function installImage(canvas) {
  view.clear();
  image = imagePayload(canvas, { preview: true }); sourceCanvas = canvas; crop = null; mode = 'select';
  installedPage = $('ai-pdf-page').value || '1'; cropPending = false;
  for (const [id, value] of [['ai-crop-left', 0], ['ai-crop-top', 0], ['ai-crop-right', 100], ['ai-crop-bottom', 100]]) $(id).value = value;
  const info = canvas.planInfo;
  $('ai-crop-reset').hidden = !(source && info && (info.autoCropped || info.manualCropped || info.rotation));
  const label = info?.manualCropped ? '手动裁切' : info?.autoCropped ? '已自动裁切' : '完整图纸';
  $('ai-image-info').textContent = label + ' · ' + image.width + ' × ' + image.height;
  $('ai-log-panel').open = false;
  refresh();
}
function invalidateRecognition() {
  clearTimeout(draftTimer); stopPolling();
  originalOnly = false; panel = 'plan'; compiled = null; recognition = null; calibration = null; calibrationPoints = []; selected = null; job = null; undo = []; redo = [];
  draftConflict = draftDirty = false;
  $('ai-draft-save').textContent = '';
  $('ai-draft-conflict').hidden = $('ai-draft-retry').hidden = $('ai-query').hidden = true;
}
async function replaceImage(createCanvas) {
  if (processing || isRunning()) return;
  processing = true; syncButtons();
  try {
    await ensureDraftSaved();
    const canvas = await createCanvas();
    invalidateRecognition(); installImage(canvas); message('检查图纸范围后开始识别。');
  } catch (error) { $('ai-pdf-page').value = installedPage; message(error.message, true); }
  finally { processing = false; syncButtons(); }
}
async function loadFile(file) {
  if (!file || processing || isRunning()) return;
  const generation = ++sourceGeneration;
  processing = true; syncButtons(); message('正在准备文件…');
  try {
    await ensureDraftSaved();
    const loaded = await loadFloorPlanFile(file);
    let canvas;
    try { canvas = await loaded.page(1); } catch (error) { await loaded.dispose(); throw error; }
    if (generation !== sourceGeneration) { await loaded.dispose(); return; }
    await source?.dispose(); source = loaded;
    invalidateRecognition();
    const pages = $('ai-pdf-page'); pages.replaceChildren();
    for (let page = 1; page <= loaded.pages; page++) pages.append(new Option(`第 ${page} 页`, String(page)));
    $('ai-pdf-row').hidden = loaded.pages === 1;
    $('ai-file-name').textContent = file.name;
    clientLogs = []; logEvent('图纸已在本机准备完成，可以开始识别');
    installImage(canvas); setStep(2); message('可以旋转或裁切户型区域，然后开始识别');
  } catch (error) { message(error.message, true); }
  finally { processing = false; syncButtons(); }
}
async function loadSettings() {
  try {
    const settings = await aiRequest('settings'); settingsLoaded = true;
    savedConnection = { baseUrl: settings.baseUrl, model: settings.model };
    $('ai-base-url').value = settings.baseUrl || ''; $('ai-model').value = settings.model || '';
    $('ai-api-key').value = ''; $('ai-api-key').placeholder = settings.hasApiKey ? '已设置；留空保留原密钥' : '填写 API Key（本地服务可不填）';
    $('ai-no-key').checked = false;
    $('ai-settings-state').textContent = settings.baseUrl ? '连接设置已载入' : '填写服务地址和模型后保存';
  } catch (error) { $('ai-settings-state').textContent = error.message; message(error.message, true); }
}
async function saveSettings() {
  savingSettings = true; $('ai-settings').inert = true; syncButtons();
  let result;
  try {
    result = await aiRequest('settings', { method: 'PUT', body: { baseUrl: $('ai-base-url').value.trim(), model: $('ai-model').value.trim(),
      apiKey: $('ai-api-key').value, clearApiKey: $('ai-no-key').checked } });
    savedConnection = { baseUrl: result.baseUrl, model: result.model };
    $('ai-base-url').value = result.baseUrl; $('ai-model').value = result.model;
  } finally {
    savingSettings = false; $('ai-settings').inert = false; syncButtons();
  }
  settingsLoaded = true; $('ai-api-key').value = ''; $('ai-no-key').checked = false;
  $('ai-api-key').placeholder = result.hasApiKey ? '已设置；留空保留原密钥' : '无密钥连接';
  $('ai-settings-state').textContent = '连接设置已保存到本地项目';
  return result;
}
async function settingsAction(action) {
  const buttons = [...$('ai-settings').querySelectorAll('button')]; buttons.forEach(b => b.disabled = true);
  try {
    await saveSettings();
    if (action === 'models') {
      const result = await aiRequest('models'); $('ai-models').replaceChildren();
      for (const id of result.models) $('ai-models').append(new Option(id, id));
      $('ai-settings-state').textContent = `已获取 ${result.models.length} 个模型；也可手动填写 ID，请选择支持图片的模型`;
    } else if (action === 'test') {
      $('ai-settings-state').textContent = '正在发送小型测试图片…';
      const result = await aiRequest('test', { method: 'POST', body: {}, timeout: 100000 });
      $('ai-settings-state').textContent = result.message;
    }
  } catch (error) { $('ai-settings-state').textContent = error.message; }
  finally { buttons.forEach(b => b.disabled = false); }
}
function stopPolling() { clearTimeout(polling); polling = 0; pollEpoch++; }
function loadSavedDraft() {
  draftDirty = draftConflict = false;
  $('ai-draft-conflict').hidden = $('ai-draft-retry').hidden = $('ai-query').hidden = true;
  $('ai-draft-save').textContent = job.draft ? '草稿已保存到本地项目' : '';
  $('ai-log-panel').open = false;
  $('ai-advanced').open = $('ai-fixes').open = $('ai-notes').open = $('ai-facing-notes').open = $('ai-unmatched').open = false;
  $('ai-query').hidden = true;
  panel = job.draft?.calibration ? 'model' : 'plan';
  const value = { recognition: job.recognition, calibration: null, name: 'AI 户型', floorHeight: 2.4, ...job.draft };
  // Apply the image pass once, before any user edits. Saved drafts are
  // authoritative, and undo must restore the exact provider coordinates.
  if (!job.draft && sourceCanvas) {
    let aligned;
    try { aligned = refinePlan(readPlanInk(sourceCanvas), value.recognition); }
    catch { logEvent('图纸线条分析不可用，保留模型识别结果', 'warning'); }
    if (aligned && (aligned.changes.length || aligned.added.length || aligned.windows)) {
      undo.push({ ...value });
      const summary = '按图对齐 ' + aligned.changes.length + ' 段墙、' + aligned.windows + ' 扇窗' +
        (aligned.added.length ? '，补充 ' + aligned.added.length + ' 扇待核对窗' : '');
      value.recognition = aligned.recognition;
      value.recognition.warnings = [summary + '，请对照原图核实。', ...value.recognition.warnings].slice(0, 30);
      logEvent(summary + '，可撤销恢复原始识别。');
    }
  }
  // Before explicit locks existed, only user edits changed the raw angle.
  // Keep those choices when opening a legacy draft, without rewriting it.
  if (job.draft && !Object.hasOwn(job.draft, 'autoOrient')) {
    const input = new Map(job.recognition.furniture.map(f => [f.id, f]));
    value.recognition = { ...value.recognition, furniture: value.recognition.furniture.map(f => {
      const original = input.get(f.id);
      const edited = (f.rotation ?? 0) !== (original?.rotation ?? 0);
      return edited && !Object.hasOwn(f, 'facingLocked') ? { ...f, facingLocked: true } : f;
    }) };
  }
  restore(value);
  dimensionOptions(); setStep(3);
  if (job.draft?.calibration) view.frameWalls();
}
async function pollJob(epoch = pollEpoch) {
  if (!job || epoch !== pollEpoch || !dialog.open) return;
  const id = job.id;
  try {
    const current = await aiRequest(`jobs/${id}`);
    if (epoch !== pollEpoch || job?.id !== id) return;
    job = current;
    renderLogs();
    if (job.status === 'ready') {
      loadSavedDraft();
      $('ai-log-panel').open = false;
      return;
    }
    if (['failed', 'interrupted', 'cancelled'].includes(job.status)) { message(job.error || '任务已取消，可以重新识别', true); syncButtons(); return; }
    if (job.recognition) drawPlan();
    message(job.status === 'queued' ? '任务已排队…' : job.recognition ? '已识别结构，可以跳过家具继续。' : '正在识别户型结构…');
    syncButtons();
    polling = setTimeout(() => { void pollJob(epoch); }, 1200);
  } catch (error) {
    if (epoch !== pollEpoch) return;
    message(`${error.message}。可点击“查询任务”恢复`, true); $('ai-query').hidden = false;
    logEvent('暂时无法查询任务进度，可点击“查询任务”继续；已有草稿保留', 'warning');
  }
}
async function generate() {
  if (!sourceCanvas || processing || isRunning()) return;
  if (uploadBlocker()) return message(uploadBlocker(), true);
  const previousJob = job;
  processing = true; syncButtons(); stopPolling();
  try {
    await ensureDraftSaved();
    job = null; clientLogs = []; $('ai-log-panel').open = false;
    logEvent('正在提交处理后的图纸到所选 AI 服务');
    message('正在提交图纸…');
    const payload = { ...imagePayload(sourceCanvas), expectedConnection: savedConnection, mode: dialog.querySelector('[name="ai-target"]:checked').value };
    const next = await aiRequest('jobs', { method: 'POST', body: payload });
    invalidateRecognition(); job = next; setStep(2);
    void pollJob();
  } catch (error) { job = previousJob; message(error.message, true); logEvent('图纸提交失败，请查看下方错误提示后重试', 'error'); }
  finally { processing = false; syncButtons(); }
}
async function restoreJob() {
  const { job: current, supportsLayered: layered } = await aiRequest('jobs/latest');
  supportsLayered = layered === true;
  if (!current) return false;
  job = current;
  if (['layered','structure'].includes(job.mode)) dialog.querySelector('[value="' + job.mode + '"][name="ai-target"]').checked = true;
  clientLogs = []; renderLogs();
  try { const result = await aiRequest(`jobs/${job.id}/image`); installImage(await canvasFromImage(result.image)); }
  catch { sourceCanvas = null; image = { width: job.width, height: job.height, image: null }; }
  if (job.status === 'ready') {
    loadSavedDraft();
    if (!image.image) message('原图不可用，已恢复识别线条。可按已知实长校正或重新上传。');
  } else { setStep(2); if (isRunning()) void pollJob(); else { message(job.error || '上次任务已取消，可重新上传并识别', true); syncButtons(); } }
  return true;
}
async function apply() {
  if (!compiled?.canApply || state.aiApplying || !job || !['ready', 'applied'].includes(job.status)) return;
  state.aiApplying = true; syncButtons(); message('正在加入本地项目…');
  logEvent('正在将当前编辑和新楼层一起保存到本地项目');
  try {
    if (!hasPendingAiAppend()) await ensureDraftSaved();
    const floor = structuredClone(compiled.floor), id = job.id;
    const current = prepareAiFloorAppend();
    const result = await appendAiFloor(current, (expectedRevision, currentLayout) => {
      if (job.supportsCurrentLayout !== true) throw Object.assign(new Error('本地应用仍在运行旧版本，请重新运行 npm start 并刷新页面；识别草稿已保留'), { status: 409, code: 'update_required' });
      return aiRequest(`jobs/${id}/apply`, { method: 'POST', body: { expectedRevision, draftRevision: job.draftRevision, currentLayout, floor, calibration, editable: true } });
    },
      layout => { applyLayout(layout); setEditMode(true); setTool('select'); fitCameraToLayout(); },
      async () => {
        const latest = await aiRequest(`jobs/${id}`);
        job.supportsCurrentLayout = latest.supportsCurrentLayout;
        return latest.status === 'applied' ? aiRequest(`jobs/${id}/apply`, { method: 'POST', body: {} }) : null;
      }, id);
    job.status = 'applied'; job.floorId = result.floorId;
    message('新楼层已加入本地项目');
    logEvent('新楼层已加入本地项目', 'success');
    $('ai-apply').textContent = '已新增楼层';
    state.aiApplying = false; await close();
  } catch (error) {
    if (error.code === 'draft_conflict') showDraftConflict();
    message(hasPendingAiAppend() ? `${error.message}。新建结果尚未确认，请重试查询；期间已暂停布局写入` : error.message, true);
    logEvent(hasPendingAiAppend() ? '新建结果尚未确认，请点击“确认新建结果”继续；已暂停其他布局写入' : '暂未新增楼层，草稿已保留；请查看下方错误提示', 'warning');
  }
  finally { state.aiApplying = false; syncButtons(); }
}
async function close() {
  if (state.aiApplying || closing) return;
  if (hasPendingAiAppend()) { message('新建结果尚未确认，请点击“确认新建结果”，或刷新页面重新同步', true); return; }
  closing = true; void flushDraft(); stopPolling(); view.cancel();
  preview?.dispose(); preview = null; dialog.close(); returnFocus?.focus({ preventScroll: true }); closing = false;
}

function init() {
  dialog = document.createElement('dialog'); dialog.id = 'ai-modeling-dialog'; dialog.setAttribute('aria-labelledby', 'ai-title');
  dialog.innerHTML = studioMarkup;
  document.body.append(dialog);
  view = createPlanCanvas($('ai-plan-svg'), {
    onViewChange: syncPlanView,
    select(value) { if (calibration) selectItem(value); },
    calibrate(point) {
      if (calibrationPoints.length >= 2) calibrationPoints = [];
      calibrationPoints.push(point);
      if (calibrationPoints.length === 2) mode = 'select';
      syncCalibrationFields(); refresh();
      if (calibrationPoints.length === 2) { $('ai-cal-length').focus(); message('已选两个端点，请填写实际长度并确认比例'); }
    }, crop(value) { crop = value; if (image) for (const [id, value] of [['left', Math.min(crop.a.x, crop.b.x) / image.width], ['top', Math.min(crop.a.y, crop.b.y) / image.height], ['right', Math.max(crop.a.x, crop.b.x) / image.width], ['bottom', Math.max(crop.a.y, crop.b.y) / image.height]]) $(`ai-crop-${id}`).value = (value * 100).toFixed(2); drawPlan(); },
    beginMove: remember,
    move(selection, original, delta, end, point) {
      const item = recognition[selection.kind].find(v => v.id === selection.id); if (!item) return;
      if (selection.kind === 'walls') {
        if (end) { item[`x${end}`] = point.x; item[`y${end}`] = point.y; }
        else {
          const dx = Math.max(-Math.min(original.x1, original.x2), Math.min(image.width - Math.max(original.x1, original.x2), delta.x));
          const dy = Math.max(-Math.min(original.y1, original.y2), Math.min(image.height - Math.max(original.y1, original.y2), delta.y));
          for (const n of [1, 2]) { item[`x${n}`] = original[`x${n}`] + dx; item[`y${n}`] = original[`y${n}`] + dy; }
        }
      } else { item.x = Math.max(0, Math.min(image.width, original.x + delta.x)); item.y = Math.max(0, Math.min(image.height, original.y + delta.y)); }
      scheduleRefresh();
    }, endMove() { refresh(); rebuildInspector(); queueDraftSave(); },
    cancelMove() {
      const before = undo.pop();
      if (before) recognition = before.recognition;
      refresh(); rebuildInspector();
    }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); void close(); });
  dialog.addEventListener('keydown', event => { event.stopPropagation(); });
  $('ai-close').addEventListener('click', () => { void close(); });
  for (const button of dialog.querySelectorAll('[data-ai-step]')) button.addEventListener('click', () => {
    const next = Number(button.dataset.aiStep);
    // Returning from settings keeps the current crop. While replacing a file,
    // stay on the current preview until the new image has loaded successfully.
    if (next === 2 && step !== 1 && !isRunning()) $('ai-file').click();
    else if (next !== step) setStep(next);
  });
  $('ai-save-settings').onclick = () => settingsAction('save'); $('ai-fetch-models').onclick = () => settingsAction('models'); $('ai-test').onclick = () => settingsAction('test');
  $('ai-reload-settings').onclick = async () => {
    savingSettings = true; $('ai-settings').inert = true; syncButtons();
    try { await loadSettings(); }
    finally { savingSettings = false; $('ai-settings').inert = false; syncButtons(); }
  };
  $('ai-next').onclick = async () => { try { await saveSettings(); setStep(2); message('请选择户型图片或 PDF'); } catch (error) { message(error.message, true); } };
  $('ai-file').onchange = event => { const file = event.target.files?.[0]; event.target.value = ''; void loadFile(file); };
  $('ai-browse').onclick = $('ai-replace').onclick = () => $('ai-file').click();
  $('ai-cal-snap').onchange = () => { syncPanels(); drawPlan(); };
  const drop = $('ai-visuals');
  drop.ondragover = event => {
    event.preventDefault();
    if (step === 2 && !processing && !isRunning()) drop.classList.add('ai-drop-active');
  };
  drop.ondragleave = event => { if (!drop.contains(event.relatedTarget)) drop.classList.remove('ai-drop-active'); };
  drop.ondrop = event => {
    event.preventDefault(); drop.classList.remove('ai-drop-active');
    if (step === 2) void loadFile(event.dataTransfer.files[0]);
  };
  for (const button of $('ai-view-tabs').querySelectorAll('[data-view]')) button.onclick = () => showPanel(button.dataset.view);
  $('ai-unselect').onclick = () => selectItem(null);
  $('ai-original').onclick = () => { view.cancel(); originalOnly = !originalOnly; syncPanels(); drawPlan(); };
  for (const id of ['ai-auto-repair','ai-auto-orient','ai-include-furniture']) $(id).onchange = event => {
    const el = event.target;
    el.checked = !el.checked; remember(); el.checked = !el.checked;
    selected = null; refresh(); rebuildInspector(); queueDraftSave();
  };
  $('ai-crop-reset').onclick = () => source && replaceImage(() => source.page(Number($('ai-pdf-page').value), { autoCrop: false }));
  $('ai-crop-cancel').onclick = () => { mode = 'select'; crop = null; cropPending = false; syncButtons(); drawPlan(); message('已取消裁切。'); };
  $('ai-pdf-page').onchange = () => source && replaceImage(() => source.page(Number($('ai-pdf-page').value)));
  $('ai-rotate').onclick = () => replaceImage(() => rotateFloorPlan(sourceCanvas));
  $('ai-crop-select').onclick = () => { cropPending = true; mode = 'crop'; syncButtons(); message('在图片上拖出裁切范围，再点击“应用裁切”'); drawPlan(); };
  $('ai-crop-apply').onclick = () => replaceImage(async () => {
    const a = { x: Number($('ai-crop-left').value) / 100 * sourceCanvas.width, y: Number($('ai-crop-top').value) / 100 * sourceCanvas.height };
    const b = { x: Number($('ai-crop-right').value) / 100 * sourceCanvas.width, y: Number($('ai-crop-bottom').value) / 100 * sourceCanvas.height };
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite) || b.x <= a.x || b.y <= a.y) throw new Error('请填写有效裁切范围');
    const canvas = await cropFloorPlan(sourceCanvas, a, b);
    message('裁切已应用，可以开始识别');
    return canvas;
  });
  $('ai-generate').onclick = generate; $('ai-retry').onclick = generate;
  $('ai-plan-zoom-in').onclick = () => view.zoomIn();
  $('ai-plan-zoom-out').onclick = () => view.zoomOut();
  $('ai-plan-fit').onclick = () => view.fit();
  let previousMode;
  $('ai-plan-pan').onclick = () => {
    view.cancel();
    if (mode === 'pan') mode = step === 3 && calibration ? 'select' : previousMode || 'select';
    else { previousMode = mode; mode = 'pan'; }
    drawPlan(); syncButtons();
  };
  $('ai-query').onclick = () => { if (hasPendingAiAppend() && compiled?.canApply) { void apply(); return; } stopPolling(); void pollJob(); };
  async function finishEarly(skip) {
    if (processing || !isRunning()) return;
    stopPolling(); processing = true; syncButtons();
    try {
      const path = 'jobs/' + job.id + (skip ? '/skip-furniture' : '');
      job = await aiRequest(path, skip ? { method: 'POST', body: {} } : { method: 'DELETE' });
      renderLogs();
      if (job.status === 'ready') {
        loadSavedDraft();
        if (skip && !job.draft && recognition.furniture.length) {
          $('ai-include-furniture').checked = false; refresh(); queueDraftSave();
        }
        message('已保留识别结果，请确认实际尺寸。');
      }
      else { message('识别已取消，已有楼层未改变'); drawPlan(); }
    } catch (error) { message(error.message, true); void pollJob(); }
    finally { processing = false; syncButtons(); }
  }
  $('ai-cancel-job').onclick = () => finishEarly(false);
  $('ai-skip').onclick = () => finishEarly(true);
  $('ai-recalibrate').onclick = $('ai-pick-calibration').onclick = () => {
    if (calibration) remember();
    calibration = null; selected = null; panel = 'plan'; originalOnly = false; mode = 'calibrate'; calibrationPoints = [];
    $('ai-dimension').value = '';
    syncCalibrationFields(); refresh(); message('依次点击同一条已知长度的两个端点。');
  };
  $('ai-confirm-calibration').onclick = () => {
    const [a,b] = calibrationPoints;
    const next = { a, b, metres: Number($('ai-cal-length').value), confirmed: true };
    if (!calibrationScale(next, image.width, image.height)) return message('请选择相隔至少 5 像素的两点，长度须为 0.05～500 米。', true);
    remember(); calibration = next; mode = 'select'; panel = 'model'; selected = null; originalOnly = false;
    refresh({ reset: true }); rebuildInspector(); queueDraftSave();
    $('ai-review').scrollTop = 0;
  };
  $('ai-dimension').onchange = () => {
    if ($('ai-dimension').value === '') { $('ai-pick-calibration').click(); return; }
    const value = recognition.dimensions[Number($('ai-dimension').value)];
    calibrationPoints = [{ x: value.x1, y: value.y1 }, { x: value.x2, y: value.y2 }];
    mode = 'select'; syncCalibrationFields(); $('ai-cal-length').value = value.lengthMeters;
    syncButtons(); drawPlan();
  };
  $('ai-use-dimension').onclick = () => { $('ai-dimension').onchange(); $('ai-confirm-calibration').click(); };
  for (const id of ['ai-floor-name', 'ai-floor-height']) $(id).addEventListener('input', () => { refresh(); queueDraftSave(); });
  for (const id of ['ai-cal-ax', 'ai-cal-ay', 'ai-cal-bx', 'ai-cal-by']) $(id).addEventListener('input', () => {
    if (calibration) remember(); calibration = null;
    calibrationPoints = ['a', 'b'].map(name => ({ x: Number($(`ai-cal-${name}x`).value) / 100 * image.width, y: Number($(`ai-cal-${name}y`).value) / 100 * image.height })); refresh(); queueDraftSave();
  });
  $('ai-cal-length').addEventListener('input', () => { if (calibration) remember(); calibration = null; refresh(); });
  $('ai-cal-length').onkeydown = event => { if (event.key === 'Enter') $('ai-confirm-calibration').click(); };
  for (const [id, from, to] of [['ai-draft-undo', () => undo, () => redo], ['ai-draft-redo', () => redo, () => undo]]) $(id).onclick = () => {
    if (!from().length) return; to().push(snapshot()); restore(from().pop()); queueDraftSave();
  };
  $('ai-add-tools').onclick = event => {
    const kind = event.target.closest('[data-ai-add]')?.dataset.aiAdd; if (!kind || !recognition) return;
    remember(); const x = image.width / 2, y = image.height / 2, id = 'manual-' + crypto.randomUUID().slice(0, 12);
    let item, target = kind;
    if (kind === 'walls') item = { id, name: '新增墙体', x1: x - image.width * .15, y1: y, x2: x + image.width * .15, y2: y };
    else if (['door', 'window'].includes(kind)) { target = 'openings'; const wall = recognition.walls[0]; item = { id, type: kind, wallId: wall?.id || '', x: wall ? (wall.x1 + wall.x2) / 2 : x, y: wall ? (wall.y1 + wall.y2) / 2 : y, width: image.width * .08 }; }
    else if (kind === 'rooms') item = { id, name: nextAreaName(recognition.rooms), x, y };
    else item = { id, name: '沙发', type: 'sofa', x, y, width: image.width * .15, depth: image.height * .12, rotation: 0 };
    if (target === 'furniture') $('ai-include-furniture').checked = true;
    recognition[target].push(item); refresh(); selectItem({ kind: target, id }, true); queueDraftSave();
  };
  $('ai-top-view').onclick = () => preview?.top();
  $('ai-reset-preview').onclick = () => preview?.reset(); $('ai-apply').onclick = apply;
  $('ai-draft-retry').onclick = flushDraft;
  async function resolveConflict(keepCurrent) {
    if (processing || !draftConflict) return;
    processing = true; syncButtons();
    try {
      const latest = await aiRequest(`jobs/${job.id}`);
      if (latest.status !== 'ready') throw new Error('此任务已结束，无法再保存草稿');
      job = latest;
      if (keepCurrent) {
        draftConflict = false; $('ai-draft-conflict').hidden = true;
        await ensureDraftSaved();
      } else {
        undo = []; redo = []; loadSavedDraft();
      }
    } catch (error) { message(error.message, true); }
    finally { processing = false; syncButtons(); }
  }
  $('ai-keep-local').onclick = () => resolveConflict(true); $('ai-use-server').onclick = () => resolveConflict(false);
  document.addEventListener('visibilitychange', () => { if (document.hidden && draftDirty) void flushDraft(); });
  window.addEventListener('beforeunload', event => {
    if (!draftDirty) return;
    event.preventDefault(); event.returnValue = true;
  });
}

export async function openAiWizard() {
  if (!dialog) init();
  if (dialog.open) return;
  if (job?.status === 'applied' && !hasPendingAiAppend()) {
    invalidateRecognition(); view.clear();
    await source?.dispose(); source = sourceCanvas = image = null;
    $('ai-file').value = ''; $('ai-image-info').textContent = ''; $('ai-pdf-row').hidden = true;
    $('ai-file-name').textContent = '';
    clientLogs = [];
  }
  setTool('select'); returnFocus = document.activeElement; dialog.showModal(); $('ai-apply').textContent = '生成新楼层';
  if (!processing && !recognition && !sourceCanvas) {
    processing = true; syncButtons(); $('ai-settings').inert = true;
    try {
      if (!settingsLoaded) await loadSettings();
      if (!await restoreJob()) setStep($('ai-base-url').value ? 2 : 1);
    }
    catch (error) { setStep(1); message(error.message, true); }
    finally { processing = false; syncButtons(); $('ai-settings').inert = false; }
  } else { setStep(step); if (isRunning()) void pollJob(); }
  $('ai-close').focus({ preventScroll: true });
}
