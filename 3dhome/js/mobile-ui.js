const MOBILE_QUERY = "(max-width: 900px)";
const FORM_CONTROL_SELECTOR = "input, select, textarea";

function isMobileLayout() {
  return window.matchMedia(MOBILE_QUERY).matches;
}

function setExpanded(button, expanded) {
  button.setAttribute("aria-expanded", String(expanded));
  button.setAttribute("aria-label", expanded ? "收起面板" : "展开面板");
  button.title = expanded ? "收起面板" : "展开面板";
}

function installPanelSheetControls() {
  document.querySelectorAll(".panel").forEach((panel) => {
    const header = panel.querySelector(":scope > .panel-header");
    const body = panel.querySelector(":scope > .panel-body, :scope > .catalog-grid, :scope > .shortcuts-grid");
    if (!header || !body || header.querySelector(".panel-sheet-toggle")) return;

    if (!body.id) body.id = `${panel.id}-content`;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "panel-sheet-toggle";
    toggle.setAttribute("aria-controls", body.id);
    toggle.innerHTML = '<span aria-hidden="true"></span>';
    setExpanded(toggle, true);
    toggle.addEventListener("click", () => {
      const expanded = panel.classList.toggle("sheet-collapsed") === false;
      setExpanded(toggle, expanded);
    });
    header.insertBefore(toggle, header.querySelector(".icon-btn"));

    new MutationObserver(() => {
      if (!panel.classList.contains("hidden")) return;
      if (panel.classList.contains("sheet-collapsed")) panel.classList.remove("sheet-collapsed");
      setExpanded(toggle, true);
    }).observe(panel, { attributes: true, attributeFilter: ["class"] });
  });
}

function installToolbarDrawerControl() {
  const toolbar = document.getElementById("edit-toolbar");
  if (!toolbar || toolbar.querySelector(".toolbar-drawer-toggle")) return;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "toolbar-drawer-toggle";
  toggle.setAttribute("aria-controls", "edit-toolbar");
  toggle.innerHTML = '<span aria-hidden="true"></span>';
  setExpanded(toggle, true);
  toggle.addEventListener("click", () => {
    const collapsed = toolbar.classList.toggle("drawer-collapsed");
    document.body.classList.toggle("edit-tools-collapsed", collapsed);
    setExpanded(toggle, !collapsed);
  });
  toolbar.prepend(toggle);

  new MutationObserver(() => {
    if (!toolbar.classList.contains("hidden")) return;
    if (toolbar.classList.contains("drawer-collapsed")) toolbar.classList.remove("drawer-collapsed");
    if (document.body.classList.contains("edit-tools-collapsed")) {
      document.body.classList.remove("edit-tools-collapsed");
    }
    setExpanded(toggle, true);
  }).observe(toolbar, { attributes: true, attributeFilter: ["class"] });
}

function accessibleNameFromContext(control) {
  const explicitLabel = control.id && document.querySelector(`label[for="${CSS.escape(control.id)}"]`);
  if (explicitLabel?.textContent?.trim()) return explicitLabel.textContent.trim();
  const rowLabel = control.closest(".row, .snap-row, .field")?.querySelector(":scope > span, :scope > label");
  return rowLabel?.textContent.trim() || control.title || "控件";
}

function enhanceControlAccessibility() {
  document.querySelectorAll("button").forEach((button) => {
    if (!button.hasAttribute("type")) button.type = "button";
    if (!button.getAttribute("aria-label") && !button.textContent.trim() && button.title) {
      button.setAttribute("aria-label", button.title);
    }
  });

  document.querySelectorAll('input[type="range"], input[type="checkbox"]').forEach((control) => {
    if (!control.getAttribute("aria-label") && !control.getAttribute("aria-labelledby")) {
      control.setAttribute("aria-label", accessibleNameFromContext(control));
    }
  });

  document.querySelectorAll(".mode-btn, .view-btn").forEach((button) => {
    const syncPressed = () => button.setAttribute("aria-pressed", String(button.classList.contains("active")));
    syncPressed();
    new MutationObserver(syncPressed).observe(button, { attributes: true, attributeFilter: ["class"] });
  });
}

function syncVisualViewport() {
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--visual-viewport-height", `${Math.round(viewportHeight)}px`);
  const focusedControl = document.activeElement?.matches?.(FORM_CONTROL_SELECTOR);
  const keyboardOpen = (isMobileLayout() || document.body.classList.contains('touch-input')) && focusedControl && viewportHeight < window.innerHeight * 0.78;
  document.body.classList.toggle("virtual-keyboard-open", Boolean(keyboardOpen));
}

function bindVisualViewport() {
  syncVisualViewport();
  window.addEventListener("resize", syncVisualViewport, { passive: true });
  window.visualViewport?.addEventListener("resize", syncVisualViewport, { passive: true });
  document.addEventListener("focusin", syncVisualViewport);
  document.addEventListener("focusout", () => requestAnimationFrame(syncVisualViewport));
}

installPanelSheetControls();
installToolbarDrawerControl();
enhanceControlAccessibility();
bindVisualViewport();
document.addEventListener('pointerdown', event => {
  document.body.classList.toggle('touch-input', event.pointerType === 'touch' || event.pointerType === 'pen');
}, true);
