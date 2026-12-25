/**
 * Browser probe: draw-tool orbit lock + door/window snap to existing walls.
 */
import { chromium } from "playwright";
import { newSQLiteContext } from "./sqlite-browser-fixture.mjs";

const errors = [];
const say = (m) => console.log(m);

const browser = await chromium.launch({ headless: true });
const context = await newSQLiteContext(browser);
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(String(e.message || e)));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
});

let failed = 0;
function pass(msg) {
  say(`PASS ${msg}`);
}
function fail(msg) {
  failed++;
  say(`FAIL ${msg}`);
}

try {
  await page.goto("/", { waitUntil: "networkidle", timeout: 45000 });
  await page.locator("#boot-loader").waitFor({ state: "hidden" });
  await page.locator("#btn-edit-toggle").click({ force: true });
  await page.locator("#edit-toolbar").waitFor({ state: "visible", timeout: 8000 });
  await page.waitForTimeout(200);

  await page.locator('.tool-btn[data-tool="wall"]').click({ force: true });
  await page.waitForTimeout(200);
  const wallDraw = await page.evaluate(() => document.body.classList.contains("draw-tool"));
  if (wallDraw) pass("wall tool sets draw-tool (left-click not orbit)");
  else fail("wall tool missing draw-tool class");


  await page.locator('.tool-btn[data-tool="door"]').click();
  await page.waitForTimeout(150);
  const doorDraw = await page.evaluate(() => document.body.classList.contains("draw-tool"));
  if (doorDraw) pass("door tool keeps draw-tool lock");
  else fail("door tool missing draw-tool class");

  await page.evaluate(() => {
    const canvas = document.getElementById("scene");
    const r = canvas.getBoundingClientRect();
    const x = r.left + r.width * 0.5;
    const y = r.top + r.height * 0.55;
    const fire = (type) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          pointerId: 1,
          pointerType: "mouse",
        })
      );
    fire("pointerdown");
    fire("pointerup");
  });
  await page.waitForTimeout(900);
  const toast = await page.locator(".toast-item").allTextContents();
  const panelTitle = ((await page.locator("#edit-panel-title").textContent()) || "").trim();
  const panelType = ((await page.locator("#edit-panel-type").textContent()) || "").trim();
  say(`toasts: ${JSON.stringify(toast)}`);
  say(`edit panel: ${panelTitle} / ${panelType}`);
  const snapped =
    panelTitle.includes("门") ||
    panelType.includes("门") ||
    toast.some((t) => t.includes("已吸附到墙体") || t.includes("请靠近墙体"));
  if (snapped) pass("door placement snapped or prompted for wall");
  else fail("door click did not snap or prompt");

  if (errors.length) {
    fail(`page errors: ${errors.join(" | ")}`);
  } else pass("no page errors");

  say(`result: ${failed === 0 ? "ok" : "failed"}`);
  if (failed) process.exitCode = 1;
} catch (e) {
  say(`PROBE_ERROR: ${e.message || e}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
