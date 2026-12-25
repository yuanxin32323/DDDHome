/**
 * Right-click context menu for 3D entities.
 */
import { state } from "./state.js";
import { $ } from "./utils.js";
import { canvas } from "./scene.js";

let menuEl = null;
let targetObj = null;

/** Callbacks registered by main/editor */
const hooks = {
  selectEntity: () => {},
  deleteSelected: () => {},
  duplicateSelected: () => {},
  setEditMode: () => {},
  snapToWall: () => {},
  rotateSelectedQuarterTurn: () => {},
};

export function registerContextMenuHooks(h) {
  Object.assign(hooks, h);
}

function findEntityRoot(obj) {
  let o = obj;
  while (o) {
    if (o.userData?.editable) return o;
    if (o.userData?.entityRoot) return o.userData.entityRoot;
    o = o.parent;
  }
  return null;
}

function showMenu(x, y, obj) {
  if (!menuEl) return;
  targetObj = obj;
  const kind = obj?.userData?.kind || "";
  const isWall = kind === "wall";
  const isFurniture = kind === "furniture";

  menuEl.innerHTML = "";
  const items = [];

  if (isFurniture) {
    items.push({ label: "复制", icon: "⧉", action: "duplicate" });
    items.push({ label: "旋转 90°", icon: "↻", action: "rotate90" });
    items.push({ label: "贴墙", icon: "⊥", action: "snapWall" });
  }
  if (isWall) {
    items.push({ label: "复制", icon: "⧉", action: "duplicate" });
  }
  items.push({ label: "删除", icon: "✕", action: "delete", danger: true });

  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-item" + (item.danger ? " ctx-danger" : "");
    btn.innerHTML = `<span class="ctx-icon">${item.icon}</span><span>${item.label}</span>`;
    btn.addEventListener("click", () => {
      handleAction(item.action);
      hideMenu();
    });
    menuEl.appendChild(btn);
  }

  // Position menu
  menuEl.style.left = `${x}px`;
  menuEl.style.top = `${y}px`;
  menuEl.classList.remove("hidden");
  menuEl.classList.add("visible");

  // Adjust if overflowing viewport
  requestAnimationFrame(() => {
    const rect = menuEl.getBoundingClientRect();
    if (rect.right > window.innerWidth) menuEl.style.left = `${x - rect.width}px`;
    if (rect.bottom > window.innerHeight) menuEl.style.top = `${y - rect.height}px`;
  });
}

function hideMenu() {
  if (!menuEl) return;
  menuEl.classList.remove("visible");
  menuEl.classList.add("hidden");
  targetObj = null;
}

function handleAction(action) {
  if (!targetObj) return;
  hooks.selectEntity(targetObj);

  switch (action) {
    case "duplicate":
      hooks.duplicateSelected();
      break;
    case "delete":
      hooks.deleteSelected();
      break;
    case "rotate90":
      hooks.rotateSelectedQuarterTurn(targetObj);
      break;
    case "snapWall":
      hooks.snapToWall(targetObj);
      break;
  }
}

export function initContextMenu() {
  menuEl = $("context-menu");
  if (!menuEl) return;

  canvas.addEventListener("contextmenu", (e) => {
    if (!state.editMode) return;
    e.preventDefault();
    hideMenu();
  });

  // Hide on any click elsewhere
  document.addEventListener("pointerdown", (e) => {
    if (menuEl && !menuEl.contains(e.target)) hideMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideMenu();
  });
}
