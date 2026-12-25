/**
 * Creating a new floor must not wipe 1F walls/rooms after save + switch back.
 */
import { chromium } from "playwright";
import { newSQLiteContext } from "./sqlite-browser-fixture.mjs";

const say = (m) => console.log(m);

const browser = await chromium.launch({ headless: true });
const context = await newSQLiteContext(browser);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message || e)));

let failed = 0;
const pass = (m) => say(`PASS ${m}`);
const fail = (m) => {
  failed++;
  say(`FAIL ${m}`);
};

try {
  await page.goto("/", { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });

  const roomsBefore = await page.locator("#floor-area-list button:not(.pending-area) span").allTextContents();
  say(`rooms before: ${JSON.stringify(roomsBefore)}`);
  if (!roomsBefore.includes("客厅")) fail("default 1F missing 客厅");
  else pass("default 1F has 客厅");

  await page.locator("#btn-edit-toggle").click();
  await page.locator("#editor-floor-menu summary").click();
  await page.locator("#btn-new-floor").click();
  await page.locator("#new-floor-panel").waitFor({ state: "visible", timeout: 5000 });
  const saved = page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok());
  await page.locator("#new-floor-create").click();
  await saved;
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'hidden' });

  const floors = await page.locator("#floor-switcher .floor-btn[data-floor-id] .text").allTextContents();
  say(`floor buttons: ${JSON.stringify(floors)}`);
  if (floors.length < 2) fail("new floor did not add a floor button");
  else pass("two floors in switcher");

  const oneF = page.locator("#floor-switcher .floor-btn").filter({ hasText: "1F" }).first();
  await oneF.click();
  await page.locator('#floor-area-list button:not(.pending-area) span').filter({ hasText: '客厅' }).first().waitFor({ state: 'attached' });

  const roomsAfter = await page.locator("#floor-area-list button:not(.pending-area) span").allTextContents();
  say(`rooms after switch to 1F: ${JSON.stringify(roomsAfter)}`);
  if (!roomsAfter.includes("客厅")) fail("1F rooms/walls lost after creating a new floor");
  else pass("1F 客厅 still present after new floor");

  if (errors.length) fail(`page errors: ${errors.join(" | ")}`);
  else pass("no page errors");

  say(`result: ${failed === 0 ? "ok" : "failed"}`);
  if (failed) process.exitCode = 1;
} catch (e) {
  say(`PROBE_ERROR: ${e.message || e}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
