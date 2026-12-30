/**
 * DDDHome — application entry
 *
 * Module layout:
 *   constants.js / state.js / utils.js     foundation
 *   scene.js                              Three.js setup
 *   entities.js                           walls · furniture · plates
 *   undo.js                               undo stack
 *   view.js                               plan / 3D cameras
 *   floors.js                             multi-floor model
 *   overlays.js                           HTML labels · dims · zones
 *   editor.js                             tools · pointer · selection
 *   devices-panel.js                      device panel · HA UI
 *   furniture.js / defaults.js            content
 *   storage.js / ha-client.js             persistence · HA protocol
 */
import { LAYOUT_FORMAT_MESSAGE } from './layout-schema.js';
import { state } from "./state.js";
import { DRAW_TOOLS } from './constants.js';
import { toast, $, initModal, showConfirm, openExclusivePanel, showPanel, hidePanel } from "./utils.js";
import { resize, initViewportSizing, onViewportResize, renderFrame, drawScene, orbit, perspCamera, requestRender } from "./scene.js";
import { requestFrame, startFrameLoop } from './frame-loop.js';
import { loadPreferences, savePreference } from "./storage.js";
import { projectFloorCallouts } from './floor-callouts.js';
import {
  registerFloorHooks,
  tryLoadLayout,
  clearCurrentFloor,
  replaceAndSaveLayout,
  saveLayout,
  createNewFloor,
  updateFloorBadge,
  switchToFloor,
  autoSave,
  tickFloorTween,
  interruptFloorTransition,
  isFloorSceneReady,
} from "./floors.js";
import { setViewMode, fitCameraToLayout, reframePreview, apply3dOrbitSettings, syncViewUi, tickViewTween, interruptViewTransition } from "./view.js";
import {
  rebuildDeviceLabels,
  syncAreaList,
  projectLabels,
  currentLabelItems,
  placePlanMemberLeader,
  formatLabel,
  bindZonePanelUi,
  registerOverlayHooks,
  openZonePanel,
  closeZonePanel,
  tickDeviceLights,
  tickLabelAnimations,
} from "./overlays.js";
import {
  initEditor,
  setEditMode,
  setTool,
  selectEntity,
  deselect,
  deleteSelected,
  duplicateSelected,
  finishWallChain,
  finishZoneChain,
  startZoneBoundary,
  tryCloseWallChain,
  performUndo,
  performRedo,
  setOpenDevicePanel,
  setSwitchToFloorHook,
  refreshEditPanel,
  arrayDuplicate,
  setGizmoMode,
  projectGizmoBubble,
  setSnapEnabled,
  rotateSelectedQuarterTurn,
  registerFurnitureControlHooks,
} from "./editor.js";
import { initDevicesPanel, hydrateSettingsFromSqlite, openPanel, closePanel, toggleDevicePower, canControl, ha, devicePowerTask,
  collectionControlStatus, controlCollection } from "./devices-panel.js";
