import { state } from '../../core/state/state.js';
import { $, escapeHtml, inputAngleRad, displayAngleDeg } from '../../ui/utils.js';
import { WALL_H } from '../../core/constants.js';
import { entities } from '../../renderer/scene/scene.js';
import { setWallLength, rebuildOpeningsFor, refreshOpeningMarker } from '../../renderer/scene/entities.js';
import { attachEntityPicker } from '../../ui/entity-picker.js';
import { kitchenPowerId, kitchenSpec } from '../../domain/bindings/kitchen-bindings.js';
import { createKitchenBindingsPanel } from './kitchen-bindings-panel.js';
import { syncEditorField, commitEditorField, showFieldError } from '../editor-drafts.js';
import { furnitureModel, supportsPowerFeedback, FURNITURE_DEVICE_DOMAINS as furnitureDomains } from '../../domain/furniture/defaults.js';
import { parseFiniteInput } from '../../core/history/edit-history.js';
import { canEditKind } from '../canvas-layers.js';
import { createLabelFields } from './device-label-fields.js';
import { bindingOwners, changeBinding } from '../../devices/entity-bindings.js';
import { setCurtainOpenness } from '../../furniture/furniture.js';
import { furnitureMount } from '../../domain/furniture/furniture-mount.js';
import { frontOffset } from '../../domain/furniture/furniture-facing.js';
import { canOrient } from '../../domain/furniture/furniture-orientation.js';
import { furnitureGroupName } from '../../furniture/furniture-catalog.js';
import { openingHeightConflicts } from '../../domain/layout/floor-height.js';
import { ha } from '../../integrations/home-assistant/session.js';
import { entitySnapshot } from '../transform/wall-move.js';

