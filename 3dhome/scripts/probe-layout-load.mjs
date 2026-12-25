/**
 * Browser probe: first-visit layout must show geometry without clicking 重置.
 */
import { chromium } from "playwright";
import { newSQLiteContext, seedSQLite } from "./sqlite-browser-fixture.mjs";

function say(m) {
  console.log(m);
}

const browser = await chromium.launch({ headless: true });

async function openWithSQLite(payload) {
  const context = await newSQLiteContext(browser);
  if (payload) seedSQLite(context, payload);
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
  await page.goto("/", { waitUntil: "networkidle", timeout: 45000 });
  await page.waitForFunction(() => document.querySelector('#boot-loader').hidden || !document.querySelector('#boot-retry').hidden);
  const rooms = await page.locator("#floor-area-list button:not(.pending-area) span").allTextContents();
  const failure = await page.locator('#boot-retry').isVisible() ? await page.locator('#boot-progress-message').textContent() : '';
  const saved = await (await context.request.get('/api/layout')).json();
  await context.close();
  return { rooms: rooms.map((t) => t.trim()).filter(Boolean), failure, saved, pageErrors };
}

let failed = 0;
try {
  const fresh = await openWithSQLite(null);
  say(`fresh rooms: ${JSON.stringify(fresh.rooms)}`);
  say(`fresh errors: ${fresh.pageErrors.join(" | ") || "none"}`);
  if (fresh.failure || !fresh.rooms.includes("客厅") || fresh.rooms.length < 4) {
    say("FAIL fresh visit did not show default rooms");
    failed++;
  } else say("PASS fresh visit shows default rooms");
  if (fresh.pageErrors.length) {
    say("FAIL fresh page errors");
    failed++;
  }

  const nested = await openWithSQLite({
    version: 2,
    floors: [
      {
        id: "fl-probe",
        name: "1F",
        walls: [
          { id: "w1", x1: -4, z1: 2, x2: 4, z2: 2 },
          { id: "w2", x1: -4, z1: 2, x2: -4, z2: -3 },
          { id: "w3", x1: -4, z1: -3, x2: 4, z2: -3 },
          { id: "w4", x1: 4, z1: -3, x2: 4, z2: 2 },
        ],
        furniture: [{ id: "f1", type: "sofa", x: 0, z: 0, rotY: 0 }],
        doors: [],
        windows: [],
        devices: [],
        rooms: [{ id: "r-probe", name: "探针厅", x: 0, z: 0 }],
      },
    ],
    activeFloorId: "fl-probe",
    idSeq: 20,
  });
  say(`nested-v2 rooms: ${JSON.stringify(nested.rooms)}`);
  say(`nested-v2 errors: ${nested.pageErrors.join(" | ") || "none"}`);
  if (nested.failure || !nested.rooms.includes("探针厅")) {
    say("FAIL version-2 floors[] did not load nested rooms");
    failed++;
  } else say("PASS version-2 floors[] loads nested rooms (no reset needed)");
  if (nested.pageErrors.length) {
    say("FAIL nested page errors");
    failed++;
  }

  const empty = await openWithSQLite({
    version: 2,
    floors: [{ id: "empty", name: "1F", walls: [], furniture: [], devices: [], rooms: [] }],
    activeFloorId: "empty",
  });
  say(`empty-v2 rooms: ${JSON.stringify(empty.rooms)}`);
  if (!empty.failure.includes('SQLite') || empty.saved.revision !== 1 || empty.saved.floors[0]?.id !== 'empty') {
    say("FAIL invalid SQLite layout should block startup and preserve its revision");
    failed++;
  } else say("PASS invalid SQLite layout is not replaced by a demo layout");

  say(`result: ${failed === 0 ? "ok" : "failed"}`);
  if (failed) process.exitCode = 1;
} catch (e) {
  say(`PROBE_ERROR: ${e.message || e}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