import { deviceCapabilities } from './device-capabilities.js';
import { applyHaEventToDevices, syncDevicesFromHa } from './ha-client.js';
import { initContextMenu, registerContextMenuHooks } from "./context-menu.js";
import { snapToNearestWall } from "./editor.js";
import { applyDaylight, DEFAULT_DAYLIGHT_TIME } from "./daylight.js";
import { DEVICE_LAYERS, previewLayerId } from './device-organization.js';
import { initCollectionPanel, openCollectionPanel, closeCollectionPanel } from './collection-panel.js';
import { initCollectionCard } from './collection-card.js';
import { initCollectionMemberEditor, openCollectionMemberEditor } from './device-collection-create.js';
import { projectCollectionCanvas } from './collection-canvas.js';
import { projectEditorDeviceLocator } from './editor-device-locate.js';
import { initLayoutTransfer } from './layout-transfer.js';
import { initDeviceDrag, beginLabelDrag, beginCatalogDrag, addDeviceAtCenter } from './device-drag.js';
import { createDeviceFromTemplate } from './editor.js';
import { selectDeviceObject, beginPlaceholderEntityDrag } from './editor.js';
import { deviceCategory } from './device-presentation.js';
import { initDevicePlaceholders } from './device-placeholders.js';
import { initPlanDeviceNames, projectPlanDeviceNames } from './plan-device-layout.js';
import { clearSceneMode, registerSceneHooks, runDemoScene } from "./scenes.js";
import { rebuildZoneMeshes, tickZonePulse, registerZoneHooks } from "./zones.js";
import { tickFurnitureAnimations } from "./furniture.js";
import { tickApplianceEffects, canSpinFan } from './appliance-effects.js';
import { syncBindingHighlights } from './binding-highlight.js';
import { initDeviceCatalog } from "./device-catalog.js";
import { initWorkspaceUi, syncWorkspaceLayout } from "./workspace-ui.js";
import { initDeviceList, openDeviceList, selectListRecord } from "./device-list.js";
import { initFurnitureControls, openFurnitureControls, onBindingChanged, refreshFurnitureControls, furnitureLabelInfo } from './furniture-controls.js';
import { initFurnitureLabels } from './furniture-labels.js';
import { tickSelectionScan } from './selection-scan.js';
import { initFloorOrdering } from './floor-order.js';
import { reorderFloorDisplay } from './floors.js';
import { setEditorLayer } from './editor.js';
import { initEditorMenu, setEditorWorkspace } from './editor-menu.js';
import { initEditorFavorites } from './editor-favorites.js';
import { initEditorShell } from './editor-shell.js';
import { initEditorWorkbench, revealEditorInspector } from './editor-workbench.js';
import { initAiModeling } from './ai-entry.js';
import { initEditorPreview, tickEditorPreview } from './editor-preview.js';
import { syncEditorSelection } from './editor-selection.js';
import { initEditorSurfaces } from './editor-surfaces.js';
import { modelWorkspace } from './editor-categories.js';
import { initTouchControls } from './touch-controls.js';
import { keepSelectionVisible } from './placement-space.js';
import { initModelFocus, selectPreviewModel, tickModelFocus } from './model-focus.js';
import { initFloorHeightUI } from './floor-height-ui.js';
import { createSceneTagRunner } from './floor-scene-logic.js';
import { setPreviewFurnitureSelectionHook } from './editor.js';
import { initSelectionActions, syncSelectionActions } from './selection-actions.js';
import { openEntityPickerForSelect } from './entity-picker.js';
import { furnitureDomains, furniturePowerTask } from './furniture-controls.js';
import { initUiPresentation } from './ui-presentation.js';
import { tickRoomDeck } from './room-deck.js';
import { initHomeHub } from './home-hub.js';
import { initWeather } from './weather.js';

// ---------------------------------------------------------------------------
// Cross-module hooks
// ---------------------------------------------------------------------------

registerZoneHooks({ getEntityState: id => ha.ready && ha.status === 'connected' ? ha.getState(id) : undefined });
ha.onState((entityId, remote, _previous, meta) => {
  // Inactive floors must retain each event too: a later unavailable/deleted
  // event cannot reconstruct the previous valid reading from HA's cache.
  for (const floor of state.floorsStore) {
    if (meta?.full) syncDevicesFromHa(floor.devices, ha);
    else if (entityId) applyHaEventToDevices(floor.devices, entityId, remote, id => ha.getState(id));
  }
});
registerFloorHooks({
  syncDeviceStates: devices => syncDevicesFromHa(devices, ha),
  rebuildDeviceLabels: () => { rebuildDeviceLabels(); refreshFurnitureControls(); },
  syncAreaList,
  rebuildZoneMeshes,
  closePanel: () => {
    state.expandedCollectionId = null;
    hidePanel('collection-control-panel');
    closeCollectionPanel();
    closePanel();
    hidePanel('furniture-control-panel');
  },
  closeZonePanel,
  deselect,
  finishWallChain,
  setEditMode,
  setTool,
});

