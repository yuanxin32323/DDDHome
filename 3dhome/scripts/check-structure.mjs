/**
 * Static structure check for DDDHome shell (criterion 1).
 * Run: node scripts/check-structure.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODE_TAB_LABELS } from "../js/home-logic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "css", "style.css"), "utf8");
const theme = fs.readFileSync(path.join(root, "css", "ui-proposal-theme.css"), "utf8");

let passed = 0;
let failed = 0;
const lines = [];

function check(cond, msg) {
  if (cond) {
    passed++;
    lines.push(`PASS ${msg}`);
    console.log(`PASS ${msg}`);
  } else {
    failed++;
    lines.push(`FAIL ${msg}`);
    console.log(`FAIL ${msg}`);
  }
}

check(html.includes('id="scene"'), "canvas #scene present");
check(!/id="(?:scene-selector|home-panel-group|btn-scenes-toggle|btn-device-list|floor-scenes-empty)"/.test(html),
  "preview omits legacy device and scene list controls");
check(!/id="(?:weather-temp|weather-info|clock|room-deck-toggle)"/.test(html) && !html.includes('class="top-bar'),
  "preview omits the top navigation and duplicate room deck button");
const bottomMenu = html.match(/id="mode-tabs"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
check(bottomMenu.includes('id="scene-deck-toggle"') && bottomMenu.includes('id="btn-edit-toggle"')
  && bottomMenu.match(/<button\b/g)?.length === 6, 'bottom menu includes four device categories, scenes and edit');
const stageActions = html.match(/id="ui-stage-actions"[^>]*>([\s\S]*?)id="view-switcher"/)?.[1] ?? '';
check(/id="scene-tag-controls"[\s\S]*id="scene-tags-toggle"[\s\S]*id="label-style-toggle"[\s\S]*id="label-style-menu"/.test(stageActions),
  'preview keeps tag visibility and style controls together to the left of the view switcher');
check(html.includes('id="floor-switcher"'), "floor switcher present");
check(html.includes('id="mode-tabs"'), "mode tabs present");
check(html.includes('href="css/ui-proposal-theme.css"') && /:root\s*\{[^}]*--accent:\s*#8de8c3;/.test(theme),
  'shared mint accent for preview and editor');
check(css.includes("100vw") && css.includes("100vh"), "full-viewport shell");

check(html.includes('id="room-deck"'), 'preview retains the room device deck');
check(html.includes('id="scene-deck"') && html.includes('id="scene-deck-close"')
  && bottomMenu.includes('aria-controls="scene-deck"'), 'preview has a separate scene deck with open and close controls');
check(!html.includes('data-scene='), 'fixed scene presets removed');
check(!html.includes('id="quick-stats"'), 'preview statistics removed');
check(html.includes('href="css/list-theme.css"'), 'shared continuous-list theme loaded');
const tabLabels = [...bottomMenu.matchAll(/class="tab-name[^"]*"[^>]*>([^<]*)</g)].map(match => match[1].trim());
check(tabLabels.join(',') === [...MODE_TAB_LABELS, '编辑'].join(','), 'bottom labels follow preview shortcut order');
const modes = [...bottomMenu.matchAll(/data-mode="([^"]+)"/g)].map(match => match[1]);
check(modes.join(',') === 'lighting,devices,env,security', 'preview merges curtains into devices and keeps scenes separate');

check(html.includes('data-tool="zone"'), "security zone draw tool");
const main = fs.readFileSync(path.join(root, 'js', 'main.js'), 'utf8');
check(main.includes('initSelectionActions('), 'selection actions are initialized');
check(html.includes('id="plan-tool-stack"') && html.includes('id="drawing-actions"'), 'drawing actions share the plan toolbar position');
check(html.includes('data-draw-action="snap"'), 'drawing toolbar includes snap');
check(!html.includes('data-draw-action="ortho"') && !html.includes('id="nf-ortho"'), 'no forced orthogonal mode');
check(main.includes('initAiModeling(') && html.includes('css/ai-modeling.css'), 'AI entry and responsive dialog stylesheet are wired');
check(fs.existsSync(path.join(root, "js", "zones.js")), "js/zones.js exists");
check(html.includes('src="js/main.js') || html.includes("js/main.js"), "entry main.js module");
check(fs.existsSync(path.join(root, "js", "main.js")), "js/main.js exists");
check(fs.existsSync(path.join(root, "js", "home-logic.js")), "js/home-logic.js exists");
check(fs.existsSync(path.join(root, "js", "scenes.js")), "js/scenes.js exists");

console.log(`\nStructure: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

// export text for scratch capture
export const report = lines.join("\n") + `\nResult: ${passed} passed, ${failed} failed\n`;
