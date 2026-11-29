#!/usr/bin/env node
/* End-to-end checks with Playwright + Chromium (optional dev tool; the site itself needs no npm).
 * Usage: node tools/e2e-test.js
 * Copies the site into a temp dir under a /naruto-filler/ subpath (like GitHub Pages),
 * serves it with `python3 -m http.server`, and checks features, offline mode,
 * installability and the update banner. Also checks opening index.html via file://.
 */
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "styles.css", "app.js", "sync.js", "firebase-config.js", "manifest.json", "service-worker.js", "data", "icons"];
const SW_VERSION = fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8").match(/CACHE_VERSION = "([^"]+)"/)[1];
const PRECACHE_COUNT = (fs.readFileSync(path.join(ROOT, "service-worker.js"), "utf8").match(/const PRECACHE = \[([\s\S]*?)\]/)[1].match(/"\.\//g) || []).length;
const PORT = 8765;
const BASE = `http://localhost:${PORT}/naruto-filler/`;

let failures = 0;
// Most checks start past the first-launch "what's your name?" screen
const noSplash = () => { window.NF_NO_SPLASH = true; }; // the startup animation is tested on its own
const presetProfile = () => {
  window.NF_NO_SPLASH = true;
  window.NF_NO_CELEBRATION = true; // the arc-complete screen is tested on its own
  try {
    const key = "naruto-filler:profile:v1";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ id: "testtesttest", name: "Tester", asked: true }));
  } catch (e) { /* file:// may not allow it before load */ }
};
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) { last = await fn(); if (last) return last; await new Promise((r) => setTimeout(r, 200)); }
  return last;
}
function check(name, cond, extra) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra !== undefined ? "  — " + extra : ""}`);
  if (!cond) failures++;
}

// Ranges published at the top of animefillerlist.com/shows/naruto (independent of the per-episode table)
const AFL = {
  canon: "1-6, 8, 10-13, 17, 22, 25, 31-36, 42, 48, 50-51, 61-62, 64-65, 67-68, 73, 75-82, 84-96, 107-111, 115-125, 128-129, 132-135",
  mixed: "7, 9, 14-16, 18-21, 23-24, 27-30, 37-41, 43-47, 49, 52-60, 63, 66, 69-72, 74, 83, 98-100, 112-114, 126-127, 130-131, 141-142, 220",
  filler: "26, 97, 101-106, 136-140, 143-219",
};
const expand = (s) => s.split(",").flatMap((p) => {
  const [a, b] = p.trim().split("-").map(Number);
  return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
});
const collapse = (nums) => {
  const r = [];
  [...nums].sort((a, b) => a - b).forEach((n) => {
    const last = r[r.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else r.push([n, n]);
  });
  return r.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
};

(async () => {
  // ---- Data cross-check against the AFL summary ranges ----
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data/episodes.js"), "utf8") + "\nthis.E = EPISODES;", ctx);
  const E = ctx.E;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data/shippuden.js"), "utf8") + "\nthis.S = SHIPPUDEN_EPISODES; this.SS = SHIPPUDEN_SONGS;", ctx);
  const S = ctx.S, SS = ctx.SS;
  for (const t of Object.keys(AFL)) {
    const mine = E.filter((e) => e.type === t).map((e) => e.number).join(",");
    check(`data: "${t}" episodes match AFL summary list`, mine === expand(AFL[t]).join(","));
  }

  // ---- Prepare served copy at a subpath ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nf-e2e-"));
  const site = path.join(tmp, "naruto-filler");
  fs.mkdirSync(site);
  for (const f of FILES) fs.cpSync(path.join(ROOT, f), path.join(site, f), { recursive: true });
  // This test covers the site with sharing switched off (tools/sync-test.js covers it switched on)
  fs.writeFileSync(path.join(site, "firebase-config.js"), "const FIREBASE_CONFIG = null;\n");
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: tmp, stdio: "ignore" });
  // Wait until the server answers
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }

  const browser = await chromium.launch();
  try {
    // ================= file:// =================
    {
      // No init script here: one that touches localStorage at document start can make headless
      // Chromium hand a reloaded file:// page an empty storage area. Use the welcome screen instead.
      const page = await browser.newPage();
      await page.addInitScript(noSplash);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      await page.goto("file://" + path.join(ROOT, "index.html"));
      check("file://: 220 episodes rendered", (await page.locator(".episode").count()) === 220);
      check("file://: first launch asks for a name", await page.evaluate(() => document.getElementById("welcome-sheet").open));
      await page.fill("#welcome-name", "Tester");
      await page.click("#welcome-save");
      check("file://: no JS errors", errors.length === 0, errors.join(" | "));
      check("file://: no service worker registered", await page.evaluate(async () => {
        if (!navigator.serviceWorker) return true;
        try { return (await navigator.serviceWorker.getRegistrations()).length === 0; } catch (e) { return true; } // not allowed on file://
      }));
      check("file://: offline/install note in the menu", await page.$eval("#file-note", (e) => !e.hidden));
      check("file://: sharing explains it needs the hosted site", (await page.textContent("#sync-unavailable-text")).includes("hosted site"));
      await page.locator(`.episode >> nth=4 >> input`).check();
      await page.reload();
      check("file://: name isn't asked again", !(await page.evaluate(() => document.getElementById("welcome-sheet").open)));
      check("file://: watched state persists", await page.locator(`#ep-5 input`).isChecked());
      await page.close();
    }

    // ================= http (features) =================
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(presetProfile);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    let navigations = 0;
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) navigations++; });
    await page.goto(BASE);
    await page.waitForSelector("#ep-220", { state: "attached" });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(1000);
    check("sw: first visit installs without reloading the page", navigations === 1, navigations);

    const visibleNums = () => page.$$eval(".episode:not([hidden])", (els) => els.map((e) => Number(e.id.slice(3))));
    const show = (v) => page.click(`#filters [data-show="${v}"]`);
    const isOpen = (id) => page.evaluate((i) => document.getElementById(i).open, id);
    const openMenu = async () => { if (!(await isOpen("menu-sheet"))) await page.click("#menu-open"); };
    const closeSheets = () => page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
    const closeSheetsOn = (pg) => pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
    const menuSwitch = async (id) => {
      await openMenu(); await page.click("#" + id); await closeSheets();
      if (id === "spoiler-shield") { // the blur washes down once the menu's close event arrives: wait for it to start, then to finish
        await waitFor(() => page.evaluate(() => document.body.classList.contains("shield-wave")), 600);
        await waitFor(() => page.evaluate(() => !document.body.classList.contains("shield-wave")), 3000);
      }
    };
    const openGuide = async () => { await openMenu(); await page.click("#menu-guide"); };
    const expandAllArcs = () => page.evaluate(() => document.querySelectorAll('.arc-head[aria-expanded="false"]').forEach((b) => b.click()));
    const resetArcChoices = async () => {
      await page.evaluate(() => {
        const key = "naruto-filler:prefs:v1";
        const p = JSON.parse(localStorage.getItem(key) || "{}");
        p.arcOpen = {};
        localStorage.setItem(key, JSON.stringify(p));
      });
      await page.reload();
    };

    check("http: 220 episodes rendered", (await page.locator(".episode").count()) === 220);
    check("http: main screen is the show switcher, progress, up-next card, Plan Tonight, search/switcher and list", (await page.locator("main > :not([hidden]):not(.empty-state)").count()) === 6);
    check("http: canon vs filler explained in the menu", (await page.textContent(".about")).includes("Filler"));
    check("categories: All / Canon / Filler switcher", (await page.$$eval("#filters [data-show]", (b) => b.map((x) => x.dataset.show).join(","))) === "all,canon,filler");
    check("categories: a 'mixed' episode (7) counts as canon (no Filler tag)", (await page.locator("#ep-7 .badge").count()) === 0);
    check("categories: filler episode (26) is tagged Filler", (await page.textContent("#ep-26 .badge")) === "Filler");
    check("categories: only the 90 filler episodes are tagged", (await page.locator(".episode .badge").count()) === 90);
    await openMenu();
    check("menu: opens with its rows", await isOpen("menu-sheet") && await page.isVisible("#menu-bulk") && await page.isVisible("#menu-guide") && await page.isVisible("#menu-sync"));
    check("menu: Watch Together says 'Not set up'", (await page.textContent("#menu-sync-status")) === "Not set up");
    await page.click("#menu-sync");
    check("sync: sheet replaces the menu", await isOpen("sync-sheet") && !(await isOpen("menu-sheet")));
    check("sync: not configured -> setup note, no buttons", (await page.locator("#sync-unavailable").isVisible()) && !(await page.locator("#sync-create").isVisible()));
    await page.keyboard.press("Escape");
    check("sync: Escape closes", !(await isOpen("sync-sheet")));
    check("sync: no 'Shared' label or invite banner when not sharing", !(await page.isVisible("#sync-chip")) && !(await page.isVisible("#invite-banner")));

    // Filters
    await show("canon");
    let v = await visibleNums();
    check("filter: Canon", v.length === 130 && v.every((n) => E[n - 1].type !== "filler"), v.length);
    check("filter: switcher shows the selection", (await page.getAttribute('#filters [data-show="canon"]', "aria-checked")) === "true");
    await show("filler");
    v = await visibleNums();
    check("filter: filler only", v.length === 90 && v.every((n) => E[n - 1].type === "filler"), v.length);

    // Search combined with filter (filler only)
    await page.fill("#search", "KAKASHI"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    v = await visibleNums();
    const expectKakashiFiller = E.filter((e) => e.type === "filler" && (e.title + " " + e.desc).toLowerCase().includes("kakashi")).map((e) => e.number);
    check("search+filter: 'KAKASHI' within filler (case-insensitive)", JSON.stringify(v) === JSON.stringify(expectKakashiFiller), v.join(","));
    await show("all");
    await page.fill("#search", "kakashi"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    v = await visibleNums();
    const expectKakashi = E.filter((e) => (e.title + " " + e.desc).toLowerCase().includes("kakashi")).map((e) => e.number);
    check("search: 'kakashi' all types", JSON.stringify(v) === JSON.stringify(expectKakashi), v.length);
    await page.fill("#search", "gamabunta"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("search: matches words in the descriptions", JSON.stringify(await visibleNums()) === JSON.stringify(E.filter((e) => e.desc.includes("Gamabunta")).map((e) => e.number)) && (await visibleNums()).length >= 3);
    await page.fill("#search", "135"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("search: number '135'", JSON.stringify(await visibleNums()) === "[135]");
    await page.fill("#search", "#7"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("search: '#7'", JSON.stringify(await visibleNums()) === "[7]");
    await page.fill("#search", ""); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("search cleared: all 220 shown", (await visibleNums()).length === 220);
    await page.fill("#search", "zzzz"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("search: no match shows empty state", (await visibleNums()).length === 0 && (await page.locator("#empty-state").isVisible()));
    await page.fill("#search", ""); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame

    await expandAllArcs(); // so every episode row can be tapped
    // Tapping the episode's title (or number) ticks it too
    await page.click("#ep-50 .ep-title");
    check("row: tapping the title ticks the episode", await page.isChecked("#ep-50 input"));
    await page.click("#ep-50 .ep-number");
    check("row: tapping the number unticks it", !(await page.isChecked("#ep-50 input")));
    await page.click("#ep-26 .badge");
    check("row: tapping the Filler tag ticks it", await page.isChecked("#ep-26 input"));
    await page.click("#ep-26 .ep-title");
    check("row: progress follows row taps", (await page.textContent("#progress-all-text")) === "0 of 220 total");

    // Watch tracker
    for (const n of [1, 2, 3, 26]) await page.check(`#ep-${n} input`);
    check("tracker: headline is canon, 3 of 130", (await page.textContent("#tracker-title")) === "3 of 130 canon watched");
    check("tracker: all episodes 4 of 220 underneath", (await page.textContent("#progress-all-text")) === "4 of 220 total");
    check("version: 0.1 shown at the bottom", (await page.textContent(".app-version")) === "Version 0.1");
    check("tracker: bar tracks canon", (await page.getAttribute("#progress-canon-bar", "aria-valuenow")) === "3" && (await page.getAttribute("#progress-canon-bar", "aria-valuemax")) === "130");
    // Up-next card (skips filler by default)
    check("deck: shows episode 4 next", (await page.textContent("#deck-num")) === "Episode 4");
    check("deck: shows the episode's summary", (await page.textContent("#deck-desc")) === E[3].desc && await page.isVisible("#deck-desc"));
    check("deck: shows its arc and title", (await page.textContent("#deck-arc")) === "Land of Waves" && (await page.textContent("#deck-title")) === E[3].title);
    check("deck: canon card is green", (await page.getAttribute("#deck-card", "data-kind")) === "canon" && (await page.textContent("#deck-kind")) === "Canon");
    for (let n = 4; n <= 25; n++) await page.check(`#ep-${n} input`);
    await page.uncheck("#ep-26 input");
    check("deck: skip filler -> ep 27 (skips 26)", (await page.textContent("#deck-num")) === "Episode 27");
    check("deck: the cards behind are shown", (await page.getAttribute("#deck-layer-1", "data-kind")) === "canon");
    await menuSwitch("skip-filler-next");
    check("deck: no skip -> ep 26", (await page.textContent("#deck-num")) === "Episode 26");
    check("deck: filler card is red", (await page.getAttribute("#deck-card", "data-kind")) === "filler" && (await page.textContent("#deck-kind")) === "Filler");
    // Skip -> 26 is marked skipped (not watched), next card comes up
    await page.click("#deck-skip");
    await waitFor(async () => (await page.textContent("#deck-num")) === "Episode 27", 3000);
    check("deck: Skip moves to the next card", (await page.textContent("#deck-num")) === "Episode 27");
    check("deck: skipped episode is marked in the list, not watched", (await page.locator("#ep-26.is-skipped").count()) === 1 && !(await page.isChecked("#ep-26 input")));
    check("deck: skipped count shown", (await page.textContent("#progress-all-text")).includes("1 skipped"));
    await page.click(".toast-action");
    check("deck: Undo brings the skipped card back", (await page.textContent("#deck-num")) === "Episode 26" && (await page.locator("#ep-26.is-skipped").count()) === 0);
    // Watched -> ticked in the list, progress moves
    await page.click("#deck-watch");
    await waitFor(async () => (await page.textContent("#deck-num")) === "Episode 27", 3000);
    check("deck: Watched ticks the episode", await page.isChecked("#ep-26 input") && (await page.textContent("#progress-all-text")) === "26 of 220 total");
    await page.click(".toast-action");
    check("deck: Undo unticks it", !(await page.isChecked("#ep-26 input")));
    // skip then tap the row: becomes watched, no longer skipped
    await page.click("#deck-skip");
    await waitFor(async () => (await page.locator("#ep-26.is-skipped").count()) === 1, 3000);
    await page.click("#ep-26 .ep-title");
    check("row: tapping a skipped episode marks it watched", await page.isChecked("#ep-26 input") && (await page.locator("#ep-26.is-skipped").count()) === 0);
    await page.uncheck("#ep-26 input");
    await menuSwitch("skip-filler-next");

    // Arcs (back to the automatic open/fold behavior)
    await resetArcChoices();
    check("arcs: 32 sections in story order", (await page.locator(".arc").count()) === 32);
    check("arcs: first is Land of Waves (1–19, canon)", (await page.textContent("#arc-0 .arc-name")) === "Land of Waves" && (await page.textContent("#arc-0 .arc-meta")) === "Episodes 1–19 · Canon");
    check("arcs: an untouched filler arc says Skip (not Done) while skipping filler", (await page.$$eval(".arc", (els) => els.filter((e) => e.querySelector(".arc-name").textContent === "Land of Tea Escort Mission").map((e) => e.querySelector(".arc-progress").textContent + (e.classList.contains("is-done") ? "!" : "")).join(""))) === "Skip");
    check("arcs: Land of Tea is a filler arc", (await page.$$eval(".arc", (els) => els.filter((e) => e.querySelector(".arc-name").textContent === "Land of Tea Escort Mission" && e.dataset.kind === "filler").length)) === 1);
    check("arcs: finished arc shows Done and is folded", (await page.textContent("#arc-0 .arc-progress")) === "Done" && !(await page.isVisible("#ep-1")));
    check("arcs: the current arc is open", await page.isVisible("#ep-27") && (await page.getAttribute("#arc-1 .arc-head", "aria-expanded")) === "true");
    check("arcs: progress per arc", (await page.textContent("#arc-1 .arc-progress")) === "6/48", await page.textContent("#arc-1 .arc-progress"));
    await page.click("#arc-0 .arc-head");
    check("arcs: tapping a header opens it", await page.isVisible("#ep-1"));
    await page.reload();
    check("arcs: your choice is remembered", await page.isVisible("#ep-1"));
    await page.click("#arc-0 .arc-head");
    check("arcs: tapping again folds it", (await waitFor(async () => !(await page.isVisible("#ep-1")), 3000)) === true);
    await page.fill("#search", "special report"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    check("arcs: a search opens matching sections", await page.isVisible("#ep-26") && (await page.locator(".arc:not([hidden])").count()) === 1);
    await page.fill("#search", ""); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    await show("filler");
    check("arcs: Filler hides canon-only arcs", !(await page.isVisible("#arc-0")) && await page.isVisible("#arc-1"));
    await show("all");
    await expandAllArcs();
    // jump while filter hides target
    await show("filler");
    await page.fill("#search", "zzz"); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r()))); // search redraws on the next frame
    await page.click("#deck-find");
    await page.waitForTimeout(700);
    check("deck: tapping the card reveals ep 27 in the list", await page.locator("#ep-27").isVisible());
    check("next: target highlighted", await page.locator("#ep-27.is-highlight").count() === 1);
    check("next: target in viewport", await page.locator("#ep-27").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    // hide watched
    await menuSwitch("hide-watched");
    v = await visibleNums();
    check("hide watched: eps 1–25 hidden", v[0] === 26 && v.length === 195, v.length);
    await menuSwitch("hide-watched");

    // persistence
    await page.reload();
    const checked = await page.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)));
    check("persistence: watched survive reload", JSON.stringify(checked) === JSON.stringify(Array.from({ length: 25 }, (_, i) => i + 1)), checked.length);
    check("persistence: progress after reload", (await page.textContent("#progress-all-text")) === "25 of 220 total");

    // reset confirm
    await openMenu();
    await page.click("#reset-button");
    check("reset: confirm step shown", await page.locator("#reset-confirm").isVisible());
    await page.click("#reset-cancel");
    check("reset: cancel keeps progress", (await page.locator(".episode input:checked").count()) === 25);
    await page.click("#reset-button");
    await page.click("#reset-yes");
    check("reset: menu closes afterwards", !(await isOpen("menu-sheet")));
    check("reset: confirm clears all", (await page.locator(".episode input:checked").count()) === 0);
    await page.reload();
    check("reset: cleared state persists", (await page.locator(".episode input:checked").count()) === 0);

    // Skip-filler guide
    await openGuide();
    check("guide: opens from the menu", await isOpen("guide-sheet"));
    // Canon on the site = AFL's "Manga Canon" + "Mixed Canon/Filler"
    const watchAll = collapse([...expand(AFL.canon), ...expand(AFL.mixed)]);
    check("guide: watch ranges match data", (await page.textContent("#guide-watch-text")) === watchAll, await page.textContent("#guide-watch-text"));
    check("guide: skip ranges match data", (await page.textContent("#guide-skip-text")) === collapse(expand(AFL.filler)));
    check("guide: count 130", (await page.textContent("#guide-watch-count")) === "130");
    check("guide map: 220 squares, 130 lit", (await page.locator("#guide-map .cell").count()) === 220 && (await page.locator("#guide-map .cell.is-on").count()) === 130);
    check("guide: time saved 90×23 = 34h 30m", (await page.textContent("#guide-time-saved")) === "~34h 30m");
    await page.screenshot({ path: path.join(tmp, "guide-mobile.png"), fullPage: true });
    await page.click('#guide-map .cell[data-n="150"]');
    await page.waitForTimeout(700);
    check("guide map: tapping a square closes the guide", !(await isOpen("guide-sheet")));
    check("guide map: tapping a square jumps to that episode", await page.locator("#ep-150").isVisible() && (await page.locator("#ep-150.is-highlight").count()) === 1);
    await page.screenshot({ path: path.join(tmp, "episodes-mobile.png") });

    // Mark several episodes at once
    const bulkOpen = async () => { await openMenu(); await page.click("#menu-bulk"); return isOpen("bulk-sheet"); };
    check("bulk: opens", await bulkOpen());
    check("bulk: starts at episode 1, filler included", (await page.inputValue("#bulk-from")) === "1" && !(await page.isChecked("#bulk-skip-filler")));
    check("bulk: needs a 'to' episode first", await page.isDisabled("#bulk-watch"));
    await page.fill("#bulk-to", "30");
    check("bulk: summary counts the range", (await page.textContent("#bulk-summary")).includes("30 episodes"), await page.textContent("#bulk-summary"));
    await page.check("#bulk-skip-filler");
    check("bulk: skipping filler leaves 29 (ep 26 is filler)", (await page.textContent("#bulk-summary")).includes("29 episodes") && (await page.textContent("#bulk-summary")).includes("1 filler skipped"), await page.textContent("#bulk-summary"));
    await page.click("#bulk-watch");
    let w = await page.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)));
    check("bulk: marked 1–30 except filler 26", w.length === 29 && !w.includes(26) && w.includes(30), w.join(","));
    check("bulk: sheet closed", !(await page.evaluate(() => document.getElementById("bulk-sheet").open)));
    check("bulk: progress updated", (await page.textContent("#progress-all-text")) === "29 of 220 total");
    check("bulk: offers Undo", (await page.textContent("#toast")).includes("Marked 29 episodes") && await page.isVisible(".toast-action"));
    check("animations: Mark Several sends shadow clones along the progress bar", await waitFor(async () => (await page.locator("#fx-layer .puff").count()) > 0, 1500));
    await page.click(".toast-action");
    check("bulk: Undo restores", (await page.locator(".episode input:checked").count()) === 0);
    await bulkOpen();
    await page.fill("#bulk-from", "40");
    await page.fill("#bulk-to", "35"); // reversed range is fine
    await page.click("#bulk-watch");
    w = await page.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)));
    check("bulk: reversed range 40→35 marks 35–40", JSON.stringify(w) === "[35,36,37,38,39,40]", w.join(","));
    await bulkOpen();
    await page.fill("#bulk-from", "38");
    await page.fill("#bulk-to", "40");
    await page.click("#bulk-unwatch");
    w = await page.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)));
    check("bulk: Mark as Unwatched clears 38–40", JSON.stringify(w) === "[35,36,37]", w.join(","));
    await page.reload();
    check("bulk: changes are saved", (await page.locator(".episode input:checked").count()) === 3);
    await bulkOpen();
    await page.fill("#bulk-to", "999");
    check("bulk: out-of-range number is rejected", await page.isDisabled("#bulk-watch") && (await page.textContent("#bulk-summary")).includes("from 1 to 220"));
    await page.keyboard.press("Escape");
    check("bulk: Escape closes", !(await page.evaluate(() => document.getElementById("bulk-sheet").open)));
    await bulkOpen();
    await page.fill("#bulk-from", "35");
    await page.fill("#bulk-to", "37");
    await page.click("#bulk-unwatch");

    // Light and dark mode follow the device
    const bgOf = async (scheme) => { await page.emulateMedia({ colorScheme: scheme }); return page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor); };
    check("theme: light mode", (await bgOf("light")) === "rgb(242, 242, 247)", await bgOf("light"));
    check("theme: dark mode", (await bgOf("dark")) === "rgb(0, 0, 0)", await bgOf("dark"));
    await page.emulateMedia({ colorScheme: "light" });
    // Episode details, ratings, favorites
    await expandAllArcs();
    await page.click("#ep-1 .ep-info");
    check("details: ⓘ opens episode 1", await isOpen("ep-sheet") && (await page.textContent("#ep-sheet-title")) === "Episode 1");
    check("details: shows the episode's summary", (await page.textContent("#ep-sheet-desc")) === E[0].desc && await page.isVisible("#ep-sheet-desc"));
    check("details: arc and manga chapter", (await page.textContent("#ep-sheet-arc")) === "Land of Waves" && (await page.textContent("#ep-sheet-chapters")) === "Chapter 1");
    check("details: tapping ⓘ doesn't tick the row", !(await page.isChecked("#ep-1 input")));
    await page.click('#ep-sheet-stars .star[data-v="4"]');
    check("rating: row shows 4 stars", (await page.textContent("#ep-1 .ep-meta")).includes("4"));
    check("rating: arc shows your average", (await page.textContent("#arc-0 .arc-meta")).includes("★ 4.0"), await page.textContent("#arc-0 .arc-meta"));
    await page.click('#ep-sheet-stars .star[data-v="4"]');
    check("rating: tapping the same star clears it", (await page.textContent("#ep-1 .ep-meta")) === "");
    await page.click('#ep-sheet-stars .star[data-v="3"]');
    await page.click("#ep-sheet-fav");
    check("favorite: heart on the row", (await page.locator("#ep-1 .meta-fav").count()) === 1 && (await page.getAttribute("#ep-sheet-fav", "aria-pressed")) === "true");
    await page.click('#ep-sheet-state [data-state="skipped"]');
    check("details: status → Skipped", (await page.locator("#ep-1.is-skipped").count()) === 1);
    await page.click('#ep-sheet-state [data-state="watched"]');
    check("details: status → Watched, with the date", await page.isChecked("#ep-1 input") && await page.isVisible("#ep-sheet-date-row"));
    await page.click('#ep-sheet-state [data-state="none"]');
    await page.keyboard.press("Escape");
    await page.click("#ep-26 .ep-info");
    check("details: filler episode says anime-only", (await page.textContent("#ep-sheet-chapters")) === "None (anime-only)" && (await page.textContent("#ep-sheet-kind")) === "Filler");
    await page.click('#ep-sheet-stars .star[data-v="5"]');
    check("animations: five stars flare a Susanoo around them", (await page.locator("#ep-sheet .susanoo").count()) === 1);
    await page.keyboard.press("Escape");
    await openMenu();
    await page.click("#menu-top");
    const top = await page.$$eval("#top-rated .top-item .ep-number", (els) => els.map((e) => e.textContent));
    check("top rated: highest first", JSON.stringify(top) === '["26","1"]', top.join(","));
    check("favorites: listed", (await page.$$eval("#fav-list .top-item .ep-number", (els) => els.map((e) => e.textContent))).join(",") === "1");
    await page.click("#top-rated .top-item");
    check("top rated: tapping opens details", await isOpen("ep-sheet") && (await page.textContent("#ep-sheet-title")) === "Episode 26");
    await page.keyboard.press("Escape");
    await page.reload();
    check("rating + favorite: saved", (await page.textContent("#ep-26 .ep-meta")).includes("5") && (await page.locator("#ep-1 .meta-fav").count()) === 1);

    // "Rate Ep N" after Watched on the card
    const deckN = Number((await page.textContent("#deck-num")).replace(/\D/g, ""));
    await page.click("#deck-watch");
    await waitFor(() => page.isVisible("#rate-prompt"), 3000);
    check("rate prompt: appears after Watched", (await page.textContent("#rate-text")) === "Rate Ep " + deckN);
    await page.click('#rate-stars .star[data-v="5"]');
    check("rate prompt: rating saved", (await page.textContent(`#ep-${deckN} .ep-meta`)).includes("5"));
    await page.waitForTimeout(1800);
    check("rate prompt: goes away after rating", !(await page.isVisible("#rate-prompt")));
    // Pace: several episodes marked one at a time → finish estimate
    check("time left: shown under the progress", (await page.textContent("#pace-text")).includes("of canon left"), await page.textContent("#pace-text"));
    check("pace: no estimate from a single episode", !(await page.textContent("#pace-text")).includes("a day"));
    for (let i = 0; i < 2; i++) { // wait for each card to fly off and the next to come up
      const was = await page.textContent("#deck-num");
      await page.click("#deck-watch");
      await waitFor(async () => (await page.textContent("#deck-num")) !== was, 3000);
    }
    check("pace: finish estimate shown", (await page.isVisible("#pace-text")) && (await page.textContent("#pace-text")).includes("a day"), await page.textContent("#pace-text"));

    // Share this app: copies the app's address (no share sheet in desktop Chromium)
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(BASE).origin });
    await openMenu();
    check("share app: in the menu", await page.isVisible("#menu-share-app"));
    await page.click("#menu-share-app");
    await waitFor(async () => (await page.textContent("#toast")).includes("Link copied"), 3000);
    check("share app: copies the app's link", (await page.evaluate(() => navigator.clipboard.readText())) === BASE && (await page.textContent("#toast")).includes(BASE), await page.textContent("#toast"));
    await closeSheets();

    // Animations
    check("animations: page marked ready for entrance animations", await page.evaluate(() => document.documentElement.classList.contains("ready")));
    await show("filler");
    check("animations: the selector's thumb slides to the choice", (await page.evaluate(() => getComputedStyle(document.getElementById("filters")).getPropertyValue("--i").trim())) === "2");
    await show("all");
    await page.evaluate(() => window.scrollTo(0, 0));
    const beforeFly = await page.textContent("#deck-num");
    await page.click("#deck-watch");
    check("animations: Watched stamps the card before it flies", (await page.locator("#deck-card.fly-right .stamp-watched").count()) === 1 && (await page.textContent("#deck-num")) === beforeFly);
    await waitFor(async () => (await page.textContent("#deck-num")) !== beforeFly, 3000);
    check("animations: the next card comes up", (await page.textContent("#deck-num")) !== beforeFly && (await page.locator("#deck-card.fly-right").count()) === 0);
    const nextNum = Number((await page.textContent("#deck-num")).replace(/\D/g, ""));
    check("animations: the new description fades in word by word, with the same text", (await page.locator("#deck-desc .word").count()) > 5 && (await page.textContent("#deck-desc")) === E[nextNum - 1].desc);
    await page.click(".toast-action"); // undo
    check("animations: Undo is Izanagi (the Sharingan opens over the screen)", (await page.locator("#fx-layer .izanagi").count()) === 1);
    await page.click('#rate-close').catch(() => {});
    // Skip = the Substitution Jutsu
    const beforeSkip = await page.textContent("#deck-num");
    await page.click("#deck-skip");
    check("animations: Skip turns the card into a log in a puff of smoke", await waitFor(async () => (await page.locator("#fx-layer .sub-log").count()) === 1 && (await page.locator("#fx-layer .puff").count()) > 5, 800));
    check("animations: the skipped card vanishes in smoke (blurred out)", (await page.$eval("#deck-card", (el) => el.classList.contains("fly-left") && getComputedStyle(el).filter.includes("blur"))));
    await waitFor(async () => (await page.textContent("#deck-num")) !== beforeSkip, 3000);
    check("animations: the log and smoke clean themselves up", await waitFor(async () => (await page.locator("#fx-layer > *").count()) === 0, 3000));
    await page.click(".toast-action"); // undo the skip
    // Tapping the card throws a kunai at the episode in the list
    const kunaiTarget = Number((await page.textContent("#deck-num")).replace(/\D/g, ""));
    await page.click("#deck-find");
    check("animations: a kunai flies to the episode in the list", await waitFor(async () => (await page.locator("#fx-layer .kunai").count()) === 1, 2500));
    const kunaiHit = await page.evaluate((n) => {
      const k = document.querySelector("#fx-layer .kunai").getBoundingClientRect(), r = document.getElementById("ep-" + n).getBoundingClientRect();
      return { k: k.top + k.height / 2, top: r.top, bottom: r.bottom };
    }, kunaiTarget);
    check("animations: it lands on that episode's row", kunaiHit.k > kunaiHit.top && kunaiHit.k < kunaiHit.bottom, JSON.stringify(kunaiHit));
    check("animations: the kunai is gone afterwards", await waitFor(async () => (await page.locator("#fx-layer > *").count()) === 0, 3000));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.emulateMedia({ reducedMotion: "reduce" });
    const beforeReduced = await page.textContent("#deck-num");
    await page.click("#deck-watch");
    check("animations: with Reduce Motion the card changes at once", (await waitFor(async () => (await page.textContent("#deck-num")) !== beforeReduced, 350)) === true); // well under the 460 ms animation
    check("animations: with Reduce Motion nothing animates", (await page.$eval("#deck-card", (el) => getComputedStyle(el).transitionDuration)) === "0s" || (await page.$eval("#deck-card", (el) => getComputedStyle(el).transitionProperty)) === "none");
    check("animations: with Reduce Motion the description appears whole", (await page.locator("#deck-desc .word").count()) === 0);
    await page.click(".toast-action");
    await page.click("#deck-skip");
    await page.waitForTimeout(300);
    check("animations: with Reduce Motion Skip makes no smoke or log", (await page.locator(".puff, .sub-log").count()) === 0);
    await page.click(".toast-action");
    await openMenu();
    await page.click("#menu-wrapped");
    check("animations: with Reduce Motion numbers don't count up", !(await page.evaluate(() => !!document.querySelector("#wrapped-sheet .counting"))));
    await closeSheets();
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // Spoiler shield
    await openMenu();
    await page.click("#spoiler-shield");
    check("animations: turning the shield on spins a Sharingan in beside the switch", await page.evaluate(() => document.getElementById("shield-eye").classList.contains("spin-in")));
    await closeSheets();
    check("animations: closing the menu washes the blur down the list", await waitFor(() => page.evaluate(() => document.body.classList.contains("shield-wave") && document.body.classList.contains("shield")), 2500)); // the close event comes a moment later
    await waitFor(() => page.evaluate(() => !document.body.classList.contains("shield-wave")), 3000);
    const blurOf = (sel) => page.$eval(sel, (el) => getComputedStyle(el).filter);
    const firstUnwatched = await page.evaluate(() => Number(document.querySelector(".episode:not(.is-watched)").id.slice(3)));
    check("shield: unwatched titles are blurred", (await blurOf(`#ep-${firstUnwatched} .ep-title`)).includes("blur"));
    const someWatched = await page.evaluate(() => Number(document.querySelector(".episode.is-watched").id.slice(3)));
    check("shield: watched titles stay readable", (await blurOf(`#ep-${someWatched} .ep-title`)) === "none");
    check("shield: the up-next summary is hidden", (await blurOf("#deck-desc")).includes("blur"));
    check("shield: the up-next title is hidden", (await page.locator("#deck-card.is-hidden-title").count()) === 1 && (await page.textContent("#deck-label")).includes("tap to reveal"));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click("#deck-find");
    check("animations: revealing a hidden title does the Release seal (解) in smoke", (await page.locator("#fx-layer .kai-seal").count()) === 1 && (await page.locator("#deck-card.releasing").count()) === 1);
    check("shield: first tap on the card reveals its title", (await page.locator("#deck-card.is-hidden-title").count()) === 0);
    check("shield: and its summary (the blur melts away)", await waitFor(async () => (await blurOf("#deck-desc")) === "none", 1500));
    await page.click(`#ep-${firstUnwatched} .ep-info`);
    check("shield: details hide the summary too", (await blurOf("#ep-sheet-desc")).includes("blur") && (await page.getAttribute("#ep-sheet-desc", "aria-hidden")) === "true");
    check("shield: details hide the title with a Show title button", (await page.locator("#ep-sheet-name.is-hidden-title").count()) === 1 && await page.isVisible("#ep-sheet-reveal"));
    await page.click("#ep-sheet-reveal");
    check("animations: Show title and summary does the Release seal inside the sheet", (await page.locator("#ep-sheet .kai-seal").count()) === 1);
    check("shield: focus stays in the sheet after the button goes away", await page.evaluate(() => document.activeElement && document.activeElement.id === "ep-sheet-title"));
    check("shield: Show title reveals it", (await page.locator("#ep-sheet-name.is-hidden-title").count()) === 0);
    check("shield: Show title reveals the summary", await waitFor(async () => (await blurOf("#ep-sheet-desc")) === "none", 1500) && (await page.getAttribute("#ep-sheet-desc", "aria-hidden")) === "false");
    await page.keyboard.press("Escape");
    await menuSwitch("spoiler-shield");
    check("shield: off again shows everything", (await blurOf(`#ep-${firstUnwatched} .ep-title`)) === "none");
    // Arc names: blurred until you've watched or skipped something in the arc
    await menuSwitch("spoiler-shield");
    const arcBlur = (sel) => page.$eval(sel, (el) => getComputedStyle(el).filter);
    const startedArc = await page.evaluate(() => [...document.querySelectorAll(".arc:not(.unstarted)")][0].id);
    const unstartedArc = await page.evaluate(() => [...document.querySelectorAll(".arc.unstarted")].pop().id);
    check("shield: names of arcs you haven't started are blurred", (await arcBlur(`#${unstartedArc} .arc-name`)).includes("blur"));
    check("shield: names of arcs you've started stay readable", (await arcBlur(`#${startedArc} .arc-name`)) === "none");
    const lastEp = await page.evaluate((id) => Number([...document.querySelectorAll(`#${id} .episode`)].pop().id.slice(3)), unstartedArc);
    await page.click(`#${unstartedArc} .arc-head`);
    await page.click(`#ep-${lastEp} .ep-info`);
    check("shield: details blur the arc of an unstarted arc", (await arcBlur("#ep-sheet-arc")).includes("blur"));
    await page.click("#ep-sheet-reveal");
    check("shield: Show title reveals the arc too", await waitFor(async () => (await arcBlur("#ep-sheet-arc")) === "none", 1500));
    await page.click('#ep-sheet-state [data-state="watched"]');
    await closeSheets();
    check("shield: watching an episode reveals that arc's name", (await arcBlur(`#${unstartedArc} .arc-name`)) === "none");
    // put it back (a finished arc folds away, so untick it directly)
    await page.evaluate((n) => { const i = document.querySelector(`#ep-${n} input`); i.click(); }, lastEp);
    check("shield: unwatching it blurs that arc's name again", (await arcBlur(`#${unstartedArc} .arc-name`)).includes("blur"));
    await resetArcChoices();
    await menuSwitch("spoiler-shield");

    // Naruto Wrapped
    await openMenu();
    await page.click("#menu-wrapped");
    check("animations: opening Wrapped is a split second of Tsukuyomi", await page.evaluate(() => { const t = document.getElementById("tsukuyomi"); return t.matches(":popover-open") && t.classList.contains("play"); }));
    check("animations: Tsukuyomi ends by itself", await waitFor(() => page.evaluate(() => document.getElementById("tsukuyomi").hidden), 2000));
    const watchedCount = await page.locator(".episode input:checked").count();
    check("wrapped: opens with your stats", await isOpen("wrapped-sheet") && (await page.textContent("#wrapped-count")) === String(watchedCount) && (await page.textContent("#wrapped-who")) === "Tester's Naruto");
    check("wrapped: lists your top episode and favorite arc", (await page.textContent("#wrapped-details")).includes("Ep 26") && (await page.textContent("#wrapped-details")).includes("Favorite arc"));
    await page.keyboard.press("Escape");

    // Notes & reactions
    await page.evaluate(() => document.querySelector("#ep-26 .ep-info").click());
    await waitFor(() => isOpen("ep-sheet"), 2000);
    check("notes: details show six reactions and a note field", (await page.locator("#ep-sheet-reactions .reaction").count()) === 6 && await page.isVisible("#ep-sheet-note"));
    await page.click('#ep-sheet-reactions [data-e="😭"]');
    check("notes: tapping a reaction selects it", (await page.getAttribute('#ep-sheet-reactions [data-e="😭"]', "aria-pressed")) === "true");
    check("animations: the reaction floats up from the button", (await page.locator("#ep-sheet .float-emoji").count()) === 7);
    check("animations: the floating emoji clean up after themselves", (await waitFor(async () => (await page.locator("#ep-sheet .float-emoji").count()) === 0, 4000)) === true);
    await page.click('#ep-sheet-reactions [data-e="🔥"]');
    check("notes: only one reaction at a time", (await page.locator('#ep-sheet-reactions [aria-pressed="true"]').count()) === 1 && (await page.getAttribute('#ep-sheet-reactions [data-e="🔥"]', "aria-pressed")) === "true");
    await page.click('#ep-sheet-reactions [data-e="🔥"]');
    check("notes: tapping it again clears it", (await page.locator('#ep-sheet-reactions [aria-pressed="true"]').count()) === 0);
    await page.click('#ep-sheet-reactions [data-e="😭"]');
    await page.fill("#ep-sheet-note", "Haku's story got me");
    await closeSheets();
    check("notes: the row shows the reaction and a note icon", (await page.textContent("#ep-26 .ep-meta")).includes("😭") && (await page.locator("#ep-26 .meta-note").count()) === 1);
    check("notes: saved on the device", await page.evaluate(() => JSON.parse(localStorage.getItem("naruto-filler:notes:v1"))["26"].x === "Haku's story got me"));
    await page.reload();
    await page.evaluate(() => document.querySelector("#ep-26 .ep-info").click());
    await waitFor(() => isOpen("ep-sheet"), 2000);
    check("notes: still there after a reload", (await page.inputValue("#ep-sheet-note")) === "Haku's story got me" && (await page.getAttribute('#ep-sheet-reactions [data-e="😭"]', "aria-pressed")) === "true");
    await closeSheets();
    await openMenu();
    await page.click("#menu-top");
    check("notes: listed under Notes & Reactions", (await page.locator("#note-list .top-item").count()) === 1 && (await page.textContent("#note-list")).includes("😭"));
    await closeSheets();
    await openMenu();
    await page.click("#menu-wrapped");
    check("animations: Wrapped's numbers count up (the real text is final at once)", await page.evaluate(() => {
      const el = document.getElementById("wrapped-count");
      return el.classList.contains("counting") && el.hasAttribute("data-shown") && Number(el.textContent) > 0;
    }));
    check("animations: the count-up ends on the real number", (await waitFor(() => page.evaluate(() => !document.querySelector("#wrapped-sheet .counting")), 4000)) === true);
    check("notes: one reaction isn't a go-to reaction yet", !(await page.textContent("#wrapped-details")).includes("Go-to reaction"));
    await closeSheets();
    await page.evaluate(() => document.querySelector("#ep-1 .ep-info").click());
    await page.click('#ep-sheet-reactions [data-e="😭"]');
    await closeSheets();
    await openMenu();
    await page.click("#menu-wrapped");
    check("notes: Wrapped shows your go-to reaction", (await page.textContent("#wrapped-details")).includes("Go-to reaction") && (await page.textContent("#wrapped-details")).includes("😭 × 2"));
    await closeSheets();

    // Themes
    await openMenu();
    check("theme: the menu shows Naruto by default", (await page.textContent("#menu-theme-value")) === "Naruto" && !(await page.evaluate(() => document.documentElement.hasAttribute("data-theme"))));
    await page.click("#menu-theme");
    check("theme: five themes, Naruto selected", (await page.locator("#theme-list .theme-option").count()) === 5 && (await page.getAttribute('#theme-list [data-theme-preview="naruto"]', "aria-checked")) === "true");
    await page.click('#theme-list [data-theme-preview="akatsuki"]');
    const accentNow = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    check("theme: the new colors spread from the swatch (where the browser supports it)", await page.evaluate(() => !document.startViewTransition || document.documentElement.classList.contains("theme-reveal")));
    await waitFor(async () => (await page.getAttribute("html", "data-theme")) === "akatsuki", 3000); // the switch lands a frame later
    check("theme: Akatsuki recolors the app", (await page.getAttribute("html", "data-theme")) === "akatsuki" && (await accentNow()) === "#d42a35" &&
      (await page.evaluate(() => getComputedStyle(document.body, "::before").backgroundImage)).startsWith('url("data:image/svg+xml'));
    check("theme: the pattern drifts", (await page.evaluate(() => getComputedStyle(document.body, "::before").animationName)) === "drift-x");
    check("theme: the browser bar color follows", (await page.getAttribute('meta[name="theme-color"][media*="light"]', "content")) === "#f4f1f1");
    check("theme: the picker and menu show it", (await page.getAttribute('#theme-list [data-theme-preview="akatsuki"]', "aria-checked")) === "true" && (await page.textContent("#menu-theme-value")) === "Akatsuki");
    await page.reload();
    check("theme: kept after a reload (set before the first paint)", (await page.getAttribute("html", "data-theme")) === "akatsuki" && (await accentNow()) === "#d42a35");

    // Share images (with the Akatsuki theme on)
    const imageInfo = () => page.evaluate(async () => {
      const img = document.getElementById("share-img");
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const [r, g, b] = ctx.getImageData(1000, 40, 1, 1).data;
      return { w: img.naturalWidth, h: img.naturalHeight, r, g, b };
    });
    await openMenu();
    await page.click("#menu-wrapped");
    await page.click("#wrapped-image");
    await waitFor(() => isOpen("share-sheet"), 3000);
    let info = await imageInfo();
    check("share: Wrapped makes a 1080×1920 image", info.w === 1080 && info.h === 1920 && (await page.textContent("#share-title")) === "Share Your Wrapped", JSON.stringify(info));
    check("share: the image uses the theme's colors", info.r > 150 && info.g < 90, JSON.stringify(info));
    const canFileShare = await page.evaluate(() => !!(navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.png", { type: "image/png" })] })));
    check("share: Share shows only where the device can share images", (await page.isVisible("#share-send")) === canFileShare);
    const [img] = await Promise.all([page.waitForEvent("download"), page.click("#share-save")]);
    const imgPath = path.join(tmp, "share.png");
    await img.saveAs(imgPath);
    check("share: Save Image downloads a PNG", img.suggestedFilename() === "naruto-wrapped.png" && fs.readFileSync(imgPath).subarray(1, 4).toString() === "PNG");
    await closeSheets();
    await page.click("#rank-chip");
    await page.click("#rank-share");
    await waitFor(() => isOpen("share-sheet"), 3000);
    info = await imageInfo();
    check("share: the rank card", (await page.textContent("#share-title")) === "Share Your Rank" && info.w === 1080);
    await closeSheets();
    await page.click("#rank-chip");
    const earnedBadge = page.locator("#award-grid button.award.earned").first();
    check("share: earned badges are buttons, the rest aren't", (await page.locator("#award-grid button.award").count()) === (await page.locator("#award-grid .award.earned").count()) && (await page.locator("#award-grid .award.earned").count()) > 0);
    await earnedBadge.click();
    await waitFor(() => isOpen("share-sheet"), 3000);
    check("share: tapping an earned badge makes its card", (await page.textContent("#share-title")) === "Share Badge" && (await imageInfo()).h === 1920);
    await closeSheets();
    await openMenu();
    await page.click("#menu-theme");
    await page.click('#theme-list [data-theme-preview="naruto"]');
    await waitFor(() => page.evaluate(() => !document.documentElement.hasAttribute("data-theme")), 3000);
    await waitFor(() => page.evaluate(() => !document.documentElement.classList.contains("theme-reveal")), 3000);
    check("theme: back to Naruto", !(await page.evaluate(() => document.documentElement.hasAttribute("data-theme"))) && (await accentNow()) === "#f68b22" && (await page.getAttribute('meta[name="theme-color"][media*="light"]', "content")) === "#f2f2f7");
    await closeSheets();

    // Backup: save, clear, restore
    await openMenu();
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#menu-export")]);
    const backupPath = path.join(tmp, "backup.json");
    await download.saveAs(backupPath);
    const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
    check("backup: file has watched episodes, ratings and favorites", backup.app === "naruto-filler-guide" && backup.watched.length === watchedCount && backup.ratings["26"] === 5 && backup.favorites.includes(1), download.suggestedFilename());
    check("backup: file has your notes", backup.notes && backup.notes["26"] && backup.notes["26"].e === "😭");
    check("backup: file has your badges", backup.badges && typeof backup.badges.first === "number");
    await openMenu();
    await page.click("#reset-button");
    await page.click("#reset-yes");
    check("backup: (progress cleared for the test)", (await page.locator(".episode input:checked").count()) === 0);
    check("animations: Reset Progress is Amaterasu (black flames burn the list)", (await page.locator("#fx-layer .black-flame").count()) > 8 && await page.evaluate(() => document.getElementById("episode-list").classList.contains("burned")));
    await openMenu();
    await page.setInputFiles("#restore-file", backupPath);
    await waitFor(() => isOpen("restore-sheet"), 3000);
    check("backup: restore asks first, with a summary", (await page.textContent("#restore-text")).includes(`${watchedCount} watched`), await page.textContent("#restore-text"));
    await page.click("#restore-yes");
    check("backup: restored", (await page.locator(".episode input:checked").count()) === watchedCount && (await page.textContent("#ep-26 .ep-meta")).includes("5"));
    check("backup: notes restored", (await page.textContent("#ep-26 .ep-meta")).includes("😭"));
    fs.writeFileSync(path.join(tmp, "not-a-backup.json"), "{\"hello\": 1}");
    await openMenu();
    await page.setInputFiles("#restore-file", path.join(tmp, "not-a-backup.json"));
    await page.waitForTimeout(300);
    check("backup: other files are refused", !(await isOpen("restore-sheet")) && (await page.textContent("#toast")).includes("isn't a Naruto Filler Guide backup"));
    await closeSheets();

    check("mobile: no horizontal scroll", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // Finishing an arc celebrates (fresh browser, celebrations on)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await ctx.addInitScript(noSplash);
      await ctx.addInitScript(() => localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "partypartypa", name: "P", asked: true })));
      const p = await ctx.newPage();
      await p.goto(BASE);
      await p.click("#menu-open");
      await p.click("#menu-bulk");
      await p.fill("#bulk-to", "18");
      await p.click("#bulk-watch");
      check("celebrate: Mark Several doesn't celebrate", !(await p.evaluate(() => document.getElementById("celebrate-sheet").open)));
      await p.check("#ep-19 input");
      check("celebrate: finishing Land of Waves celebrates", await p.evaluate(() => document.getElementById("celebrate-sheet").open) && (await p.textContent("#celebrate-title")) === "Land of Waves complete!");
      check("animations: the 完 seal stamps onto the finished arc", await p.evaluate(() => document.getElementById("arc-0").classList.contains("seal-in") && getComputedStyle(document.querySelector("#arc-0 .arc-seal")).display !== "none" && getComputedStyle(document.querySelector("#arc-1 .arc-seal")).display === "none"));
      check("celebrate: says what's next", (await p.textContent("#celebrate-text")).includes("Next up: Chūnin Exams"), await p.textContent("#celebrate-text"));
      await p.click("#celebrate-ok");
      check("celebrate: Nice! closes it", !(await p.evaluate(() => document.getElementById("celebrate-sheet").open)));
      await ctx.close();
    }

    // Milestones: the streak flame levels up, a Rasengan at a quarter of canon, the finale at all of it
    {
      const canonN = E.filter((e) => e.type !== "filler").map((e) => e.number), canonS = S.filter((e) => e.type !== "filler").map((e) => e.number);
      const fresh = async (setup, arg, opts = {}) => {
        const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", ...opts });
        await c.addInitScript(noSplash);
        await c.addInitScript(([fn, a]) => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "milestonesxx", name: "M", asked: true })); new Function("a", fn)(a); }, [setup, arg]);
        const pg = await c.newPage();
        await pg.goto(BASE);
        return { c, pg };
      };
      // 29 days in a row up to yesterday: a blue flame; today makes 30, Amaterasu's black flame
      let { c, pg } = await fresh(`const x = new Date(), w = [], t = {}; for (let d = 1; d <= 29; d++) { w.push(d); t[d] = new Date(x.getFullYear(), x.getMonth(), x.getDate() - d, 12).getTime(); }
        localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(w)); localStorage.setItem("naruto-filler:changed:v1", JSON.stringify(t)); window.NF_NO_CELEBRATION = true;`);
      check("animations: a 29-day streak has the blue flame", (await pg.getAttribute("#streak-chip", "data-level")) === "1" && (await pg.textContent("#streak-count")) === "29");
      await pg.click("#deck-watch");
      check("animations: day 30 levels up to Amaterasu's black flame", await waitFor(async () => (await pg.getAttribute("#streak-chip", "data-level")) === "2" && pg.evaluate(() => document.getElementById("streak-chip").classList.contains("level-up")), 2000) && (await pg.getAttribute("#streak-chip", "aria-label")).includes("black flame"));
      await c.close();
      // 32 of 130 canon, then one more: a quarter
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(a.slice(0, 32))); window.NF_NO_CELEBRATION = true;`, canonN));
      await pg.click("#deck-watch");
      check("animations: a quarter of canon awakens the Sharingan's first tomoe", await waitFor(async () => (await pg.getAttribute("#eye-chip", "data-stage")) === "1", 2000) &&
        await pg.evaluate(() => document.getElementById("eye-chip").classList.contains("awaken")) && (await pg.getAttribute("#eye-chip", "aria-label")).includes("one tomoe"));
      check("animations: reaching a quarter of canon charges a Rasengan on the bar", await waitFor(async () => (await pg.locator("#fx-layer .rasengan").count()) === 1, 2000) && (await pg.textContent("#fx-layer .milestone-label")) === "25% of canon!");
      check("animations: the Rasengan cleans itself up", await waitFor(async () => (await pg.locator("#fx-layer .rasengan, #fx-layer .milestone-label").count()) === 0, 4000));
      await c.close();
      // every canon episode but one: the finale (Naruto's hat, Shippūden's chakra cloak)
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(a.slice(0, -1)));`, canonN));
      await pg.click("#deck-watch");
      check("animations: the last canon episode of Naruto drops the Hokage's hat", await waitFor(() => pg.evaluate(() => { const f = document.getElementById("finale"); return f.matches(":popover-open") && !!f.querySelector(".finale-hat"); }), 2000) && (await pg.textContent("#finale")).includes("Hokage"));
      check("animations: the finale is on top of the celebration", await pg.evaluate(() => document.getElementById("celebrate-sheet").open));
      check("animations: every canon episode awakens the Mangekyō Sharingan", (await pg.getAttribute("#eye-chip", "data-stage")) === "4" && (await pg.getAttribute("#eye-chip", "aria-label")).includes("Mangekyō"));
      check("animations: the finale goes away by itself", await waitFor(() => pg.evaluate(() => document.getElementById("finale").hidden), 5000));
      await c.close();
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:show:v1", "shippuden"); localStorage.setItem("naruto-filler:shippuden:watched:v1", JSON.stringify(a.slice(0, -1)));`, canonS));
      await pg.click("#deck-watch");
      check("animations: the last canon episode of Shippūden blazes a chakra cloak", await waitFor(() => pg.evaluate(() => { const f = document.getElementById("finale"); return f.matches(":popover-open") && !!f.querySelector(".finale-cloak"); }), 2000));
      await c.close();
      // Sasuke's Sharingan follows the story: the startup eye's stage, and the awakening when you reach it
      const stageWith = async (setup) => { const f = await fresh(setup); const v = await f.pg.getAttribute("html", "data-sasuke"); await f.c.close(); return v; };
      const upTo = (k) => JSON.stringify(Array.from({ length: k }, (_, i) => i + 1));
      check("startup: Sasuke's eye is dormant before episode 16, then gets one, two and three tomoe at 16, 30 and 133",
        (await stageWith(``)) === "0" && (await stageWith(`localStorage.setItem("naruto-filler:watched:v1", '${upTo(16)}');`)) === "1" &&
        (await stageWith(`localStorage.setItem("naruto-filler:skipped:v1", '[30]');`)) === "2" && (await stageWith(`localStorage.setItem("naruto-filler:watched:v1", '[133]');`)) === "3");
      check("startup: Shippūden starts at three tomoe, and episode 141 brings Sasuke's Mangekyō",
        (await stageWith(`localStorage.setItem("naruto-filler:shippuden:watched:v1", '[1]');`)) === "3" && (await stageWith(`localStorage.setItem("naruto-filler:shippuden:watched:v1", '[141]');`)) === "4");
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", '${upTo(15)}');`));
      await pg.click("#deck-watch");
      check("startup: marking episode 16 plays Sasuke's Sharingan awakening", await waitFor(() => pg.evaluate(() => { const a = document.getElementById("awaken"); return a.matches(":popover-open") && a.textContent.includes("Sasuke's Sharingan awakens!"); }), 2000) &&
        (await pg.getAttribute("html", "data-sasuke")) === "1");
      check("startup: the new tomoe spins in", await waitFor(() => pg.evaluate(() => { const e = document.querySelector("#awaken .awaken-eye"); return e.dataset.stage === "1" && e.classList.contains("up"); }), 2000));
      await pg.click("#awaken");
      check("startup: tapping the awakening skips it", await waitFor(() => pg.evaluate(() => document.getElementById("awaken").hidden), 1000));
      await c.close();
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:show:v1", "shippuden"); localStorage.setItem("naruto-filler:shippuden:watched:v1", JSON.stringify(a.filter((n) => n <= 140)));`, canonS));
      await pg.click("#deck-watch");
      check("startup: Shippūden episode 141 awakens Sasuke's Mangekyō", await waitFor(() => pg.evaluate(() => document.getElementById("awaken").textContent.includes("Sasuke's Mangekyō Sharingan")), 2000) && (await pg.getAttribute("html", "data-sasuke")) === "4");
      await c.close();
      // every third launch is the Summoning Jutsu, with a line about what's next under it
      {
        const sc = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
        await sc.addInitScript(() => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "summonsummon", name: "S", asked: true })); localStorage.setItem("naruto-filler:launches:v1", "2"); localStorage.setItem("naruto-filler:watched:v1", "[1,2,3]"); });
        const sp = await sc.newPage();
        await sp.goto(BASE);
        check("startup: every third launch is the Summoning Jutsu's hand signs instead of the Sharingan", (await sp.getAttribute("html", "data-splash")) === "summon" && await sp.isVisible("#splash .summon") && !(await sp.isVisible("#splash .sharingan")) &&
          (await sp.textContent("#splash .signs")).includes("Boar") && !!(await sp.getAttribute("html", "data-summon")));
        check("startup: under it, what's next", (await sp.textContent("#splash-greet")) === "Next: Ep 4");
        await waitFor(async () => (await sp.locator("#splash").count()) === 0, 4000);
        await sp.evaluate(() => sessionStorage.removeItem("naruto-filler:splashed"));
        await sp.reload();
        check("startup: the next launch is the Sharingan again", (await sp.getAttribute("html", "data-splash")) === "sharingan" && await sp.isVisible("#splash .sharingan"));
        await sc.close();
      }

      // the Sharingan theme: a Mangekyō spins out of the swatch, a big Sharingan turns in the corner, and Skip is Kamui
      ({ c, pg } = await fresh(`window.NF_NO_CELEBRATION = true;`));
      await pg.click("#menu-open"); await pg.click("#menu-theme");
      await pg.click('#theme-list [data-theme-preview="sharingan"]');
      check("animations: picking the Sharingan theme spins a Mangekyō out of the swatch", (await pg.locator("#theme-sheet .mangekyo-wipe").count()) === 1);
      await pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      check("animations: with the Sharingan theme a big Sharingan turns in the corner", await waitFor(() => pg.evaluate(() => getComputedStyle(document.body, "::after").animationName === "sharingan-turn"), 2000));
      await pg.click("#deck-skip");
      check("animations: with the Sharingan theme, Skip sucks the card into Kamui", await waitFor(async () => (await pg.locator("#fx-layer .kamui-vortex").count()) === 1, 800) &&
        await pg.evaluate(() => document.getElementById("deck-card").classList.contains("kamui")) && (await pg.locator("#fx-layer .sub-log").count()) === 0);
      await pg.waitForTimeout(800);
      await pg.click("#deck-watch");
      check("animations: with the Sharingan theme, Watched crackles a Chidori instead of a Rasengan", await waitFor(async () => (await pg.locator("#fx-layer .chidori svg path").count()) === 1, 800) && (await pg.locator("#fx-layer .rasengan").count()) === 0);
      check("animations: the Chidori cleans itself up", await waitFor(async () => (await pg.locator("#fx-layer .chidori").count()) === 0, 2000));
      await c.close();
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(a.slice(0, -1)));`, canonN, { reducedMotion: "reduce" }));
      await pg.click("#deck-watch");
      await pg.waitForTimeout(500);
      check("animations: with Reduce Motion there's no finale overlay", await pg.evaluate(() => document.getElementById("finale").hidden));
      await c.close();

      // The Nine-Tails cloak: one tail of chakra on the card per episode watched today
      ({ c, pg } = await fresh(`window.NF_NO_CELEBRATION = true;`));
      check("animations: nothing watched today, no Nine-Tails cloak", (await pg.getAttribute("#deck-cloak", "data-tails")) === "0" && !(await pg.evaluate(() => document.getElementById("deck-card").classList.contains("cloaked"))));
      await pg.click("#deck-watch");
      check("animations: Watched on the card spins up a Rasengan from the button", await waitFor(async () => (await pg.locator("#fx-layer .rasengan").count()) === 1, 800));
      check("animations: the first episode today grows the cloak's first tail", await waitFor(async () => (await pg.getAttribute("#deck-cloak", "data-tails")) === "1", 1500) &&
        await pg.evaluate(() => document.getElementById("deck-card").classList.contains("cloaked") && document.querySelectorAll("#deck-cloak i.on").length === 1));
      await pg.waitForTimeout(700);
      await pg.click("#deck-watch");
      check("animations: a second episode, a second tail", await waitFor(async () => (await pg.getAttribute("#deck-cloak", "data-tails")) === "2", 1500));
      check("animations: the Rasengan cleans itself up after Watched", await waitFor(async () => (await pg.locator("#fx-layer .rasengan").count()) === 0, 2000));

      // Shadow Clone filtering: rows that go away puff into smoke, rows that come back poof in
      await pg.evaluate(() => document.getElementById("search").scrollIntoView({ block: "start" })); // the list on screen
      await pg.waitForTimeout(200);
      await pg.click('#filters [data-show="filler"]');
      check("animations: switching to Filler dispels the hidden rows in smoke", (await pg.locator("#fx-layer .puff").count()) > 0);
      await pg.waitForTimeout(300);
      await pg.click('#filters [data-show="all"]');
      check("animations: back on All, the rows that return poof in like shadow clones", await pg.evaluate(() => document.querySelectorAll(".episode.clone-in").length > 0));
      await waitFor(() => pg.evaluate(() => !document.querySelector(".episode.clone-in")), 2000);
      check("animations: the clone rows settle back to normal", await pg.evaluate(() => !document.querySelector(".episode.clone-in")));

      // The shuriken in the corner takes you back to the top
      check("animations: the back-to-top shuriken is hidden at the top", await pg.evaluate(() => document.getElementById("to-top").hidden));
      await pg.evaluate(() => window.scrollTo(0, 4000));
      check("animations: scrolling far down brings out the shuriken", await waitFor(() => pg.evaluate(() => !document.getElementById("to-top").hidden), 1500) && await pg.isVisible("#to-top"));
      await pg.click("#to-top");
      check("animations: tapping it throws the shuriken up the screen", (await pg.locator("#fx-layer .flying-shuriken").count()) === 1);
      check("animations: the page follows it to the top", await waitFor(() => pg.evaluate(() => window.scrollY === 0), 3000));
      check("animations: back at the top the shuriken is put away", await pg.evaluate(() => document.getElementById("to-top").hidden) && await waitFor(async () => (await pg.locator("#fx-layer .flying-shuriken").count()) === 0, 2000));

      // Searching with the Byakugan
      await pg.evaluate(() => document.getElementById("search").scrollIntoView({ block: "start" }));
      await pg.waitForTimeout(200);
      await pg.fill("#search", "kakashi");
      check("animations: typing a search spreads Byakugan veins around the box", await pg.evaluate(() => document.getElementById("search").parentNode.classList.contains("byakugan")));
      check("animations: the episodes it finds glow", await waitFor(() => pg.evaluate(() => document.querySelectorAll(".episode.seen").length > 0), 1500));
      await pg.fill("#search", "");
      await pg.locator("#search").blur();
      check("animations: clearing the search closes the Byakugan", await waitFor(() => pg.evaluate(() => !document.getElementById("search").parentNode.classList.contains("byakugan")), 1000));
      await c.close();

      // Ramen Wrapped: a bowl per hour watched
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(a.slice(0, 40))); window.NF_NO_CELEBRATION = true;`, canonN));
      await pg.click("#menu-open");
      await pg.click("#menu-wrapped");
      const ramen = await pg.evaluate(() => { const r = document.getElementById("wrapped-ramen"); return { hidden: r.hidden, bowls: r.querySelectorAll(".bowl").length, label: r.getAttribute("aria-label") }; });
      check("wrapped: a bowl of ramen for every hour watched", !ramen.hidden && ramen.bowls > 0 && ramen.bowls <= 24 && /^\d+ bowls? of ramen, one per hour watched$/.test(ramen.label || ""));
      check("wrapped: the bowl count matches the hours in the label", ramen.bowls === Math.min(24, Number(ramen.label.split(" ")[0])));
      await c.close();
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:watched:v1", "[]");`));
      await pg.click("#menu-open");
      await pg.click("#menu-wrapped");
      check("wrapped: no hours watched, no ramen", await pg.evaluate(() => document.getElementById("wrapped-ramen").hidden));
      await c.close();

      // Every episode watched today: nine tails, and no more
      ({ c, pg } = await fresh(`const x = new Date(), w = [], t = {}; for (let d = 1; d <= 12; d++) { w.push(d); t[d] = new Date(x.getFullYear(), x.getMonth(), x.getDate(), 0, 0, d).getTime(); }
        localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(w)); localStorage.setItem("naruto-filler:changed:v1", JSON.stringify(t)); window.NF_NO_CELEBRATION = true;`));
      check("animations: twelve episodes today is the full Nine-Tails cloak (nine tails at most)", (await pg.getAttribute("#deck-cloak", "data-tails")) === "9" && (await pg.locator("#deck-cloak i.on").count()) === 9);
      await c.close();
      ({ c, pg } = await fresh(`window.NF_NO_CELEBRATION = true;`, undefined, { reducedMotion: "reduce" }));
      await pg.click("#deck-watch");
      await pg.click('#filters [data-show="filler"]');
      await pg.fill("#search", "kakashi");
      await pg.waitForTimeout(400);
      check("animations: with Reduce Motion there's no Rasengan, smoke, clones or Byakugan", await pg.evaluate(() => !document.querySelector("#fx-layer .rasengan, #fx-layer .puff, .episode.clone-in, .episode.seen, .search.byakugan")));
      check("animations: with Reduce Motion the cloak still counts today's episodes", (await pg.getAttribute("#deck-cloak", "data-tails")) === "1");
      await c.close();

      // Character birthdays: a greeting at startup, a banner, and a shower of their things once that day
      {
        const bc = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
        await bc.addInitScript(() => { window.NF_TODAY = "2026-10-10"; if (!localStorage.getItem("naruto-filler:profile:v1")) localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "birthdayxxxx", name: "B", asked: true })); });
        const bp = await bc.newPage();
        await bp.goto(BASE);
        check("birthdays: the startup greeting wishes Naruto a happy birthday on October 10", (await bp.textContent("#splash-greet").catch(() => "")).includes("Naruto"));
        check("birthdays: a banner says whose birthday it is", await bp.isVisible("#birthday") && (await bp.textContent("#birthday")).includes("Happy birthday, Naruto!"));
        check("birthdays: after the startup animation, ramen and foxes rain down", await waitFor(async () => (await bp.locator("#fx-layer .bday").count()) > 0, 5000) &&
          (await bp.$$eval("#fx-layer .bday", (els) => els.every((e) => ["🍜", "🍥", "🦊", "🎉"].includes(e.textContent)))));
        await waitFor(async () => (await bp.locator("#fx-layer .bday").count()) === 0, 8000);
        await bp.evaluate(() => sessionStorage.setItem("naruto-filler:splashed", "1"));
        await bp.reload();
        await bp.waitForTimeout(1200);
        check("birthdays: the shower only happens once that day, the banner stays", (await bp.locator("#fx-layer .bday").count()) === 0 && await bp.isVisible("#birthday"));
        await bc.close();
        const nc = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
        await nc.addInitScript(noSplash);
        await nc.addInitScript(() => { window.NF_TODAY = "2026-10-11"; localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "birthdayyyyy", name: "B", asked: true })); });
        const np = await nc.newPage();
        await np.goto(BASE);
        check("birthdays: no banner on an ordinary day", await np.evaluate(() => document.getElementById("birthday").hidden));
        await nc.close();
      }
    }

    // Must-watch episodes, jutsu cards, arc quizzes and your headband (fresh browsers)
    {
      const fresh = async (setup, opts = {}) => {
        const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", ...opts });
        await c.addInitScript(noSplash);
        await c.addInitScript((fn) => { if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1"); localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "extrasxxxxxx", name: "X", asked: true })); new Function(fn)(); }, setup);
        const pg = await c.newPage();
        const errs = [];
        pg.on("pageerror", (e) => errs.push(e.message));
        await pg.goto(BASE);
        return { c, pg, errs };
      };
      const first18 = `localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)));`;
      let { c, pg, errs } = await fresh(first18);
      const mw = await pg.evaluate(() => EXTRAS.naruto.mustWatch);
      check("must-watch: the gold tag is on exactly the must-watch episodes", (await pg.locator(".episode .must-badge").count()) === Object.keys(mw).length &&
        (await pg.textContent("#ep-19 .must-badge")) === "Must-watch" && (await pg.locator("#ep-20 .must-badge").count()) === 0);
      check("must-watch: the Filler tags are unchanged", (await pg.locator(".episode .badge").count()) === 90);
      check("must-watch: the up-next card says so when it's one", await pg.isVisible("#deck-must") && await pg.evaluate(() => document.getElementById("deck-card").classList.contains("must")));
      await pg.click("#ep-19 .ep-info");
      check("must-watch: before you watch it, the details don't say why", await pg.isVisible("#ep-sheet-must") && (await pg.textContent("#ep-sheet-must-why")).includes("You'll see once you've watched it") && !(await pg.textContent("#ep-sheet-must")).includes(mw[19]));
      await pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await pg.click("#ep-2 .ep-info");
      check("must-watch: an ordinary episode has no must-watch line", !(await pg.isVisible("#ep-sheet-must")));
      await pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await pg.fill("#search", "must-watch");
      await pg.waitForTimeout(300);
      check("must-watch: searching \"must-watch\" finds them", (await pg.locator(".episode:not([hidden])").count()) === Object.keys(mw).length);
      await pg.fill("#search", "");

      // finishing Land of Waves: its jutsu card flips in on the celebration, with the quiz
      check("cards: the menu counts none collected yet", (await pg.textContent("#menu-cards-value")) === "0 of 5");
      await pg.click("#deck-watch");
      check("cards: finishing Land of Waves shows its jutsu card on the celebration", await waitFor(() => pg.evaluate(() => document.getElementById("celebrate-sheet").open), 2000) &&
        (await pg.textContent("#celebrate-card .jc-name")) === "Shadow Clone Jutsu" && (await pg.textContent("#celebrate-text")).includes("New jutsu card: Shadow Clone Jutsu!") &&
        !(await pg.isVisible("#celebrate-emoji")) && await pg.isVisible("#celebrate-quiz"));
      check("cards: it's collected", (await pg.textContent("#menu-cards-value")) === "1 of 5" && await pg.evaluate(() => typeof JSON.parse(localStorage.getItem("naruto-filler:profile:v1")).cards.card1 === "number"));
      await pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await pg.fill("#search", "19"); // its arc has folded away now it's done
      await pg.click("#ep-19 .ep-info");
      check("must-watch: once watched, the details say why", (await pg.textContent("#ep-sheet-must-why")) === mw[19]);
      await pg.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await pg.fill("#search", "");
      // ... then the quiz from the celebration
      const quiz = await pg.evaluate(() => EXTRAS.naruto.cards[0].quiz);
      const answerAll = async (wrongAt) => {
        for (let k = 0; k < 3; k++) {
          const q = await pg.textContent("#quiz-question"), qq = quiz.find((x) => x[0] === q);
          await pg.click(`#quiz-choices .quiz-choice:text-is("${k === wrongAt ? qq[2] : qq[1]}")`);
          if (k === wrongAt) {
            check("quiz: a wrong answer is marked, the right one shown, and nothing else can be picked",
              (await pg.textContent("#quiz-choices .wrong")) === qq[2] && (await pg.textContent("#quiz-choices .right")) === qq[1] &&
              (await pg.textContent("#quiz-feedback")) === "Not quite. It's " + qq[1] + "." && (await pg.locator("#quiz-choices .quiz-choice:not(:disabled)").count()) === 0);
          }
          await pg.click("#quiz-next");
        }
      };
      await pg.click("#menu-open"); await pg.click("#menu-cards");
      check("cards: the binder has 5 cards, 1 collected", (await pg.locator("#card-grid .jutsu-card").count()) === 5 && (await pg.locator("#card-grid .jutsu-card.locked").count()) === 4 &&
        (await pg.textContent("#cards-count")).startsWith("1 of 5 collected"));
      check("cards: locked cards say which arc unlocks them", (await pg.textContent("#card-grid .card-slot:nth-child(2) .jc-arc")) === "Finish Chūnin Exams");
      check("cards: a collected card shows the jutsu, its Japanese name and who uses it", (await pg.textContent("#card-grid .card-slot:first-child .jc-kanji")) === "影分身の術" &&
        (await pg.textContent("#card-grid .card-slot:first-child .jc-user")) === "Naruto Uzumaki");
      await pg.click("#card-grid .card-quiz");
      check("quiz: opens with the arc's first question and three choices", await pg.evaluate(() => document.getElementById("quiz-sheet").open) &&
        (await pg.textContent("#quiz-title")) === "Land of Waves Quiz" && (await pg.locator("#quiz-choices .quiz-choice").count()) === 3 && quiz.some((q) => q[0] === "What does Tazuna do for a living?"));
      await answerAll(1);
      check("quiz: 2 of 3 shows two stars and offers another go", await pg.isVisible("#quiz-result") && (await pg.locator("#quiz-score .quiz-star.on").count()) === 2 && await pg.isVisible("#quiz-again"));
      await pg.click("#quiz-again");
      await answerAll(-1);
      check("quiz: all three right is a perfect score", (await pg.locator("#quiz-score .quiz-star.on").count()) === 3 && (await pg.textContent("#quiz-verdict")).startsWith("Perfect") && !(await pg.isVisible("#quiz-again")));
      check("quiz: the best score is saved, and earns Top of the Class", await pg.evaluate(() => { const pr = JSON.parse(localStorage.getItem("naruto-filler:profile:v1")); return pr.quiz.card1 === 3 && typeof pr.badges.quiz === "number"; }));
      await pg.click("#quiz-done");
      check("quiz: Done goes back to the binder, which shows it aced", await pg.evaluate(() => document.getElementById("cards-sheet").open) && (await pg.textContent("#card-grid .card-quiz")) === "✓ Quiz aced");
      await pg.click("#card-grid .card-quiz");
      await answerAll(0);
      check("quiz: a worse retry keeps the best score", await pg.evaluate(() => JSON.parse(localStorage.getItem("naruto-filler:profile:v1")).quiz.card1 === 3));
      check("cards & quizzes: no JS errors", errs.length === 0, errs.join(" | "));
      await c.close();

      // with celebrations off (or Mark Several), a new card is announced in the banner instead
      ({ c, pg, errs } = await fresh(first18 + ` window.NF_NO_CELEBRATION = true;`));
      await pg.click("#deck-watch");
      check("cards: without the celebration, the banner announces the new card", await waitFor(async () => ((await pg.textContent("#badge-pop-text")) || "") === "Jutsu card unlocked: Shadow Clone Jutsu", 7000));
      await c.close();
      // the spoiler shield hides the name of an arc you haven't started
      ({ c, pg } = await fresh(`localStorage.setItem("naruto-filler:prefs:v1", JSON.stringify({ shield: true })); localStorage.setItem("naruto-filler:watched:v1", "[1]");`));
      await pg.click("#menu-open"); await pg.click("#menu-cards");
      check("cards: with the spoiler shield, a locked card doesn't name an arc you haven't started", (await pg.textContent("#card-grid .card-slot:nth-child(3) .jc-arc")) === "Finish a later arc" &&
        (await pg.textContent("#card-grid .card-slot:first-child .jc-arc")) === "Finish Land of Waves");
      await c.close();
      // a quiz can't be opened for a card you don't have
      ({ c, pg } = await fresh(``));
      await pg.click("#menu-open"); await pg.click("#menu-cards");
      check("cards: no quiz buttons before you collect anything", (await pg.locator("#card-grid .card-quiz").count()) === 0 && (await pg.textContent("#cards-count")) === "0 of 5 collected");
      await c.close();

      // Your headband
      ({ c, pg, errs } = await fresh(``));
      await pg.click("#menu-open"); await pg.click("#menu-headband");
      check("headband: 7 villages and 8 cloths, the Leaf and your rank's color to start", (await pg.locator("#hb-villages [role=radio]").count()) === 7 && (await pg.locator("#hb-colors [role=radio]").count()) === 8 &&
        (await pg.getAttribute('#hb-villages [data-v="leaf"]', "aria-checked")) === "true" && (await pg.getAttribute('#hb-colors [data-c="rank"]', "aria-checked")) === "true" &&
        (await pg.textContent("#hb-desc")) === "Leaf headband");
      await pg.click('#hb-villages [data-v="sand"]');
      await pg.click('#hb-colors [data-c="red"]');
      await pg.click('label:has(#hb-rogue)');
      check("headband: picking the Sand, red cloth and a rogue's scratch", (await pg.textContent("#hb-desc")) === "A scratched-through Sand headband, red cloth" &&
        await pg.evaluate(() => { const e = document.getElementById("hb-preview"); return e.classList.contains("rogue") && e.style.getPropertyValue("--band") === "#c8221d" && e.querySelector(".emblem-plate").dataset.v === "sand"; }));
      check("headband: it's saved", await pg.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("naruto-filler:profile:v1")).headband) === JSON.stringify({ v: "sand", c: "red", r: true })));
      check("headband: the rank chip wears the new cloth", await pg.evaluate(() => document.getElementById("rank-chip").style.getPropertyValue("--band") === "#c8221d"));
      await pg.reload();
      await pg.click("#rank-chip");
      check("headband: after a reload, the rank sheet shows it", await pg.evaluate(() => { const e = document.getElementById("rank-emblem"); return e.classList.contains("rogue") && e.querySelector(".emblem-plate").dataset.v === "sand" && e.style.getPropertyValue("--band") === "#c8221d"; }));
      await pg.click("#rank-headband");
      await pg.click('#hb-colors [data-c="rank"]');
      check("headband: back to Rank, the cloth follows your rank again", await pg.evaluate(() => !document.getElementById("rank-chip").style.getPropertyValue("--band") && !document.getElementById("hb-preview").style.getPropertyValue("--band")));
      check("headband: no JS errors", errs.length === 0, errs.join(" | "));
      await c.close();
    }

    // Naruto Shippūden: a switcher between the two shows, each with its own progress
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", acceptDownloads: true });
      await ctx.addInitScript(presetProfile);
      const p = await ctx.newPage();
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(BASE);
      check("shippuden: the switcher shows both shows, Naruto first and selected", (await p.textContent("#show-switch")).replace(/\s+/g, " ").trim() === "Naruto Shippūden" &&
        (await p.getAttribute('#show-switch [data-series="naruto"]', "aria-checked")) === "true" && (await p.getAttribute("html", "data-show")) === "naruto");
      const accentOf = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
      const narutoAccent = await accentOf();
      await p.click("#ep-1 input"); // one Naruto episode, to check it stays put
      check("shippuden: the 疾風伝 mark is hidden on Naruto's card", await p.isHidden(".deck-mark"));
      await Promise.all([p.waitForNavigation(), p.click('#show-switch [data-series="shippuden"]')]);
      await p.waitForSelector("#ep-500", { state: "attached" });
      check("shippuden: switching loads Shippūden's 500 episodes", (await p.locator(".episode").count()) === 500 && (await p.getAttribute("html", "data-show")) === "shippuden" &&
        (await p.getAttribute('#show-switch [data-series="shippuden"]', "aria-checked")) === "true");
      check("shippuden: it arrives (from the right-hand tab)", await p.evaluate(() => document.documentElement.classList.contains("show-arrive") && document.documentElement.classList.contains("from-right")));
      check("animations: the first trip to Shippūden says 'Two and a half years later…'", await waitFor(() => p.isVisible("#timeskip"), 2000) && (await p.textContent("#timeskip")).includes("Two and a half years later"));
      await p.click("#timeskip");
      check("animations: tapping the time-skip card skips it", await waitFor(() => p.isHidden("#timeskip"), 1000));
      check("shippuden: its own progress (nothing watched yet)", (await p.textContent("#progress-all-text")) === "0 of 500 total" &&
        (await p.textContent("#progress-canon-text")) === "0 of " + S.filter((e) => e.type !== "filler").length);
      check("shippuden: the up-next card is episode 1 with its description", (await p.textContent("#deck-title")) === S[0].title && (await p.textContent("#deck-desc")) === S[0].desc);
      check("shippuden: the accent changes to Shippūden's red-orange", (await accentOf()) === "#ec5a1c" && narutoAccent === "#f68b22");
      check("shippuden: the card shows 疾風伝", await p.isVisible(".deck-mark") && (await p.textContent(".deck-mark")) === "疾風伝");
      check("shippuden: the guide counts Shippūden", (await p.textContent("#guide-watch-count")) === String(S.filter((e) => e.type !== "filler").length) && (await p.textContent("#guide-skip-count")) === String(S.filter((e) => e.type === "filler").length));
      check("shippuden: an arc that comes back after filler is two sections", (await p.locator(".arc-name", { hasText: /^Itachi Pursuit Mission$/ }).count()) === 2);
      await p.click("#deck-watch");
      await waitFor(async () => (await p.textContent("#progress-all-text")) === "1 of 500 total", 3000);
      check("shippuden: marking an episode saves to Shippūden's own list", await p.evaluate(() => localStorage.getItem("naruto-filler:shippuden:watched:v1") === "[1]" && localStorage.getItem("naruto-filler:watched:v1") === "[1]"));
      check("shippuden: the streak counts both shows", (await p.textContent("#streak-count")) === "1" && await p.isVisible("#streak-chip"));
      check("shippuden: its own rank ladder", (await p.textContent("#rank-name")) === "Genin");
      await p.click("#menu-open"); await p.click("#menu-rank");
      check("shippuden: the ladder ends at Hero of the Leaf for every canon episode", (await p.textContent("#rank-ladder")).includes("Hero of the Leaf") && (await p.textContent("#rank-ladder")).includes("297 canon"));
      check("shippuden: its own badges (Homecoming for the first episode)", await p.evaluate(() => {
        const b = JSON.parse(localStorage.getItem("naruto-filler:profile:v1")).badges;
        return typeof b["s-first"] === "number" && typeof b.first === "number"; // Naruto's First Mission came from Naruto's episode 1
      }) && (await p.textContent("#award-grid")).includes("Homecoming") && !(await p.textContent("#award-grid")).includes("First Mission"));
      await closeSheetsOn(p);
      await p.click("#menu-open"); await p.click("#menu-songs");
      check("shippuden: 20 openings and 40 endings", (await p.locator("#op-list .song-row").count()) === SS.op.length && (await p.locator("#ed-list .song-row").count()) === SS.ed.length && SS.op.length === 20 && SS.ed.length === 40);
      await closeSheetsOn(p);
      check("shippuden: Wrapped is per show", (await p.textContent("#menu-wrapped-label")) === "Your Shippūden Wrapped");
      check("shippuden: Mark Several goes up to 500", (await p.getAttribute("#bulk-to", "max")) === "500");
      // a backup holds both shows
      await p.click("#menu-open");
      const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#menu-export")]);
      const both = path.join(tmp, "both.json");
      await dl.saveAs(both);
      const bk = JSON.parse(fs.readFileSync(both, "utf8"));
      check("shippuden: a backup has both shows", bk.backup === 2 && JSON.stringify(bk.watched) === "[1]" && bk.shows && JSON.stringify(bk.shows.shippuden.watched) === "[1]");
      await closeSheetsOn(p);
      // the arrow keys move between shows too
      await p.focus('#show-switch [data-series="shippuden"]');
      await Promise.all([p.waitForNavigation(), p.keyboard.press("ArrowLeft")]);
      await p.waitForSelector("#ep-220", { state: "attached" });
      check("animations: switching shows again is a puff of smoke, without the time-skip card", await waitFor(async () => (await p.locator("#fx-layer .puff").count()) > 5, 2000) && await p.isHidden("#timeskip"));
      check("shippuden: back to Naruto (with the arrow keys), arriving from the left", (await p.locator(".episode").count()) === 220 &&
        await p.evaluate(() => document.documentElement.classList.contains("from-left")) && (await p.getAttribute("html", "data-show")) === "naruto");
      check("shippuden: Naruto's progress is untouched", (await p.textContent("#progress-all-text")) === "1 of 220 total");
      check("shippuden: the calendar lists today's Shippūden episode too", await (async () => {
        await p.click("#streak-chip");
        const t = await p.textContent("#cal-day-list");
        await closeSheetsOn(p);
        return t.includes("You · Shippūden") && t.includes("Ep 1");
      })());
      // restoring the backup brings back Shippūden as well
      await p.evaluate(() => { localStorage.setItem("naruto-filler:shippuden:watched:v1", "[]"); localStorage.setItem("naruto-filler:shippuden:changed:v1", "{}"); });
      await p.click("#menu-open");
      await p.setInputFiles("#restore-file", both);
      await waitFor(async () => p.evaluate(() => document.getElementById("restore-sheet").open), 3000);
      check("shippuden: restoring says what's in it for both shows", (await p.textContent("#restore-text")).includes("Shippūden: 1 watched"), await p.textContent("#restore-text"));
      await p.click("#restore-yes");
      check("shippuden: restoring brings back Shippūden too", await p.evaluate(() => localStorage.getItem("naruto-filler:shippuden:watched:v1") === "[1]"));
      check("shippuden: no JavaScript errors", errs.length === 0, errs.join(" | "));
      await ctx.close();
    }

    // Watch calendar & streaks (fresh browser with a made-up history)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await ctx.addInitScript(presetProfile);
      await ctx.addInitScript(() => {
        if (localStorage.getItem("naruto-filler:watched:v1")) return;
        const noon = (daysAgo) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo, 12).getTime(); };
        const watched = [], changed = {};
        const mark = (n, t) => { watched.push(n); changed[n] = t; };
        mark(1, Date.now() - 60000); mark(2, Date.now() - 30000);   // today: 2
        mark(3, noon(1));                                          // yesterday: 1 ...
        for (let n = 40; n < 50; n++) mark(n, noon(1) + 5);         // ... plus 10 from Mark Several (don't count)
        mark(4, noon(2)); mark(5, noon(2) + 1000); mark(6, noon(2) + 2000); // 2 days ago: 3
        mark(7, noon(5)); mark(8, noon(6));                         // an older 2-day run
        localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(watched));
        localStorage.setItem("naruto-filler:changed:v1", JSON.stringify(changed));
      });
      const p = await ctx.newPage();
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(BASE);
      check("streak: chip shows a 3-day streak", await p.isVisible("#streak-chip") && (await p.textContent("#streak-count")) === "3");
      check("streak: watched today, so it isn't at risk", !(await p.getAttribute("#streak-chip", "class")).includes("at-risk"));
      await p.click("#streak-chip");
      check("calendar: the chip opens it", await p.evaluate(() => document.getElementById("calendar-sheet").open));
      check("calendar: current 3, longest 3, 5 days watched", (await p.textContent("#cal-current")) === "3" && (await p.textContent("#cal-longest")) === "3" && (await p.textContent("#cal-days")) === "5",
        [await p.textContent("#cal-current"), await p.textContent("#cal-longest"), await p.textContent("#cal-days")].join("/"));
      check("calendar: 18 weeks of days", (await p.locator("#cal-grid .cal-cell").count()) === 18 * 7);
      check("animations: the calendar fills in week by week", await p.evaluate(() => {
        const cells = document.querySelectorAll("#cal-grid .cal-cell");
        const first = getComputedStyle(cells[0]), last = getComputedStyle(cells[cells.length - 1]);
        return first.animationName === "cell-in" && parseFloat(last.animationDelay) > parseFloat(first.animationDelay);
      }));
      check("calendar: today is shaded and selected, with its episodes listed", (await p.getAttribute("#cal-grid .cal-cell.today", "data-level")) === "2" &&
        (await p.getAttribute("#cal-grid .cal-cell.today", "aria-pressed")) === "true" && (await p.textContent("#cal-day-title")) === "Today" && (await p.locator("#cal-day-list .top-item").count()) === 2);
      const yesterday = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); });
      await p.click(`#cal-grid [data-day="${yesterday}"]`);
      check("calendar: tapping a day lists it (Mark Several left out)", (await p.textContent("#cal-day-title")) === "Yesterday" && (await p.locator("#cal-day-list .top-item").count()) === 1);
      const empty = await p.evaluate(() => document.querySelector('#cal-grid .cal-cell[data-level="0"]').dataset.day);
      await p.click(`#cal-grid [data-day="${empty}"]`);
      check("calendar: an empty day says so", (await p.isHidden("#cal-day-list")) && (await p.textContent("#cal-day-empty")).includes("Nothing watched"));
      check("calendar: fits the phone screen", await p.evaluate(() => { const g = document.getElementById("cal-grid"); return g.scrollWidth <= g.clientWidth + 1; }));
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.click("#menu-open");
      check("calendar: menu shows the streak", (await p.textContent("#menu-streak")) === "🔥 3");
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.uncheck("#ep-1 input");
      await p.uncheck("#ep-2 input");
      check("streak: nothing today keeps it, marked at risk", (await p.textContent("#streak-count")) === "2" && (await p.getAttribute("#streak-chip", "class")).includes("at-risk"));
      await p.check("#ep-1 input");
      check("streak: watching today brings it back", (await waitFor(async () => (await p.textContent("#streak-count")) === "3", 2000)) === true && !(await p.getAttribute("#streak-chip", "class")).includes("at-risk"));
      await p.click("#menu-open");
      await p.click("#menu-wrapped");
      check("calendar: Wrapped shows your longest streak and biggest binge", (await p.textContent("#wrapped-details")).includes("Longest streak") && (await p.textContent("#wrapped-details")).includes("3 episodes"));
      check("calendar: no JS errors", errs.length === 0, errs.join(" | "));
      await ctx.close();
    }

    // Rank, badges, plan tonight and theme songs (fresh browsers)
    {
      const fresh = async (watchedList, opts = {}) => {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
        await ctx.addInitScript(noSplash);
        await ctx.addInitScript((w) => {
          if (localStorage.getItem("naruto-filler:profile:v1")) return;
          localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "rankrankrank", name: "R", asked: true }));
          const t = Date.now() - 864e5 * 30;
          localStorage.setItem("naruto-filler:watched:v1", JSON.stringify(w));
          localStorage.setItem("naruto-filler:changed:v1", JSON.stringify(Object.fromEntries(w.map((n) => [n, t]))));
        }, watchedList);
        const p = await ctx.newPage();
        const errs = [];
        p.on("pageerror", (e) => errs.push(e.message));
        await p.goto(BASE);
        return { ctx, p, errs };
      };
      const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

      // Rank up: 9 canon episodes watched, then the 10th from the card
      let { ctx, p, errs } = await fresh(range(2, 10));
      check("rank: 9 canon episodes is Academy Student", (await p.textContent("#rank-name")) === "Academy Student");
      check("badges: ones already earned on startup are saved quietly", !(await p.isVisible("#badge-pop")) && await p.evaluate(() => !!JSON.parse(localStorage.getItem("naruto-filler:profile:v1")).badges.first));
      await p.click("#deck-watch");
      check("rank: the 10th canon episode celebrates a rank up", (await waitFor(() => p.evaluate(() => document.getElementById("celebrate-sheet").open), 3000)) === true && (await p.textContent("#celebrate-title")) === "Rank up: Genin!");
      check("rank: the celebration shows the headband", await p.isVisible("#celebrate-rank .emblem-plate svg") && !(await p.isVisible("#celebrate-emoji")));
      check("rank: the celebration offers to share it", await p.isVisible("#celebrate-share"));
      await p.click("#celebrate-ok");
      check("rank: the chip shows Genin", (await p.textContent("#rank-name")) === "Genin");
      await p.click("#rank-chip");
      check("rank: the sheet shows the rank and what's next", (await p.textContent("#rank-title")) === "Genin" && (await p.textContent("#rank-next")) === "30 more canon episodes to Chūnin");
      check("rank: the ladder marks where you are", (await p.locator("#rank-ladder .rank-step.current").count()) === 1 && (await p.textContent("#rank-ladder .rank-step.current")).includes("Genin"));
      check("badges: 20 badges, 1 earned", (await p.locator("#award-grid .award").count()) === 20 && (await p.locator("#award-grid .award.earned").count()) === 1 && (await p.textContent("#badge-count")) === "1 of 20");
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.click("#menu-open");
      await p.click("#spoiler-shield");
      await p.click("#menu-rank");
      check("badges: with the shield on, unstarted arcs' badges hide their names", (await p.locator("#award-grid .award-name.is-hidden-title").count()) === 4 && !(await p.textContent("#award-grid")).includes("Konoha Crush"));
      check("rank: no JS errors", errs.length === 0, errs.join(" | "));
      await ctx.close();

      // A new badge pops up (above any open sheet)
      ({ ctx, p, errs } = await fresh([]));
      await p.evaluate(() => document.querySelector("#ep-1 .ep-info").click());
      await p.click('#ep-sheet-state [data-state="watched"]');
      check("badges: a new one pops up", (await waitFor(() => p.isVisible("#badge-pop"), 2000)) === true && (await p.textContent("#badge-pop")).includes("First Mission"));
      check("badges: the banner is above the open sheet", await p.evaluate(() => { const el = document.getElementById("badge-pop"); return !el.showPopover || el.matches(":popover-open"); }));
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.click("#badge-pop");
      check("badges: tapping it opens Rank & Badges", await p.evaluate(() => document.getElementById("rank-sheet").open) && !(await p.isVisible("#badge-pop")));
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.click('#ep-1 input'); // untick: the badge stays
      await p.click("#rank-chip");
      check("badges: stay earned after unticking", (await p.locator("#award-grid .award.earned").count()) === 1);
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));

      // Plan tonight
      await p.click("#plan-open");
      check("plan: 1 hour by default is 2 episodes", (await p.getAttribute('#plan-times [data-min="60"]', "aria-checked")) === "true" && (await p.textContent("#plan-count")) === "2" && (await p.locator("#plan-list .top-item").count()) === 2);
      check("plan: says when you'll be done", (await p.textContent("#plan-end")).startsWith("Done around"));
      await p.click('#plan-times [data-min="120"]');
      check("plan: 2 hours is 5 episodes", (await p.textContent("#plan-count")) === "5" && (await p.textContent("#plan-done")) === "Mark All 5 Watched");
      await p.click("#plan-done");
      check("plan: marks them all watched", JSON.stringify(await p.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)))) === "[1,2,3,4,5]" && !(await p.evaluate(() => document.getElementById("plan-sheet").open)));
      check("plan: they count toward today's streak", (await p.textContent("#streak-count")) === "1" && await p.evaluate(() => new Set(Object.values(JSON.parse(localStorage.getItem("naruto-filler:changed:v1")))).size === 5));
      await p.click(".toast-action");
      check("plan: Undo unmarks them", (await p.locator(".episode input:checked").count()) === 0);
      await p.click("#plan-open");
      check("plan: remembers the time you picked", (await p.getAttribute('#plan-times [data-min="120"]', "aria-checked")) === "true");
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      check("plan: no JS errors", errs.length === 0, errs.join(" | "));
      await ctx.close();

      // Theme songs
      ({ ctx, p, errs } = await fresh(range(1, 53)));
      check("songs: the card flags a new opening", await p.isVisible("#deck-song") && (await p.textContent("#deck-song")).includes("New opening: Kanashimi wo Yasashisa ni"), await p.textContent("#deck-num"));
      await p.evaluate(() => document.querySelector("#ep-26 .ep-info").click());
      check("songs: details show the opening and ending", (await p.textContent("#ep-sheet-op")) === "OP 2 · Haruka Kanata" && (await p.textContent("#ep-sheet-ed")) === "ED 2 · Harmonia");
      await p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
      await p.click("#menu-open");
      await p.click("#menu-songs");
      check("songs: 9 openings and 15 endings", (await p.locator("#op-list .song-row").count()) === 9 && (await p.locator("#ed-list .song-row").count()) === 15);
      check("animations: equalizer bars on the current songs", (await p.locator("#op-list .song-row.now .eq i").count()) === 3 && (await p.evaluate(() => getComputedStyle(document.querySelector("#op-list .eq i")).animationName)) === "eq");
      check("songs: marks the ones playing now", (await p.textContent("#op-list .song-row.now")).includes("Kanashimi") && (await p.textContent("#ed-list .song-row.now")).includes("Viva"));
      check("songs: ▶ searches YouTube", (await p.getAttribute("#op-list .song-row:first-child .song-play", "href")).startsWith("https://www.youtube.com/results?search_query=Naruto%20opening%201"));
      await p.click("#ed-list .song-row:nth-child(10) .song-main");
      check("songs: tapping one jumps to its first episode", !(await p.evaluate(() => document.getElementById("songs-sheet").open)) && (await waitFor(() => p.evaluate(() => { const r = document.getElementById("ep-142").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; }), 3000)) === true);
      check("songs: no JS errors", errs.length === 0, errs.join(" | "));
      await ctx.close();
    }

    // Phones: drag a sheet down to close it
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
      await ctx.addInitScript(presetProfile);
      const p = await ctx.newPage();
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(BASE);
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      const drag = async (sel, dist, steps, pause) => {
        const box = await p.locator(sel).boundingBox();
        const x = box.x + box.width / 2, y = box.y + 40;
        await touch("touchStart", x, y);
        for (let i = 1; i <= steps; i++) { await touch("touchMove", x, y + (dist * i) / steps); await p.waitForTimeout(pause); }
        return { x, y: y + dist };
      };
      await p.click("#menu-open");
      await p.waitForTimeout(450);
      let at = await drag("#menu-sheet", 60, 6, 40);
      check("sheets: a drag down moves the sheet with your finger", await p.evaluate(() => /translateY\(5\dpx\)/.test(document.getElementById("menu-sheet").style.transform)), await p.evaluate(() => document.getElementById("menu-sheet").style.transform));
      await touch("touchEnd", at.x, at.y);
      await p.waitForTimeout(400);
      check("sheets: a short, slow drag springs back", await p.evaluate(() => document.getElementById("menu-sheet").open && !document.getElementById("menu-sheet").style.transform));
      at = await drag("#menu-sheet", 260, 8, 16);
      await touch("touchEnd", at.x, at.y);
      check("sheets: a long drag closes it", (await waitFor(() => p.evaluate(() => !document.getElementById("menu-sheet").open), 2000)) === true);
      await p.click("#menu-open");
      await p.waitForTimeout(450);
      at = await drag("#menu-sheet", 70, 2, 10);
      await touch("touchEnd", at.x, at.y);
      check("sheets: a quick flick closes it", (await waitFor(() => p.evaluate(() => !document.getElementById("menu-sheet").open), 2000)) === true);
      await p.click("#menu-open");
      await p.waitForTimeout(400);
      await p.click("#menu-songs");
      await p.waitForTimeout(450);
      await p.evaluate(() => { document.getElementById("songs-sheet").scrollTop = 300; });
      check("sheets: (the songs sheet is scrolled down)", await p.evaluate(() => document.getElementById("songs-sheet").scrollTop > 0));
      at = await drag("#songs-sheet", 200, 8, 16);
      await touch("touchEnd", at.x, at.y);
      check("sheets: when scrolled down, a drag scrolls instead of closing", await p.evaluate(() => document.getElementById("songs-sheet").open && !document.getElementById("songs-sheet").style.transform));
      check("sheets: no JS errors while dragging", errs.length === 0, errs.join(" | "));
      await ctx.close();
    }

    // Startup animation (fresh browser each time, nothing switched off)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      const p = await ctx.newPage();
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(BASE);
      check("splash: plays on launch", await p.isVisible("#splash") && (await p.locator("#splash .sharingan-tomoe > g").count()) === 3);
      check("splash: the welcome screen waits for it", !(await p.evaluate(() => document.getElementById("welcome-sheet").open)));
      check("splash: gone within about 2 seconds, then the welcome screen", (await waitFor(async () => (await p.locator("#splash").count()) === 0, 4000)) === true && await p.evaluate(() => document.getElementById("welcome-sheet").open));
      check("splash: app is ready afterwards", await p.evaluate(() => document.documentElement.classList.contains("ready")));
      await p.fill("#welcome-name", "S");
      await p.click("#welcome-save");
      await p.reload();
      check("splash: doesn't replay on a reload", !(await p.isVisible("#splash")));
      const p2 = await ctx.newPage(); // a new tab = a new launch
      await p2.goto(BASE);
      check("splash: plays again on the next launch", await p2.isVisible("#splash"));
      await p2.click("#splash");
      check("splash: tap skips it", (await waitFor(async () => (await p2.locator("#splash").count()) === 0, 1000)) === true);
      await p2.click("#menu-open");
      check("splash: switch in the menu is on by default", await p2.isChecked("#startup-animation"));
      await p2.click("#startup-animation");
      const p3 = await ctx.newPage();
      await p3.goto(BASE);
      check("splash: switched off, it doesn't play", !(await p3.isVisible("#splash")) && await p3.evaluate(() => document.documentElement.classList.contains("ready")));
      check("splash: no JS errors", errs.length === 0, errs.join(" | "));
      await ctx.close();
      const ctxR = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", reducedMotion: "reduce" });
      const pR = await ctxR.newPage();
      await pR.goto(BASE);
      check("splash: skipped with Reduce Motion", !(await pR.isVisible("#splash")) && await pR.evaluate(() => document.getElementById("welcome-sheet").open));
      await ctxR.close();
    }

    // First launch: asks for your name (fresh browser, no saved data)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await ctx.addInitScript(noSplash);
      const p = await ctx.newPage();
      await p.goto(BASE);
      check("welcome: asks for your name on first launch", await p.evaluate(() => document.getElementById("welcome-sheet").open));
      await p.fill("#welcome-name", "Evan");
      await p.click("#welcome-save");
      check("welcome: closes and greets you", !(await p.evaluate(() => document.getElementById("welcome-sheet").open)) && (await p.textContent("#toast")).includes("Hi, Evan"));
      await p.reload();
      check("welcome: not asked again", !(await p.evaluate(() => document.getElementById("welcome-sheet").open)));
      await p.click("#menu-open");
      check("welcome: name shown in the menu", (await p.textContent("#menu-name-value")) === "Evan");
      await p.click("#menu-name");
      check("welcome: menu opens it to change the name", (await p.inputValue("#welcome-name")) === "Evan" && (await p.textContent("#welcome-title")) === "Your Name");
      await p.fill("#welcome-name", "E");
      await p.click("#welcome-save");
      await p.click("#menu-open");
      check("welcome: changed name saved", (await p.textContent("#menu-name-value")) === "E");
      await p.click("#menu-bulk");
      await p.fill("#bulk-to", "30");
      await p.click("#bulk-watch");
      check("pace: Mark Several doesn't count toward your pace", !(await p.textContent("#pace-text")).includes("a day"));
      await ctx.close();
      const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      await ctx2.addInitScript(noSplash);
      const p2 = await ctx2.newPage();
      await p2.goto(BASE);
      await p2.click("#welcome-skip");
      await p2.reload();
      check("welcome: Not Now isn't asked again", !(await p2.evaluate(() => document.getElementById("welcome-sheet").open)));
      await ctx2.close();
    }

    // ================= PWA =================
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    const swInfo = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return { scope: reg && reg.scope, controlled: !!navigator.serviceWorker.controller };
    });
    check("sw: registered with subpath scope", swInfo.scope === BASE, swInfo.scope);
    if (!swInfo.controlled) await page.reload();
    check("sw: page controlled", await page.evaluate(() => !!navigator.serviceWorker.controller));
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      const c = await caches.open(keys[0]);
      return { keys, urls: (await c.keys()).map((r) => new URL(r.url).pathname) };
    });
    check("sw: one versioned cache", cached.keys.length === 1 && cached.keys[0] === "naruto-filler-" + SW_VERSION, cached.keys.join(","));
    check(`sw: precached all ${PRECACHE_COUNT} files`, cached.urls.length >= PRECACHE_COUNT, cached.urls.length);

    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send("Page.getAppManifest");
    check("manifest: parsed with no errors", manifest.errors.length === 0, JSON.stringify(manifest.errors));
    const inst = await cdp.send("Page.getInstallabilityErrors");
    check("installability: no errors", inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));

    // Offline
    await context.setOffline(true);
    await page.reload();
    check("offline: page loads with 220 episodes", (await page.locator(".episode").count()) === 220);
    await page.check("#ep-10 input");
    await page.goto(BASE + "index.html");
    check("offline: index.html loads & watched persists", await page.locator("#ep-10 input").isChecked());
    const iconOk = await page.evaluate(async () => (await fetch("./icons/icon-512.png")).ok);
    check("offline: icons served from cache", iconOk);
    await context.setOffline(false);

    // Always up to date: a deployed change shows on the next open, with no version bump
    const marker = "UPDATE-MARKER-" + Date.now();
    const htmlPath = path.join(site, "index.html");
    const originalHtml = fs.readFileSync(htmlPath, "utf8");
    // python's http.server only has 1-second Last-Modified precision: give each edit a distinct time
    const touch = (file, ahead) => { const t = Date.now() / 1000 + ahead; fs.utimesSync(file, t, t); };
    fs.writeFileSync(htmlPath, originalHtml.replace('<h1 class="title">Naruto Filler Guide</h1>', '<h1 class="title">' + marker + '</h1>'));
    touch(htmlPath, 10);
    await page.goto(BASE);
    check("update: next open shows the newest files", (await page.textContent(".title")).includes(marker));
    check("update: watched state kept", await page.locator("#ep-10 input").isChecked());
    await context.setOffline(true);
    await page.reload();
    check("update: offline open uses the newest saved copy", (await page.textContent(".title")).includes(marker));
    await context.setOffline(false);

    // Returning to the app: the service worker reports whether anything changed
    const askSw = () => page.evaluate(() => new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = (e) => resolve(e.data && e.data.changed);
      navigator.serviceWorker.controller.postMessage({ type: "CHECK_UPDATES" }, [ch.port2]);
    }));
    check("update check: nothing changed -> false", (await askSw()) === false);
    fs.writeFileSync(htmlPath, originalHtml);
    touch(htmlPath, 20);
    check("update check: file changed on the server -> true", (await askSw()) === true);
    check("update check: after saving, no change -> false", (await askSw()) === false);

    // A new service worker takes over by itself (no "update available" step)
    const swPath = path.join(site, "service-worker.js");
    fs.writeFileSync(swPath, fs.readFileSync(swPath, "utf8").replace(`"${SW_VERSION}"`, '"v-update-test"'));
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const keysAfter = await waitFor(async () => {
      const k = await page.evaluate(() => caches.keys());
      return k.length === 1 && k[0] === "naruto-filler-v-update-test" ? k : null;
    }, 10000);
    check("update: new service worker activates by itself, old cache deleted", !!keysAfter, JSON.stringify(await page.evaluate(() => caches.keys())));

    check("http: no JS/console errors", errors.length === 0, errors.join(" | "));
    // ================= Install instructions =================
    // A second copy with a (demo) Firebase config, so invite links are active. Nothing connects.
    const site2 = path.join(tmp, "naruto-filler-cfg");
    fs.mkdirSync(site2);
    for (const f of FILES) fs.cpSync(path.join(ROOT, f), path.join(site2, f), { recursive: true });
    fs.writeFileSync(path.join(site2, "firebase-config.js"), 'const FIREBASE_CONFIG = { apiKey: "demo", projectId: "demo-naruto-filler", appId: "demo" };\n');
    const BASE2 = `http://localhost:${PORT}/naruto-filler-cfg/`;
    const CODE = "KFMQK7JPAQ9NCBG8";
    const { devices } = require("playwright");
    for (const [name, dev] of [["iPhone", devices["iPhone 13"]], ["Android", devices["Pixel 7"]]]) {
      const ctx = await browser.newContext({ ...dev, serviceWorkers: "block" });
      await ctx.addInitScript(noSplash);
      if (name === "Android") await ctx.addInitScript(presetProfile);
      const p = await ctx.newPage();
      const errs = [];
      p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(BASE2 + "#join=" + CODE);
      await p.waitForTimeout(500);
      if (name === "iPhone") { // a brand-new phone: name first, then the install steps
        check("install (iPhone): asks for a name first", await p.evaluate(() => document.getElementById("welcome-sheet").open) && !(await p.evaluate(() => document.getElementById("install-sheet").open)));
        await p.fill("#welcome-name", "Sara");
        await p.click("#welcome-save");
        await p.waitForTimeout(300);
      }
      check(`install (${name}): invite link opens the instructions`, await p.evaluate(() => document.getElementById("install-sheet").open));
      check(`install (${name}): shows the code`, (await p.textContent("#install-code")) === "KFMQ-K7JP-AQ9N-CBG8");
      const steps = await p.$$eval("#install-steps li", (els) => els.map((e) => e.textContent));
      if (name === "iPhone") {
        check("install (iPhone): Share → Add to Home Screen → Add → join with code", steps.length === 4 && /Share/.test(steps[0]) && /Add to Home Screen/.test(steps[1]) && /Join with a Code/.test(steps[3]), steps.join(" / "));
        check("install (iPhone): explains why to copy the code", await p.isVisible("#install-note"));
      } else {
        check("install (Android): join step, then browser-menu install", /Join the shared list/.test(steps[0]) && /Install app|Add to Home screen/.test(steps[1]), steps.join(" / "));
        check("install (Android): has a Join button", await p.isVisible("#install-steps button"));
      }
      await p.click("#install-later");
      check(`install (${name}): "Maybe later" closes it`, !(await p.evaluate(() => document.getElementById("install-sheet").open)));
      check(`install (${name}): invite banner waits on the main screen`, await p.isVisible("#invite-banner"));
      await p.click("#invite-banner");
      check(`install (${name}): banner opens the invite`, await p.evaluate(() => document.getElementById("sync-sheet").open) && await p.isVisible("#sync-invite-prompt"));
      await p.keyboard.press("Escape");
      await p.click("#menu-open");
      check(`install (${name}): Get the App is in the menu`, await p.isVisible("#menu-get-app"));
      await p.click("#menu-get-app");
      check(`install (${name}): Get app reopens the instructions`, await p.evaluate(() => document.getElementById("install-sheet").open));
      await p.keyboard.press("Escape");
      check(`install (${name}): Escape closes it`, !(await p.evaluate(() => document.getElementById("install-sheet").open)));
      check(`install (${name}): no horizontal scroll`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      check(`install (${name}): no JS errors`, errs.length === 0, errs.join(" | "));
      await ctx.close();
    }
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
      await ctx.addInitScript(presetProfile);
      const p = await ctx.newPage();
      await p.goto(BASE2 + "#join=" + CODE);
      await p.waitForTimeout(500);
      check("install (desktop): invite link doesn't pop up instructions", !(await p.evaluate(() => document.getElementById("install-sheet").open)));
      check("install (desktop): invite opens Watch Together instead", await p.evaluate(() => document.getElementById("sync-sheet").open) && await p.isVisible("#sync-invite-prompt"));
      check("install (desktop): menu shows 'Invited'", (await p.textContent("#menu-sync-status")) === "Invited");
      await ctx.close();
    }

    console.log("\nScreenshots in", tmp);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
})();