registerOverlayHooks({
  hasBrightness: dev => deviceCapabilities(dev, ha.getState(dev.entityId)).brightness,
  beginLabelDrag,
  openCollectionPanel,
  // formatLabel separately checks whether the device has any HA binding.
  isDeviceOnline: () => ha.ready && ha.status === 'connected',
  getHvacAction: id => ha.getState(id)?.attributes?.hvac_action,
  openDeviceList,
  openDevicePanel: openPanel,
  toggleDevicePower,
  selectEntity,
  deselect,
  setEditMode,
  setTool,
});

setOpenDevicePanel(openPanel);
setSwitchToFloorHook(switchToFloor);
registerSceneHooks({
  isConnected: () => ha.status === "connected" && ha.ready,
  canControl,
  setLight: (dev) => {
    if (state.editMode) return Promise.reject(new Error('编辑模式仅配置设备'));
    const caps = deviceCapabilities(dev, ha.getState(dev.entityId));
    if (!canControl(dev)) return Promise.reject(new Error('设备离线'));
    return ha.setLight(dev.entityId, {
      on: dev.on,
      brightness: caps.brightness ? (dev.on ? dev.brightness : 0) : undefined,
      kelvin: caps.kelvin ? dev.kelvin : undefined,
    });
  },
});

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

// A floor transition owns the camera until the live floor replaces the stack.
// Never save an in-flight stack pose as the new floor's 3D view.
let pendingView = null;
function chooseView(mode) {
  pendingView = null;
  if (!state.showAllFloors && !isFloorSceneReady()) {
    if (mode !== state.viewMode) pendingView = { mode, floor: state.activeFloorId, editing: state.editMode };
    return;
  }
  const previous = state.viewMode;
  setViewMode(mode, { fit: mode === 'plan' });
  // Plan bulbs use their ground handles; 3D bulbs use the label's icon.
  if (state.editMode && state.viewMode !== previous) rebuildDeviceLabels();
}

