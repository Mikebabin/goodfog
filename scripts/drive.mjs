// Walks the page in headless Chrome and fails on a page error or a broken invariant. No dependencies.
//
//   node scripts/drive.mjs [--url http://127.0.0.1:8790/] [--out DIR] [--size 390x844]
//                          [--light] [--steps FILE.mjs]
//
// Point it at scripts/serve_fixture.py (recorded forecast, no network). It reads
// /api/snapshot itself, then checks the page against it: every viewpoint has a button and a
// map dot, every day has a tab, every window has a Plan cell, each tab shows a verdict, a
// button and a map dot both change the selection. When the server has drive times on
// (serve_fixture.py --drive) it also walks the address box. It saves full-page screenshots
// to --out, prints what it read as JSON, and exits 1 if the page threw, shows its error box,
// prints "undefined"/"NaN", or a count is off.
//
// Network requests: only to --url (the page, its assets, one GET /api/snapshot from this
// script; with drive on, one GET /api/geocode per address and one POST /api/drive, which the
// fixture server answers with made-up data). Against anything that is not localhost the
// address box is left alone and --steps is refused, so the walk is GET-only there.
//
// For a feature of your own pass --steps: a module whose default export is
// `async (page) => {...}`; what it returns is printed. `page` has js, click, type, text,
// count, wait, shot, sleep, width, height and log; they take CSS selectors (the page has no ids).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};
const url = flag("url", "http://127.0.0.1:8790/").replace(/\/?$/, "/");
const out = resolve(flag("out", join(tmpdir(), "goodfog-drive")));
const [width, height] = flag("size", "390x844").split("x").map(Number);
const light = args.includes("--light");
const stepsFile = flag("steps", null);
const local = ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
if (!local && stepsFile) {
  console.error("Refusing to run a --steps file against a site that is not localhost.");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const port = 9300 + Math.floor(Math.random() * 500);
const chromePath = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const chrome = spawn(
  chromePath,
  ["--headless=new", `--remote-debugging-port=${port}`, "--hide-scrollbars", "--no-first-run",
   `--window-size=${width},${height}`, `--user-data-dir=${join(out, "profile-" + port)}`, "about:blank"],
  { stdio: "ignore" },
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
try {
  const snapshot = await fetch(url + "api/snapshot").then((r) => r.json()).catch(() => null);
  if (!snapshot?.viewpoints) throw new Error(`No snapshot at ${url}api/snapshot: is scripts/serve_fixture.py running?`);

  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
    } catch {}
  }
  if (!target) throw new Error(`Chrome did not start (${chromePath}); set CHROME to its path.`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  const errors = [];
  const problems = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) waiting.get(d.id)?.(d.result ?? d.error);
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
  };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
  const q = JSON.stringify;
  const page = {
    width, height, sleep, js, log: {},
    count: (sel) => js(`document.querySelectorAll(${q(sel)}).length`),
    text: (sel) => js(`document.querySelector(${q(sel)})?.textContent.trim().replace(/\\s+/g, " ") ?? null`),
    click: async (sel, nth = 0) => {
      const hit = await js(`(() => { const e = document.querySelectorAll(${q(sel)})[${nth}]; if (!e) return false; e.dispatchEvent(new MouseEvent("click", { bubbles: true })); return true; })()`);
      if (!hit) throw new Error(`Nothing to click at ${sel} [${nth}]`);
      await sleep(150);
    },
    type: (sel, v) => js(`(() => { const e = document.querySelector(${q(sel)}); e.value = ${q(v)}; e.dispatchEvent(new Event("input", { bubbles: true })); })()`),
    wait: async (sel, ms = 8000) => {
      for (let t = 0; t < ms; t += 200) { if (await page.count(sel)) return; await sleep(200); }
      throw new Error(`Timed out waiting for ${sel}`);
    },
    shot: async (name) => writeFileSync(join(out, `${name}-${width}${light ? "-light" : ""}.png`),
      Buffer.from((await send("Page.captureScreenshot", { captureBeyondViewport: true })).data, "base64")),
  };
  const expect = (what, got, want) => { if (got !== want) problems.push(`${what}: page shows ${q(got)}, expected ${q(want)}`); };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 800 });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: light ? "light" : "dark" }] });
  await send("Page.navigate", { url });
  await page.wait(".loc-btn");

  const { log } = page;
  log.url = url;
  log.build = await page.text("footer .build");
  log.viewpoints = await page.count(".loc-btn");
  log.dots = await page.count("svg g.dot");
  log.land = await page.count("svg path.land");
  expect("viewpoint buttons", log.viewpoints, snapshot.viewpoints.length);
  expect("map dots", log.dots, snapshot.viewpoints.length);
  if (!log.land) problems.push("the map drew no land");
  log.links = await page.count("a.resource-link");
  if (!log.links) problems.push("no verify links or cameras");

  // Day strip: every day tab shows a verdict; a day with both halves offers the toggle.
  const days = new Set(snapshot.windows.map((w) => w.day)).size;
  expect("tabs", await page.count(".tabs .tab"), days + 1);
  log.tabs = [];
  for (let i = 0; i < days; i++) {
    await page.click(".tabs .tab", i);
    const seen = { tab: await page.text(".tabs .tab.active"), halves: await page.count(".half button") };
    for (let h = 0; h < Math.max(seen.halves, 1); h++) {
      if (seen.halves) await page.click(".half button", h);
      const verdict = await page.text(".verdict-label");
      const score = await page.text(".verdict-score");
      if (!verdict || !/^\d+% /.test(score ?? "")) problems.push(`${seen.tab} half ${h}: no verdict`);
      (seen.views ??= []).push(`${await page.text(".timing-row .timing-label")}: ${verdict}, ${score}`);
    }
    log.tabs.push(seen);
    if (i === 1) await page.shot("window");
  }

  // Plan: one cell per window; a cell opens its window.
  await page.click(".tabs .tab", days);
  log.plan = { title: await page.text(".card h3"), cells: await page.count("button.cell"), best: await js(`document.querySelector("button.cell.best")?.getAttribute("aria-label") ?? null`) };
  expect("plan cells", log.plan.cells, snapshot.windows.length);
  if (!log.plan.best) problems.push("Plan marks no best window");
  await page.shot("plan");
  await page.click("button.cell", 0);
  if (!(await page.count(".verdict-banner"))) problems.push("a Plan cell did not open its window");

  // Selection: a button, then a map dot; the ring and the map label follow.
  await page.click(".loc-btn", 1);
  log.picked = await page.text(".loc-btn.active .loc-name");
  expect("map label after a button", await page.text("svg text.name"), log.picked);
  await page.click("svg g.dot", 2);
  log.pickedOnMap = await page.text(".loc-btn.active .loc-name");
  expect("button after a map dot", log.pickedOnMap, snapshot.viewpoints[2].name);
  expect("selection rings", await page.count("svg circle.ring"), 1);

  // Drive times: only when the server has them on, and only on localhost (it sends a POST).
  log.drive = snapshot.features?.drive ? (local ? "on" : "on, not walked: not localhost") : "off";
  expect("address box", (await page.count(".origin")) > 0, snapshot.features?.drive === true);
  if (log.drive === "on") {
    await page.type(".origin input", "nowhere");
    await page.click('.origin button[type="submit"]');
    await page.wait(".origin .err");
    log.noMatch = await page.text(".origin .err");
    await page.type(".origin input", "1 Fixture Street");
    await page.click('.origin button[type="submit"]');
    await page.wait(".loc-drive");
    log.origin = await page.text(".origin .resolved span");
    log.driveTimes = await page.count(".loc-drive");
    expect("drive times", log.driveTimes, snapshot.viewpoints.length);
    log.timing = await js(`[...document.querySelectorAll(".timing-row")].map((r) => [...r.children].map((c) => c.textContent.trim()).join(": "))`);
    if (!log.timing.some((r) => r.startsWith("Leave by"))) problems.push("no Leave by row with drive times on");
    await page.shot("drive");
    await page.click(".origin .clear");
    expect("drive times after clearing", await page.count(".loc-drive"), 0);
  }

  const words = await js(`document.querySelector(".container").innerText`);
  for (const bad of ["undefined", "NaN", "[object"]) if (words.includes(bad)) problems.push(`the page prints "${bad}"`);
  if (await page.count(".error-box")) problems.push(`error box: ${await page.text(".error-box")}`);

  if (stepsFile) log.steps = await (await import(pathToFileURL(resolve(stepsFile)).href)).default(page);
  await sleep(300); // let a late exception arrive
  log.problems = problems;
  log.errors = errors;
  log.screenshots = out;
  console.log(JSON.stringify(log, null, 1));
  failed = errors.length > 0 || problems.length > 0;
  ws.close();
} catch (error) {
  console.error(String(error.stack ?? error));
  failed = true;
} finally {
  chrome.kill();
}
process.exit(failed ? 1 : 0);