export function createEntityInspector({
  openDevicePanel, openFurniturePanel, finishEntityEdit, editEntity, adjustSelectedFacing, showFurnitureFacing, attachGizmoIfNeeded, constrainOpeningToWall
}) {
  function syncFurnitureMountField() {
    const input = $('ep-install-height'), obj = state.selected;
    if (!input || obj?.userData.kind !== 'furniture') return;
    const mount = furnitureMount(obj.userData.type, state.floorHeight, obj.scale.y, obj.position.y);
    if (!mount) return;
    const max = Math.floor((mount.maxY + 1e-9) * 1000) / 1000;
    input.max = String(max);
    syncEditorField(input, Math.min(max, mount.y), obj.userData.id);
    $('ep-install-hint').textContent = `模型高 ${Number(mount.height.toFixed(3))} 米，底部最高可设 ${max} 米。`;
  }

  // selectEntity renders immediately. The next workbench layout must not
  // replace that same input between focus and change. Explicit edits and
  // history replay still rebuild the fields, including for the same object.
  let renderedEntity;
  function refreshEditPanel({ reuseSelection = false } = {}) {
    if (reuseSelection && state.selected && renderedEntity === state.selected) return;
    renderedEntity = state.selected;
    if (state.selected?.userData.kind === 'device') { openDevicePanel(state.selected.userData.id, { refreshOnly: true }); return; }
    const title = $("edit-panel-title");
    const typeEl = $("edit-panel-type");
    const body = $("edit-panel-body");
    if (!title || !body) return;
    if (!state.selected) {
      title.textContent = "属性";
      if (typeEl) typeEl.textContent = "未选中";
      body.innerHTML = '<p class="empty-hint">开启吸附后，接近水平或垂直时自动对齐，其他方向可画斜线。<br/>双指平移和缩放视角</p>';
      return;
    }

    const u = state.selected.userData;
    const kitchen = u.kind === 'furniture' && kitchenSpec(u.type);
    const directPower = kitchen && kitchenPowerId(u);
    title.textContent = u.name || (u.kind === "wall" ? "墙体" : u.kind === "door" ? "门" : u.kind === "window" ? "窗户" : "家具");
    if (typeEl) typeEl.textContent = u.kind === "wall" ? "墙体" : u.kind === "door" ? "门" : u.kind === "window" ? "窗户" : `3D 模型 · ${furnitureGroupName(u.type)}`;
    const rot = displayAngleDeg(state.selected.rotation.y);
    const rotation = `<div class="field"><label for="ep-rot">旋转角度 (°)</label><input type="number" step="any" id="ep-rot" value="${rot}" /></div>`;

    let extra = "";
    if (u.kind === "wall") {
      extra = `
        <div class="field-row">
          <div class="field"><label for="ep-length">长度 (m)</label><input type="number" step="0.1" min="0.2" id="ep-length" value="${u.length.toFixed(2)}" /></div>
          <div class="field"><label for="ep-anchor">长度锚点</label>
            <select id="ep-anchor"><option value="center">中心</option><option value="start">起点</option><option value="end">终点</option></select>
          </div>
        </div>
        <div class="field-row">
          <div class="field"><label for="ep-height">高度 (m)</label><input type="number" step="0.05" min="0.3" max="4" id="ep-height" value="${u.height.toFixed(2)}" /></div>
          <div class="field"><label for="ep-thick">厚度（固定）</label><input id="ep-thick" value="${Math.round(u.thickness * 1000)} mm" readonly /></div>
        </div>
        ${rotation}`;
    } else if (u.kind === "door") {
      extra = `
        <div class="field-row">
          <div class="field"><label for="ep-door-w">洞口宽度 (m)</label><input type="number" step="0.05" min="0.2" id="ep-door-w" value="${(u.width ?? 0.85).toFixed(2)}" /></div>
          <div class="field"><label for="ep-door-h">洞口高度 (m)</label><input type="number" step="0.05" min="0.2" max="10" id="ep-door-h" value="${(u.height ?? WALL_H).toFixed(2)}" /></div>
        </div>`;
    } else if (u.kind === "window") {
      extra = `
        <div class="field-row">
          <div class="field"><label for="ep-win-w">宽度 (m)</label><input type="number" step="0.05" min="0.2" id="ep-win-w" value="${(u.width ?? 1.2).toFixed(2)}" /></div>
          <div class="field"><label for="ep-win-h">高度 (m)</label><input type="number" step="0.05" min="0.2" max="10" id="ep-win-h" value="${(u.height ?? 1).toFixed(2)}" /></div>
        </div>
        <div class="field"><label for="ep-win-sill">窗台高度 (m)</label><input type="number" step="0.05" min="0" max="10" id="ep-win-sill" value="${(u.sillHeight ?? 0.9).toFixed(2)}" />
          <p class="field-hint">在 3D 视图中拖动选框内部，可沿墙左右、上下移动窗户。</p></div>`;
    } else {
      extra = rotation;
      if (u.kind === 'furniture' && furnitureMount(u.type)) {
        const bottom = furnitureModel(u.type).key === 'wallCabinet' ? '柜底' : '底部';
        extra = `<div class="field"><label for="ep-install-height">安装高度（${bottom}离地，米）</label>
          <input type="number" step="0.001" min="0" id="ep-install-height" aria-describedby="ep-install-hint" />
          <p id="ep-install-hint" class="field-hint"></p></div>` + rotation;
      } else if (u.kind === 'furniture') {
        // Free-standing pieces (computer, plant, speaker…) can sit on a desk.
        const elevation = Math.max(0, Number(state.selected.position.y) || 0);
        extra = `<div class="field"><label for="ep-elevation">离地高度（米）</label>
          <input type="number" step="0.01" min="0" max="3" id="ep-elevation" value="${elevation.toFixed(3)}" />
          <p class="field-hint">拖到桌面、柜面上会自动带上高度，也可在这里微调。</p></div>` + extra;
      }
      if (u.kind === 'furniture' && !u.modelHidden && frontOffset(u.type) !== null) {
        extra += `<div class="ep-facing-row"><span id="ep-facing"></span>
          ${canOrient(furnitureModel(u.type)?.group) ? '<button type="button" id="ep-auto-facing">自动校正</button>' : ''}
          <button type="button" id="ep-flip-facing">翻转 180°</button></div>`;
      }
      if (furnitureDomains[u.type] && !kitchen) {
        extra += `
        <div class="field"><label for="ep-entity">绑定 HA ${furnitureDomains[u.type].join(' / ')}</label>
          <select id="ep-entity"><option value="">— 未绑定 —</option></select>
        </div><p class="field-hint">设备控制请返回预览模式</p>`;
        if (furnitureDomains[u.type][0] === "cover" && !u.entityId) {
          extra += `<div class="field"><label for="ep-open">开合 (0 关 · 100 开)</label>
            <input type="range" id="ep-open" min="0" max="100" value="${Math.round((u.openness || 0) * 100)}" /></div>`;
        }
      } else if (supportsPowerFeedback(u.type)) {
        extra += `<div class="field"><label for="ep-feedback-device">电源指示来源（只读）</label>
          <select id="ep-feedback-device"><option value="">${directPower ? '跟随已绑定的电源' : '不显示电源状态'}</option></select>
        </div><p class="field-hint">${directPower
          ? '指示灯跟随已绑定的洗碗机电源。解除电源绑定后可使用本层只读来源。'
          : state.devices.some(d => d.type === 'switch')
          ? '预览时跟随本层开关显示通电状态，不控制设备。'
          : '本层暂无开关。可在「电器」中添加开关。'}</p>`;
      }
    }

    body.innerHTML = `
      <div class="field"><label for="ep-name">名称</label><input type="text" id="ep-name" value="${escapeHtml(u.name || "")}" /></div>
      ${extra}`;
    syncFurnitureMountField();
    showFurnitureFacing();
    $('ep-auto-facing')?.addEventListener('click', () => adjustSelectedFacing(false));
    $('ep-flip-facing')?.addEventListener('click', () => adjustSelectedFacing(true));
    if (kitchen) {
      body.insertBefore(createKitchenBindingsPanel(state.selected, kitchen, ha), $('ep-feedback-device')?.closest('.field') || null);
    }
    if (u.kind === 'furniture' && furnitureDomains[u.type]?.length) {
      const object = state.selected;
      const modelField = document.createElement('div'); modelField.className = 'field';
      const caption = document.createElement('label'); caption.htmlFor = 'ep-model-display'; caption.textContent = '模型';
      const select = document.createElement('select'); select.id = 'ep-model-display';
      select.add(new Option(furnitureModel(u.type)?.name || '当前模型', 'model'));
      select.add(new Option('无模型', 'none')); select.value = u.modelHidden ? 'none' : 'model';
      modelField.append(caption, select); body.querySelector('.field').after(modelField);
      select.addEventListener('change', () => editEntity(object, () => { u.modelHidden = select.value === 'none'; }, { refresh: false }));
      const labels = createLabelFields('ep-label', { getValue: () => u.label, enabled: () => canEditKind('furniture') && state.selected === object,
        change: label => editEntity(object, () => { u.label = label; }, { refresh: false }) });
      body.append(labels.element); labels.sync(u.id);
    }
    for (const input of body.querySelectorAll('input:not([type=checkbox]):not([type=range])')) syncEditorField(input, input.value, u.id);
    const bind = (id, fn) => $(id)?.addEventListener("change", (event) => {
      const obj = state.selected;
      const input = event.target;
      if (input.type === "number") {
        const min = input.min === "" ? -Infinity : Number(input.min);
        const max = input.max === "" ? Infinity : Number(input.max);
        const value = parseFiniteInput(input.value, min, max);
        input.setAttribute("aria-invalid", String(value === null));
        if (value === null) {
          showFieldError(input, input.id === 'ep-install-height' ? `安装高度应在 0～${max} 米之间` : '请输入有效范围内的数字');
          return;
        }
        input.setCustomValidity("");
        if (input.id === 'ep-height' && u.kind === 'wall') {
          const openings = [...entities.values()].map(entity => entity.userData);
          const conflicts = openingHeightConflicts({
            doors: openings.filter(item => item.kind === 'door'),
            windows: openings.filter(item => item.kind === 'window'),
          }, value, u.id);
          if (conflicts.length) {
            input.setAttribute('aria-invalid', 'true');
            input.setCustomValidity(`墙高低于门窗顶部：${conflicts.map(item => item.name || item.id).join('、')}`);
            showFieldError(input, input.validationMessage); return;
          }
        }
        if (/^ep-(door|win)-(w|h|sill)$/.test(input.id)) {
          const wall = entities.get(u.wallId);
          const height = input.id.endsWith('-h') ? value : (u.height ?? (u.kind === 'door' ? WALL_H : 1));
          const sill = u.kind === 'window' ? (input.id.endsWith('-sill') ? value : (u.sillHeight ?? 0.9)) : 0;
          const width = input.id.endsWith('-w') ? value : u.width;
          const reason = wall && width > wall.userData.length - 0.08 + 1e-6 ? '洞口宽度超出所属墙体可用长度'
            : height + sill > (wall?.userData.height ?? state.floorHeight ?? WALL_H) + 1e-6 ? '洞口顶部不能超过墙高' : '';
          if (reason) {
            input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(reason);
            showFieldError(input, reason); return;
          }
        }
      }
      editEntity(obj, () => fn(event), { refresh: false });
      // Enter commits while still focused; equivalent turns don't trigger any refresh.
      if (id === 'ep-rot') input.value = String(displayAngleDeg(obj.rotation.y));
      commitEditorField(input);
    });
    bind("ep-name", (e) => {
      u.name = e.target.value;
      title.textContent = u.name;
    });
    bind('ep-install-height', e => { state.selected.position.y = Number(e.target.value); });
    bind('ep-elevation', e => { state.selected.position.y = Number(e.target.value); });
    bind("ep-rot", (e) => {
      if (u.kind === "door" || u.kind === "window") {
        constrainOpeningToWall(state.selected);
        attachGizmoIfNeeded();
        return;
      }
      const deg = Number(e.target.value);
      state.selected.rotation.y = inputAngleRad(state.selected.rotation.y, deg);
      attachGizmoIfNeeded();
    });

    if (u.kind === "wall") {
      const applyWall = (e) => {
        const anchor = $("ep-anchor")?.value || "center";
        if (e.target.id === "ep-length") setWallLength(state.selected, Number(e.target.value), anchor);
        if (e.target.id === "ep-height") u.height = Number(e.target.value);
        attachGizmoIfNeeded();
      };
      bind("ep-length", applyWall);
      bind("ep-height", applyWall);
      bind("ep-anchor", applyWall);
    } else if (u.kind === "door") {
      const applyDoor = (e) => {
        if (e.target.id === 'ep-door-w') u.width = Number(e.target.value);
        if (e.target.id === 'ep-door-h') u.height = Number(e.target.value);
        refreshOpeningMarker(state.selected);
        constrainOpeningToWall(state.selected);
        rebuildOpeningsFor(state.selected);
      };
      bind("ep-door-w", applyDoor);
      bind("ep-door-h", applyDoor);
    } else if (u.kind === "window") {
      const applyWin = (e) => {
        if (e.target.id === "ep-win-w") u.width = Number(e.target.value);
        if (e.target.id === "ep-win-h") u.height = Number(e.target.value);
        if (e.target.id === "ep-win-sill") u.sillHeight = Number(e.target.value);
        refreshOpeningMarker(state.selected);
        constrainOpeningToWall(state.selected);
        rebuildOpeningsFor(state.selected);
      };
      bind("ep-win-w", applyWin);
      bind("ep-win-h", applyWin);
      bind("ep-win-sill", applyWin);
    } else {
      const feedback = $("ep-feedback-device");
      if (feedback) {
        for (const device of state.devices) {
          if (device.type !== 'switch') continue;
          const label = [device.room, device.name || device.id].filter(Boolean).join(' · ');
          feedback.add(new Option(label, device.id));
        }
        feedback.value = u.feedbackDeviceId || '';
        if (u.feedbackDeviceId && !feedback.value) {
          const missing = new Option('来源开关已失效', u.feedbackDeviceId, false, true);
          missing.disabled = true;
          feedback.add(missing);
        }
        feedback.disabled = !!directPower || feedback.options.length === 1;
        if (!directPower) bind('ep-feedback-device', () => {
          u.feedbackDeviceId = state.devices.find(d => d.type === 'switch' && d.id === feedback.value)?.id || null;
        });
      }
      const ent = $("ep-entity");
      if (ent) {
        const domains = furnitureDomains[u.type];
        const list = ha.status === "connected" ? ha.listEntities(domains) : [];
        for (const st of list) {
          const opt = document.createElement("option");
          opt.value = st.entity_id;
          opt.textContent = `${st.attributes?.friendly_name || st.entity_id}`;
          ent.appendChild(opt);
        }
        if (u.entityId && ![...ent.options].some((o) => o.value === u.entityId)) {
          const opt = document.createElement("option");
          opt.value = u.entityId;
          opt.textContent = u.entityId;
          ent.appendChild(opt);
        }
        ent.value = u.entityId || "";
        const target = { kind: 'furniture', id: u.id };
        ent.addEventListener('change', event => {
          if (state.selected?.userData !== u || ha.status !== 'connected'
            || (ent.value && !domains.includes(ent.value.split('.')[0]))
            || !changeBinding(target, ent.value || null, event.detail)) ent.value = u.entityId || '';
        });
        attachEntityPicker(ent, {
          isConnected: () => ha.status === 'connected',
          getEntities: () => ha.listEntities(domains),
          getState: id => ha.getState(id),
          isEnabled: () => canEditKind('furniture') && state.selected?.userData.id === u.id,
          getBindingOwners: () => bindingOwners(target),
        });
      }
      $("ep-device-control")?.addEventListener("click", () => openFurniturePanel(state.selected));
      const openInput = $("ep-open");
      let openBefore = null;
      openInput?.addEventListener("pointerdown", () => { openBefore = entitySnapshot(state.selected); });
      openInput?.addEventListener("input", (e) => {
        if (!openBefore) openBefore = entitySnapshot(state.selected);
        const t = Number(e.target.value) / 100;
        setCurtainOpenness(state.selected, t);
      });
      openInput?.addEventListener("change", () => {
        finishEntityEdit(state.selected, openBefore, { refresh: false });
        openBefore = null;
      });
    }
  }

  function syncEditPanelNumbers() {
    if (!state.selected) return;
    const set = (id, v) => {
      const el = $(id);
      if (el && document.activeElement !== el) el.value = v;
    };
    set("ep-rot", displayAngleDeg(state.selected.rotation.y));
    syncFurnitureMountField();
    if (state.selected.userData.kind === 'furniture') set('ep-elevation', (Number(state.selected.position.y) || 0).toFixed(3));
    showFurnitureFacing();
    const u = state.selected.userData;
    if (u.kind === "wall") {
      set("ep-length", u.length.toFixed(2));
      set("ep-height", u.height.toFixed(2));
    } else if (u.kind === 'door' || u.kind === 'window') {
      const prefix = u.kind === 'door' ? 'ep-door' : 'ep-win';
      set(`${prefix}-w`, (u.width ?? .85).toFixed(2)); set(`${prefix}-h`, (u.height ?? 1).toFixed(2));
      if (u.kind === 'window') set('ep-win-sill', (u.sillHeight ?? .9).toFixed(2));
    }
  }

  return {
    refreshEditPanel, syncEditPanelNumbers,
  };
}