function bindChrome() {
  $("btn-edit-toggle")?.addEventListener("click", () => setEditMode(!state.editMode));

  document.querySelectorAll(".tool-btn[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!btn.dataset.tool) return;
      setTool(btn.dataset.tool);
    });
  });

  // Toolbar group collapse
  document.querySelectorAll(".tool-group-title").forEach((title) => {
    title.addEventListener("click", () => {
      title.closest(".tool-group")?.classList.toggle("collapsed");
    });
  });

  $("btn-delete")?.addEventListener("click", deleteSelected);
  $("btn-duplicate")?.addEventListener("click", duplicateSelected);
  $("btn-undo")?.addEventListener("click", performUndo);
  $("btn-redo")?.addEventListener("click", performRedo);
  $("btn-fit-view")?.addEventListener("click", () => {
    fitCameraToLayout();
    toast(state.viewMode === "plan" ? "已聚焦平面" : "已聚焦户型", "success");
  });
  $("btn-save")?.addEventListener("click", saveLayout);
  $("btn-reset")?.addEventListener("click", async () => {
    const ok = await showConfirm("恢复默认演示布局？将替换全部楼层数据。", {
      title: "重置布局",
      confirmText: "重置",
      danger: true,
    });
    if (!ok) return;
    try {
      await replaceAndSaveLayout();
      fitCameraToLayout();
      toast("已重置并保存到 SQLite", "success");
    } catch (error) {
      toast(`重置失败：${error.message}`, "warn");
    }
  });
  $("edit-panel-close")?.addEventListener("click", () => hidePanel("edit-panel"));
  $("catalog-close")?.addEventListener("click", () => {
    hidePanel("catalog-panel");
    if (state.currentTool === "furniture") setTool("select");
  });

  // Shortcuts panel
  $("shortcuts-close")?.addEventListener("click", () => hidePanel("shortcuts-panel"));
  $("hint")?.addEventListener("click", () => openExclusivePanel("shortcuts-panel"));

  const layerBar = $('mode-tabs');
  const layout = document.createElement('button');
  layout.type = 'button';
  layout.className = 'mode-btn tab-item edit-only';
  layout.dataset.mode = 'layout';
  const layoutIcon = document.querySelector('[data-tool="wall"] svg')?.cloneNode(true);
  if (layoutIcon) { layoutIcon.classList.add('tab-icon'); layout.appendChild(layoutIcon); }
  const layoutName = document.createElement('span');
  layoutName.className = 'tab-name';
  layoutName.textContent = '户型';
  layout.appendChild(layoutName);
  layerBar.prepend(layout);
  const modeHints = {
    lighting: "点击合集群控 · 点击单灯开关 · 长按调节",
    devices: "点击设备或窗帘查看状态和日常控制",
    security: "红色：已触发 · 琥珀色：传感器状态未知",
    env: "在设备栏查看区域读数 · 点击空调或恒温器调节温度",
  };
  const syncPreviewHint = () => {
    if (state.editMode || !$("hint")) return;
    $("hint").textContent = state.showAllFloors
      ? "点击模型进入楼层 · 点击楼层名称查看场景"
      : modeHints[state.currentMode] || "拖拽旋转 · 滚轮缩放 · 点击设备";
  };
  document.addEventListener('floor-metadata-change', syncPreviewHint);
  document.querySelectorAll(".mode-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      if (state.editMode) { setEditorLayer(mode); return; }
      document.dispatchEvent(new Event('device-layer-change'));
      state.selectedDeviceId = null;
      state.selectedCollectionId = null;
      state.expandedCollectionId = null;
      hidePanel('control-panel');
      hidePanel('collection-control-panel');
      hidePanel('collection-panel');
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      if (mode) {
        state.currentMode = mode;
        state.lastPreviewMode = mode;
      }
      rebuildDeviceLabels();
      rebuildZoneMeshes();
      requestRender();
      syncWorkspaceLayout();
      syncPreviewHint();
    });
  });
  window.addEventListener('device-layer-change', event => {
    const id = previewLayerId(event.detail?.layerId);
    if (DEVICE_LAYERS.some(layer => layer.id === id)) document.querySelector(`.mode-btn[data-mode="${id}"]`)?.click();
  });

  // Plan and 3D views
  document.querySelectorAll(".view-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => chooseView(btn.dataset.view));
  });

  const width = $('nf-width'), depth = $('nf-depth'), outline = $('nf-outer-walls');
  function updateFloorForm() {
    const template = $('nf-template').value;
    const fixed = template === 'plan-4f' || template === 'demo-home';
    width.disabled = depth.disabled = outline.disabled = fixed;
    outline.closest('.snap-row').hidden = fixed;
    width.closest('.floor-dimensions').hidden = fixed;
    const valid = fixed || (width.validity.valid && depth.validity.valid);
    $('nf-summary').classList.toggle('invalid', !valid);
    $('nf-summary').textContent = template === 'demo-home' ? '约 120 m² · 两卧一书房，含家具、模拟设备和灯光场景。' :
      fixed ? '示例自带墙体和门窗，楼板为 10.2 × 8.2 米。' :
      valid ? `楼板面积 ${Number((width.valueAsNumber * depth.valueAsNumber).toFixed(2))} m²` : '宽度和进深都需要在 2 到 50 米之间。';
    $('new-floor-create').disabled = !valid;
    return valid;
  }
  $("btn-new-floor")?.addEventListener("click", () => {
    $('nf-name').placeholder = `${state.floorsStore.length + 1}F`;
    updateFloorForm();
    openExclusivePanel("new-floor-panel");
  });
  $("new-floor-close")?.addEventListener("click", () => hidePanel("new-floor-panel"));
  $("new-floor-cancel")?.addEventListener("click", () => hidePanel("new-floor-panel"));
  $('nf-template').addEventListener('change', updateFloorForm);
  for (const field of [width, depth]) field.addEventListener('input', updateFloorForm);
  $("new-floor-create")?.addEventListener("click", () => {
    if (!updateFloorForm() || !state.editMode || $('new-floor-panel').classList.contains('hidden')) return;
    createNewFloor({
      width: Number($("nf-width")?.value) || 10,
      depth: Number($("nf-depth")?.value) || 8,
      outerWalls: $("nf-outer-walls")?.checked ?? true,
      name: $("nf-name")?.value || "",
      template: $("nf-template")?.value || "empty",
    });
    hidePanel("new-floor-panel");
    $('nf-name').value = '';
  });
}

