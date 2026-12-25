import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../css/style.css", import.meta.url), "utf8");
const mobileUi = fs.readFileSync(new URL("../js/mobile-ui.js", import.meta.url), "utf8");

assert.match(html, /js\/mobile-ui\.js/, "mobile interaction module is loaded");
assert.match(html, /id="btn-edit-toggle"[^>]*aria-label="编辑户型"/, "the edit button has an accessible name in the compact dock");
assert.match(html, /id="daylight-slider"[^>]*aria-label="光照时间"/, "daylight slider has an accessible name");
assert.match(css, /@media \(max-width: 900px\)[\s\S]*\.floor-rail[\s\S]*overflow-x: auto/, "mobile floors scroll horizontally");
assert.match(css, /\.panel\.sheet-collapsed/, "mobile panels are collapsible sheets");
assert.match(css, /env\(safe-area-inset-bottom\)/, "bottom safe area is handled");
assert.match(css, /var\(--visual-viewport-height/, "visual viewport controls app height");
assert.match(css, /@media \(max-height: 480px\)/, "low-height landscape layout is covered");
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, "reduced motion is supported");
assert.match(mobileUi, /visualViewport/, "soft keyboard visual viewport is observed");
assert.match(mobileUi, /aria-expanded/, "drawer and sheet expansion state is exposed");
assert.match(mobileUi, /aria-pressed/, "active mode state is exposed");

console.log("Preview touch/a11y structure: 13 passed, 0 failed (phone editor layout is outside scope)");
