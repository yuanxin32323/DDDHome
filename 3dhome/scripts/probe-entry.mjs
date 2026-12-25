/**
 * Browser probe: server is assumed running at BASE_URL (default http://127.0.0.1:28256/)
 * Uses Playwright if available.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { listenOptions } from "../server.mjs";

const scratch = process.env.SCRATCH || fs.mkdtempSync(path.join(tmpdir(), "3dhome-probe-"));
const base = process.env.BASE_URL || `http://127.0.0.1:${listenOptions(process.env).port}/`;

fs.mkdirSync(scratch, { recursive: true });

const errors = [];
const log = [];
function say(m) {
  log.push(m);
  console.log(m);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
page.on("pageerror", (e) => errors.push(String(e.message || e)));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
});

try {
  await page.goto(base, { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForTimeout(1500);

  const hasCanvas = await page.locator("#scene").count();
  const legacyLists = await page.locator("#btn-device-list, #btn-scenes-toggle, #home-panel-group, #scene-selector, #device-list-panel:visible").count();
  const tabLabels = await page.locator("#mode-tabs .tab-item:visible .tab-name").allTextContents();
  const legacyHeader = await page.locator(".top-bar:visible, .title-bar:visible, #room-deck-toggle, #btn-settings:visible").count();
  const navigation = await page.locator("#mode-tabs > #btn-edit-toggle:visible, #ui-stage-actions #view-switcher:visible, #floor-rail #floor-switcher:visible").count();

  say(`canvas #scene: ${hasCanvas}`);
  say(`legacy preview list controls: ${legacyLists}`);
  say(`tab labels: ${JSON.stringify(tabLabels)}`);
  say(`legacy preview header: ${legacyHeader}`);
  say(`edit, view and floor controls: ${navigation}/3`);
  say(`page errors: ${errors.length ? errors.join(" | ") : "none"}`);

  const needTabs = ["照明", "设备", "环境", "安防", "场景", "编辑"];
  const okTabs = tabLabels.length === needTabs.length && needTabs.every((label, i) => tabLabels[i].trim() === label);
  const ok = hasCanvas > 0 && !legacyLists && okTabs && !legacyHeader && navigation === 3 && errors.length === 0;

  say(`structure_ok: ${ok}`);
  if (!ok) {
    if (legacyLists) say("FAIL legacy preview list controls present");
    if (!okTabs) say("FAIL unexpected tab labels or order");
    if (errors.length) say("FAIL page errors present");
  }

  const shot = path.join(scratch, "entry-screenshot.png");
  await page.screenshot({ path: shot, fullPage: true });
  say(`screenshot: ${shot}`);

  fs.writeFileSync(path.join(scratch, "browser-console.log"), log.concat(errors.map((e) => "ERR " + e)).join("\n"), "utf8");
  if (!ok) process.exitCode = 1;
} catch (e) {
  say(`PROBE_ERROR: ${e.message || e}`);
  fs.writeFileSync(path.join(scratch, "browser-unavailable.log"), String(e.stack || e), "utf8");
  process.exitCode = 1;
} finally {
  await browser.close();
}