function bindKeyboard() {
  window.addEventListener("keydown", (e) => {
    if (document.querySelector('dialog[open]') || $('guide-overlay')?.classList.contains('visible')) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "?") {
      const sp = $("shortcuts-panel");
      if (sp && !sp.classList.contains("hidden")) hidePanel("shortcuts-panel");
      else openExclusivePanel("shortcuts-panel");
      return;
    }
    if (e.key === "2" && !e.ctrlKey && !e.metaKey) {
      chooseView("plan");
      return;
    }
    if (e.key === "3" && !e.ctrlKey && !e.metaKey) {
      chooseView("3d");
      return;
    }
    if (document.body.classList.contains('collection-picking')) return;
    if (!state.editMode) return;

    if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      $('btn-fit-view').click();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      deleteSelected();
    } else if (e.key === "Enter") {
      if (e.target.closest?.('#plan-tool-stack button')) return;
      if (state.currentTool === "wall" && state.wallDrawStart) {
        e.preventDefault();
        if (!tryCloseWallChain()) {
          finishWallChain();
          toast("已结束折线");
        }
      }
    } else if (e.key === "Escape") {
      let endedDraw = false;
      if (state.wallDrawStart) {
        finishWallChain();
        endedDraw = true;
      }
      if (state.rectDrawStart) {
        state.rectDrawStart = null;
        endedDraw = true;
      }
      if (state.currentTool === "zone") {
        finishZoneChain(false);
        endedDraw = true;
      }
      const wasTool = state.currentTool;
      if (wasTool !== "select") {
        setTool("select");
        toast(endedDraw ? (wasTool === "wall" ? "已结束折线" : "已取消绘制") : "已回到选择");
      } else {
        deselect(false);
        closeZonePanel();
        setTool("select");
      }
    } else if (e.key.toLowerCase() === 'n') {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!DRAW_TOOLS.includes(state.currentTool) && !(state.currentTool === 'select'
        && (['wall', 'furniture'].includes(state.selected?.userData.kind) || $('plan-snap-toggle')?.offsetWidth))) return;
      setSnapEnabled(!state.snapEnabled, { toastMsg: true });
    } else if (e.key === "g" || e.key === "G") setGizmoMode("translate", { toggle: false });
    else if ((e.key === "r" || e.key === "R") && !e.ctrlKey) setGizmoMode("rotate", { toggle: false });
    else if ((e.key === "s" || e.key === "S") && !e.ctrlKey && !e.metaKey) setGizmoMode("scale", { toggle: false });
    else if (e.key === "v" || e.key === "V") {
      setGizmoMode(null);
      setTool("select");
    }
    else if ((e.ctrlKey || e.metaKey) && (e.key === "y" || e.key === "Y")) {
      e.preventDefault();
      performRedo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z") && e.shiftKey) {
      e.preventDefault();
      performRedo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      performUndo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D")) {
      e.preventDefault();
      if (e.shiftKey) {
        arrayDuplicate(3, 0.8);
      } else {
        duplicateSelected();
      }
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      saveLayout();
    }
  });
}

let lastAnim = performance.now();
function animate() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastAnim) / 1000);
  lastAnim = now;
  const floorMoving = tickFloorTween(now);
  if (pendingView) {
    if (state.showAllFloors || state.activeFloorId !== pendingView.floor || state.editMode !== pendingView.editing) pendingView = null;
    else if (isFloorSceneReady()) chooseView(pendingView.mode);
  }
  const zonePulse = tickZonePulse(now);
  const viewMoving = tickViewTween(now);
  const ready = isFloorSceneReady();
  const applianceMoving = tickApplianceEffects(dt, ha, ready);
  const furnitureMoving = tickFurnitureAnimations(dt, canSpinFan);
  const bindingChanged = syncBindingHighlights(ready);
  const focusMoving = tickModelFocus(now);
  const lightMoving = tickDeviceLights(dt);
  const selectionMoving = tickSelectionScan(now);
  tickRoomDeck(dt);
  syncEditorSelection();
  syncSelectionActions();
  const draw = drawScene({
    sceneChanged: bindingChanged || furnitureMoving || floorMoving || viewMoving || focusMoving || selectionMoving,
    effectsChanged: applianceMoving || zonePulse || lightMoving,
  });
  tickEditorPreview(now, !!draw);
  if (draw === 'scene' || draw === 'camera') {
    projectFloorCallouts();
    projectLabels({ cameraOnly: draw === 'camera' });
    projectCollectionCanvas();
    projectGizmoBubble();
    projectPlanDeviceNames();
  } else tickLabelAnimations();
  projectEditorDeviceLocator();
  // One settling tick picks up damping, final label positions and completed
  // transitions. HUD-only motion requests its own ticks without a 3D redraw.
  if (draw || pendingView) requestFrame();
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

initModal();
initTouchControls();
initEditorSurfaces();
initEditor();
initModelFocus();
setPreviewFurnitureSelectionHook(selectPreviewModel);
initEditorMenu();
initFloorHeightUI({ setTool });
initDevicesPanel();
registerOverlayHooks({ showCollectionCard: initCollectionCard({ ha, formatLabel, canControl, collectionControlStatus, controlCollection }) });
initLayoutTransfer();
initCollectionPanel({ deselect, setTool });
initCollectionMemberEditor({ deselect, setTool, openCollectionPanel, openPanel });
initDeviceDrag({
  onPreview: () => { projectLabels(); projectPlanDeviceNames(); requestRender(); },
  createDevice: createDeviceFromTemplate,
  onPlaced: dev => {
    deselect(false);
    setTool('select');
    state.selectedDeviceId = dev.id;
    state.selectedCollectionId = null;
    hidePanel('device-catalog-panel');
    hidePanel('control-panel');
    hidePanel('edit-panel');
    rebuildDeviceLabels();
    selectDeviceObject(dev.id);
    document.dispatchEvent(new Event('editor-object-placed'));
    syncSelectionActions(true);
  },
});
initFurnitureControls({ ha });
initFurnitureLabels({ describe: furnitureLabelInfo, open: openFurnitureControls, select: selectEntity });
initDevicePlaceholders({ open: openPanel, select: selectEntity, dragFurniture: beginPlaceholderEntityDrag,
  deviceInfo: formatLabel, furnitureInfo: furnitureLabelInfo });
initPlanDeviceNames({ deviceLabels: currentLabelItems, furnitureInfo: furnitureLabelInfo, memberLeader: placePlanMemberLeader,
  open: openPanel, select: selectEntity });
registerFurnitureControlHooks({ open: openFurnitureControls, syncBinding: onBindingChanged });
initDeviceCatalog({
  onPointerDrag: beginCatalogDrag,
  onAdd: addDeviceAtCenter,
  ha,
  getDevices: () => state.devices,
  onSelect: (template) => {
    if ($("hint")) $("hint").textContent = template.name;
  },
  onClose: () => {
    if (state.currentTool === "device") setTool("select");
  },
  onOpenSettings: () => openExclusivePanel("settings-panel"),
});
initContextMenu();
registerContextMenuHooks({
  selectEntity,
  deleteSelected,
  duplicateSelected,
  setEditMode,
  snapToWall: snapToNearestWall,
  rotateSelectedQuarterTurn,
});
bindZonePanelUi(ha, startZoneBoundary);
bindChrome();
bindKeyboard();
initDeviceList({ openPanel, deselect, setTool });
initWorkspaceUi();
const selectionProperties = selected => {
  if (selected.kind === 'device') openPanel(selected.id);
  else if (selected.kind === 'zone') openZonePanel(selected.id);
  else if (selected.kind === 'collection') openCollectionPanel(selected.id);
  else { refreshEditPanel(); openExclusivePanel('edit-panel'); }
};
initSelectionActions({
  properties: selected => {
    $('editor-properties-toggle').click();
    revealEditorInspector();
    selectionProperties(selected);
  },
  duplicate: () => duplicateSelection(false),
  'duplicate-shared': () => duplicateSelection(true),
  collection: selected => openCollectionMemberEditor({ seedId: selected.id }),
  move: selected => {
    if (state.selected?.userData.id === selected.id) setGizmoMode('translate', { toggle: false });
    toast(state.selected ? '拖动选中框内部调整位置' : '拖动选中占位图标调整位置');
  },
  'rotate-mode': selected => {
    if (state.selected?.userData.id !== selected.id) return;
    setGizmoMode('rotate', { toggle: false });
    toast('左右拖动选框旋转 · 切回「移动」可缩放');
  },
  rotate: selected => rotateSelectedQuarterTurn(selected.kind === 'entity' ? selected.value : state.selected),
  delete: selected => {
    if (selected.kind === 'zone') { openZonePanel(selected.id); $('btn-delete-zone')?.click(); }
    else deleteSelected();
  },
  canBind: obj => furnitureDomains(obj.userData.type)?.length > 0,
  bind: selected => {
    if (selected.device?.roleEntityIds) {
      $('editor-properties-toggle').click();
      revealEditorInspector();
      selectionProperties(selected);
      const fields = $('ep-kitchen-bindings');
      fields?.scrollIntoView({ block: 'nearest' });
      fields?.querySelector('.entity-picker-trigger')?.focus({ preventScroll: true });
      return;
    }
    selectionProperties(selected);
    openEntityPickerForSelect($(selected.kind === 'device' ? 'entity-select' : 'ep-entity'));
  },
  add: selected => {
    setEditorWorkspace(selected.kind === 'device' ? deviceCategory(selected.value) : modelWorkspace(selected.value.userData.type), { openCatalog: true });
  },
});
initFloorOrdering({ onChange: reorderFloorDisplay });
function duplicateSelection(shareBinding) {
  if (state.transformDragging) return;
  duplicateSelected({ shareBinding });
  if (state.selected) setGizmoMode('translate', { toggle: false });
}
initEditorShell({ setTool, deselect, showGuide: () => initGuide(true, { replay: true }) });
initEditorWorkbench({ ha, properties: selectionProperties, select: () => setTool('select'), selectListRecord });
initAiModeling();
initWeather();
document.addEventListener('workspacelayoutchange', requestRender);
document.addEventListener('workspacelayoutchange', () => {
  syncSelectionActions(true);
  keepSelectionVisible();
});
onViewportResize(reframePreview);
initViewportSizing();
const interruptCamera = () => {
  pendingView = null;
  interruptViewTransition();
  interruptFloorTransition({ gesture: true });
};
$("scene").addEventListener("pointerdown", interruptCamera, { capture: true });
$("scene").addEventListener("wheel", interruptCamera, { capture: true, passive: true });

applyDaylight(Number($('daylight-slider')?.value) || DEFAULT_DAYLIGHT_TIME);
resize();

async function bootLayout() {
  let preferences, demo;
  try {
    [preferences, demo] = await Promise.all([loadPreferences(), tryLoadLayout()]);
  } catch (error) {
    const reason = error.message === LAYOUT_FORMAT_MESSAGE
      ? LAYOUT_FORMAT_MESSAGE : '请检查服务和数据库后重试';
    window.appLoading?.fail('无法读取 SQLite 布局，' + reason);
    return;
  }
  void hydrateSettingsFromSqlite();
  initEditorPreview(preferences, rememberPreference);
  // Both entry points must see the same pending request and completion.
  const sceneRunner = createSceneTagRunner(ha, () => document.dispatchEvent(new Event('scene-tag-status')),
    (floorId, mode) => isFloorSceneReady() && runDemoScene(floorId, mode));
  initUiPresentation({
    ha, sceneRunner,
    preferences, savePreference: rememberPreference,
    subscribeHa: callback => ha.onState(callback), formatLabel, furnitureLabelInfo,
    toggleDevicePower, canControl, openPanel, openFurnitureControls,
    powerTask: (dev, on, allowed) => dev.kind === 'furniture'
      ? furniturePowerTask(dev.object, on) : devicePowerTask(dev, on, allowed),
  });
  initEditorFavorites();
  initHomeHub(sceneRunner);
  syncAreaList();
  syncViewUi();
  apply3dOrbitSettings();
  fitCameraToLayout();
  updateFloorBadge();
  syncWorkspaceLayout();
  refreshFurnitureControls();
  document.addEventListener('visibilitychange', requestFrame);
  ha.onState(requestFrame);
  ha.onStatus(requestFrame);
  startFrameLoop(animate);
  await new Promise(requestAnimationFrame);
  renderFrame(true);
  await new Promise(requestAnimationFrame);
  await window.appLoading?.complete();
  if (preferences && !preferences.guided && !state.familyMode) initGuide(demo);
  setInterval(autoSave, 30_000);
}

void bootLayout().catch(() => window.appLoading?.fail());

async function rememberPreference(key, value) {
  if (state.controlOnly) return;
  if (!await savePreference(key, value)) toast('界面偏好未保存到 SQLite，当前页面仍可使用', 'warn');
}

// Daylight slider
$("daylight-slider")?.addEventListener("input", (e) => {
  const h = Number(e.target.value);
  applyDaylight(h);
  const hh = Math.floor(h);
  const mm = h % 1 >= 0.5 ? "30" : "00";
  if ($("daylight-val")) $("daylight-val").textContent = `${String(hh).padStart(2, "0")}:${mm}`;
});

// ---------------------------------------------------------------------------
// Onboarding guide
// ---------------------------------------------------------------------------
function initGuide(showChoices, { replay = false } = {}) {
  const overlay = $("guide-overlay");
  if (!overlay || overlay.open) return;
  const choices = $('guide-start');
  const initialFloor = state.activeFloorId;

  choices.hidden = !showChoices || innerWidth < 768;
  if (choices.hidden) {
    $('guide-title').textContent = '查看你的家';
    $('guide-desc').textContent = '拖动画面旋转户型，滚轮或双指缩放。轻点灯光标签开关灯，长按调节亮度。未绑定的设备仅为本地模拟。';
  } else {
    $('guide-title').textContent = '从哪里开始？';
    $('guide-desc').textContent = replay
      ? '体验示例会替换全部楼层，从零创建只清空当前楼层。跳过可继续编辑当前户型。'
      : '无需连接 HA，即可体验「南风里」的灯光、窗帘和场景。也可以从空白平面开始绘制自己的户型。';
  }

  function close() {
    overlay.close();
    overlay.classList.remove('visible');
    overlay.classList.add('hidden');
    if (!replay) void rememberPreference('guided', true);
  }

  choices.onclick = async event => {
    const start = event.target.closest('[data-start]')?.dataset.start;
    if (!['demo', 'blank'].includes(start) || choices.hidden || state.activeFloorId !== initialFloor || state.editMode !== replay) return;
    close();
    if (start === 'demo') {
      if (replay) $('btn-reset').click();
      return;
    }
    if (!replay) setEditMode(true);
    if (replay && !await showConfirm('将清空当前楼层的户型和设备，其他楼层不变。可通过撤销恢复。', {
      title: '重新布置当前楼层', confirmText: '清空并继续', danger: true,
    })) return;
    if (!clearCurrentFloor(initialFloor, { allowEmpty: true })) {
      return toast('当前楼层无法清空，请检查是否冻结了图层或正在切换楼层。', 'warn');
    }
    setViewMode('plan', { instant: true, fit: true, silent: true });
    setEditorWorkspace('layout', {openCatalog:true});
    toast('画好户型后，选中设备并绑定 HA 实体。完成后可从设备栏操作。');
  };

  overlay.oncancel = event => { event.preventDefault(); close(); };
  $("guide-skip").onclick = close;
  overlay.classList.remove("hidden");
  overlay.showModal();
  overlay.classList.add('visible');
}
