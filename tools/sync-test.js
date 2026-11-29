#!/usr/bin/env node
/* Two-device test of the "Watch together" shared list against the Firestore emulator.
 * Optional dev tool; needs Playwright, Java and the Firebase CLI.
 *
 *   1. Start the emulator (it loads firestore.rules from firebase.json):
 *        npx firebase-tools emulators:start --only firestore --project demo-naruto-filler
 *   2. node tools/sync-test.js
 *
 * The browser loads the Firebase SDK from www.gstatic.com. To use a local copy instead,
 * point FIREBASE_SDK_DIR at an installed `firebase` npm package of the same version.
 */
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "styles.css", "app.js", "sync.js", "manifest.json", "service-worker.js", "data", "icons"];
const PORT = 8766;
const BASE = `http://localhost:${PORT}/naruto-filler/`;
const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const PROJECT = "demo-naruto-filler";
const SDK_VERSION = fs.readFileSync(path.join(ROOT, "sync.js"), "utf8").match(/firebasejs\/([\d.]+)\//)[1];

let failures = 0;
function check(name, cond, extra) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra !== undefined ? "  — " + extra : ""}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(150);
  }
  return last;
}

(async () => {
  // Emulator up?
  try { await fetch(`http://${EMULATOR}/`); } catch (e) {
    console.error(`Firestore emulator not reachable at ${EMULATOR}. Start it first (see the top of this file).`);
    process.exit(2);
  }
  await fetch(`http://${EMULATOR}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });

  // Serve a copy with a demo Firebase config
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nf-sync-"));
  const site = path.join(tmp, "naruto-filler");
  fs.mkdirSync(site);
  for (const f of FILES) fs.cpSync(path.join(ROOT, f), path.join(site, f), { recursive: true });
  fs.writeFileSync(path.join(site, "firebase-config.js"),
    `const FIREBASE_CONFIG = { apiKey: "demo-key", projectId: "${PROJECT}", appId: "demo-app" };\n`);
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: tmp, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch (e) { /* not up yet */ }
    await sleep(200);
  }

  const browser = await chromium.launch();
  async function device(name) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    // Each device already has a name (skips the first-launch screen)
    await context.addInitScript(() => { window.NF_NO_CELEBRATION = true; window.NF_NO_SPLASH = true; });
    await context.addInitScript((who) => {
      const key = "naruto-filler:profile:v1";
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ id: (who.toLowerCase() + "xxxxxxxxxxxx").slice(0, 12), name: who, asked: true }));
    }, name === "A" ? "Ana" : name === "B" ? "Ben" : "Cat");
    await context.addInitScript((host) => { window.NF_FIRESTORE_EMULATOR = host; }, EMULATOR);
    if (process.env.FIREBASE_SDK_DIR) {
      await context.route(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/*`, (route) => {
        const file = path.join(process.env.FIREBASE_SDK_DIR, path.basename(new URL(route.request().url()).pathname));
        route.fulfill({ body: fs.readFileSync(file), contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" } });
      });
    }
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const t = m.text();
      // Expected while a device is deliberately offline
      if (/ERR_INTERNET_DISCONNECTED|Could not reach Cloud Firestore backend|net::ERR_/.test(t)) return;
      errors.push(`${name}: ${t}`);
    });
    return { context, page, errors, name };
  }
  const watchedOf = (page) => page.$$eval(".episode input:checked", (els) => els.map((e) => Number(e.dataset.number)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const status = (page) => page.getAttribute("#sync-status", "data-state");
  const isOpen = (page, id) => page.evaluate((i) => document.getElementById(i).open, id);
  const closeSheets = (page) => page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  const openMenu = async (page) => { if (!(await isOpen(page, "menu-sheet"))) await page.click("#menu-open"); };
  const openSync = async (page) => { if (!(await isOpen(page, "sync-sheet"))) { await openMenu(page); await page.click("#menu-sync"); } };
  // Close any open sheet first, as a person would, before tapping an episode
  const tick = async (page, n) => { await closeSheets(page); await page.check(`#ep-${n} input`); };
  const untick = async (page, n) => { await closeSheets(page); await page.uncheck(`#ep-${n} input`); };

  try {
    const A = await device("A");
    const B = await device("B");
    await A.page.goto(BASE);
    await B.page.goto(BASE);

    await openSync(A.page);
    check("setup: create/join shown when configured", await A.page.locator("#sync-create").isVisible());

    // A has some progress, then creates a shared list
    for (const n of [1, 2, 3]) await tick(A.page, n);
    await openSync(A.page);
    await A.page.click("#sync-create");
    await waitFor(async () => (await status(A.page)) === "synced", 15000);
    check("create: A connected and synced", (await status(A.page)) === "synced", await status(A.page));
    const code = (await A.page.textContent("#sync-code-display")).replace(/-/g, "");
    check("create: 16-character code shown", /^[2-9A-HJ-NP-Z]{16}$/.test(code), code);

    // B already has its own progress, then opens the invite link
    await tick(B.page, 10);
    await B.page.goto(BASE + "#join=" + code);
    check("invite: B sees a join prompt", await B.page.locator("#sync-invite-prompt").isVisible());
    check("invite: link removed from address bar", !B.page.url().includes("join="));
    check("invite: banner on B's main screen", await B.page.isVisible("#invite-banner"));
    await B.page.click("#sync-invite-accept");
    await waitFor(async () => (await status(B.page)) === "synced", 15000);
    check("join: B synced", (await status(B.page)) === "synced", await status(B.page));
    // Everyone keeps their own progress; each sees who else watched what
    await sleep(1500);
    check("join: B keeps its own progress", same(await watchedOf(B.page), [10]), (await watchedOf(B.page)).join(","));
    check("join: A keeps its own progress", same(await watchedOf(A.page), [1, 2, 3]), (await watchedOf(A.page)).join(","));
    const dotOn = (page, n) => page.evaluate((k) => [...document.querySelectorAll(`#ep-${k} .who-dot`)].map((d) => d.textContent).join(""), n);
    check("who: B sees Ana's initial on eps 1–3", (await waitFor(async () => (await dotOn(B.page, 1)) === "A" && (await dotOn(B.page, 3)) === "A", 10000)) === true, await dotOn(B.page, 1));
    check("who: A sees Ben's initial on ep 10", (await waitFor(async () => (await dotOn(A.page, 10)) === "B", 10000)) === true, await dotOn(A.page, 10));
    check("who: B's up-next card says Ana already watched it", (await B.page.textContent("#deck-hint")).includes("Ana already watched it"), await B.page.textContent("#deck-hint"));

    // Names and activity
    check("people: B sees what Ana watched last", (await waitFor(async () => (await B.page.isVisible("#partner-line")) && (await B.page.textContent("#partner-text")).startsWith("Ana watched Ep 3"), 10000)) === true, await B.page.textContent("#partner-text"));
    check("people: A sees what Ben watched last", (await waitFor(async () => (await A.page.textContent("#partner-text")).startsWith("Ben watched Ep 10"), 10000)) === true, await A.page.textContent("#partner-text"));
    // Ratings and favorites are per person; each sees the other's
    await closeSheets(A.page);
    await A.page.click("#ep-1 .ep-info");
    await A.page.click('#ep-sheet-stars .star[data-v="4"]');
    await A.page.click("#ep-sheet-fav");
    await closeSheets(A.page);
    await closeSheets(B.page);
    await waitFor(async () => {
      await B.page.click("#ep-1 .ep-info");
      const t = await B.page.textContent("#ep-sheet-partners");
      await closeSheets(B.page);
      return t.includes("Ana") && t.includes("★★★★☆");
    }, 10000);
    await B.page.click("#ep-1 .ep-info");
    const partnerRow = await B.page.textContent("#ep-sheet-partners");
    check("people: B sees Ana's rating and favorite on ep 1", partnerRow.includes("Ana") && partnerRow.includes("★★★★☆") && partnerRow.includes("♥"), partnerRow);
    check("people: B's own rating is separate (none yet)", (await B.page.textContent("#ep-1 .ep-meta")) === "");
    await closeSheets(B.page);
    // Notes and reactions: each sees the other's
    await A.page.click("#ep-1 .ep-info");
    await A.page.click('#ep-sheet-reactions [data-e="😂"]');
    await A.page.fill("#ep-sheet-note", "Kakashi's bell test!");
    await closeSheets(A.page);
    await A.page.click("#ep-2 .ep-info");
    await A.page.fill("#ep-sheet-note", "Big twist at the end");
    await closeSheets(A.page);
    check("notes: B's row shows Ana's reaction", (await waitFor(async () => (await B.page.textContent("#ep-1 .ep-meta")).includes("😂"), 10000)) === true, await B.page.textContent("#ep-1 .ep-meta"));
    await B.page.click("#ep-1 .ep-info");
    const noteRow = await B.page.textContent("#ep-sheet-partners");
    check("notes: B sees Ana's reaction and note in the details", noteRow.includes("😂") && noteRow.includes("Kakashi's bell test!"), noteRow);
    check("notes: B's own reaction stays empty", (await B.page.locator('#ep-sheet-reactions [aria-pressed="true"]').count()) === 0);
    await closeSheets(B.page);
    await waitFor(async () => (await B.page.locator("#ep-2 .meta-note").count()) === 1, 10000);
    await openMenu(B.page);
    await B.page.click("#spoiler-shield");
    await closeSheets(B.page);
    await B.page.click("#ep-2 .ep-info");
    check("notes: spoiler shield blurs Ana's note on an episode B hasn't seen", (await B.page.locator("#ep-sheet-partners .person-said.is-hidden-title").count()) === 1);
    await B.page.click("#ep-sheet-reveal");
    check("notes: Show title reveals it", (await B.page.locator("#ep-sheet-partners .person-said.is-hidden-title").count()) === 0 && (await B.page.textContent("#ep-sheet-partners")).includes("Big twist"));
    await closeSheets(B.page);
    await openMenu(B.page);
    await B.page.click("#spoiler-shield");
    await B.page.click("#menu-calendar");
    const streakRows = await B.page.textContent("#cal-people-list");
    check("calendar: shows everyone's streaks", await B.page.isVisible("#cal-people") && streakRows.includes("You") && streakRows.includes("Ana") && streakRows.includes("🔥 1"), streakRows);
    await closeSheets(B.page);
    // Changing your name shows up for the others
    await B.page.click("#menu-open");
    await B.page.click("#menu-name");
    await B.page.fill("#welcome-name", "Benji");
    await B.page.click("#welcome-save");
    check("people: name change reaches A", (await waitFor(async () => (await A.page.textContent("#partner-text")).startsWith("Benji"), 10000)) === true, await A.page.textContent("#partner-text"));

    // Solo: a tick counts just for you (the other sees your initial)
    await tick(A.page, 4);
    check("solo: A's tick shows on B as Ana's initial, not B's tick", (await waitFor(async () => (await dotOn(B.page, 4)) === "A", 10000)) === true && !(await B.page.isChecked("#ep-4 input")));
    // Watched together: "Ana watched it too" after Watched on the card
    for (const n of [1, 2, 3, 4]) await tick(B.page, n);
    await closeSheets(B.page);
    check("together: B's card is on ep 5", (await B.page.textContent("#deck-num")) === "Episode 5");
    await B.page.click("#deck-watch");
    await waitFor(() => B.page.isVisible("#rate-too"), 3000);
    check("together: the rating bar offers 'Ana watched it too'", (await B.page.textContent("#rate-too")).includes("Ana watched it too"), await B.page.textContent("#rate-too"));
    await B.page.click("#rate-too");
    check("together: ep 5 is ticked for Ana too", (await waitFor(() => A.page.isChecked("#ep-5 input"), 10000)) === true);
    check("together: the button then says Ana has it", (await B.page.textContent("#rate-too")).includes("Ana has it too"));
    // From the details: mark for the other person
    await closeSheets(B.page);
    await A.page.click("#ep-12 .ep-info");
    check("details: shows Benji hasn't watched ep 12", (await A.page.textContent("#ep-sheet-partners")).includes("Not watched yet"));
    await A.page.click("#ep-sheet-partners .person-toggle");
    check("details: A marks ep 12 as watched by Benji (A's own stays unticked)", (await waitFor(() => B.page.isChecked("#ep-12 input"), 10000)) === true && !(await A.page.isChecked("#ep-12 input")));
    await closeSheets(A.page);
    await tick(A.page, 10);
    await tick(A.page, 12);

    // "We always watch together" on both: from here on, every mark counts for both
    for (const D of [A, B]) {
      await openSync(D.page);
      await D.page.check("#sync-together");
      await closeSheets(D.page);
    }
    const start = [1, 2, 3, 4, 5, 10, 12];
    check("together: both start equal", same(await watchedOf(A.page), start) && same(await watchedOf(B.page), start), `A=${await watchedOf(A.page)} B=${await watchedOf(B.page)}`);

    // Live changes both ways
    await tick(A.page, 6);
    await untick(B.page, 2);
    const live = [1, 3, 4, 5, 6, 10, 12];
    check("live: A tick + B untick reach both", same(await waitFor(async () => { const a = await watchedOf(A.page), b = await watchedOf(B.page); return same(a, live) && same(b, live) && a; }), live),
      `A=${await watchedOf(A.page)} B=${await watchedOf(B.page)}`);
    check("live: progress text updated on A", (await A.page.textContent("#progress-all-text")) === live.length + " of 220 total", await A.page.textContent("#progress-all-text"));

    // Marking several at once (and Undo) syncs too
    check("chip: A shows 'Shared' on the main screen", (await waitFor(async () => (await A.page.textContent("#sync-chip")) === "Shared", 10000)) === true && await A.page.isVisible("#sync-chip"), await A.page.textContent("#sync-chip"));
    check("chip: invite banner gone after joining", !(await B.page.isVisible("#invite-banner")));
    check("menu: Watch Together shows 'Synced'", (await waitFor(async () => (await A.page.textContent("#menu-sync-status")) === "Synced", 10000)) === true, await A.page.textContent("#menu-sync-status"));
    await closeSheets(A.page);
    await openMenu(A.page);
    await A.page.click("#menu-bulk");
    await A.page.fill("#bulk-from", "100");
    await A.page.fill("#bulk-to", "105");
    await A.page.click("#bulk-watch");
    const withBulk = [...live, 100, 101, 102, 103, 104, 105];
    check("bulk: marking 100–105 on A reaches B", same(await waitFor(async () => { const b = await watchedOf(B.page); return same(b, withBulk) && b; }, 10000), withBulk), (await watchedOf(B.page)).join(","));
    await A.page.click(".toast-action");
    check("bulk: Undo on A reaches B", same(await waitFor(async () => { const b = await watchedOf(B.page); return same(b, live) && b; }, 10000), live), (await watchedOf(B.page)).join(","));

    // Skipping from the up-next card syncs too
    await closeSheets(A.page);
    const skipNum = Number((await A.page.textContent("#deck-num")).replace(/\D/g, ""));
    await A.page.click("#deck-skip");
    check(`skip: skipping episode ${skipNum} on A shows as skipped on B`, (await waitFor(async () => (await B.page.locator(`#ep-${skipNum}.is-skipped`).count()) === 1, 10000)) === true);
    await A.page.click(".toast-action");
    check("skip: Undo on A reaches B", (await waitFor(async () => (await B.page.locator(`#ep-${skipNum}.is-skipped`).count()) === 0, 10000)) === true);

    // B goes offline and makes changes; A changes in the meantime
    await B.context.setOffline(true);
    await tick(B.page, 7);
    await untick(B.page, 3);
    await waitFor(async () => ["offline", "saving"].includes(await status(B.page)));
    check("offline: B shows offline/saving status", ["offline", "saving"].includes(await status(B.page)), await status(B.page));
    await tick(A.page, 8);
    await sleep(500);
    check("offline: A doesn't see B's offline changes yet", same(await watchedOf(A.page), [1, 3, 4, 5, 6, 8, 10, 12]), (await watchedOf(A.page)).join(","));
    await B.context.setOffline(false);
    const merged = [1, 4, 5, 6, 7, 8, 10, 12];
    check("reconnect: both converge", same(await waitFor(async () => { const a = await watchedOf(A.page), b = await watchedOf(B.page); return same(a, merged) && same(b, merged) && a; }, 20000), merged),
      `A=${await watchedOf(A.page)} B=${await watchedOf(B.page)}`);
    await waitFor(async () => (await status(B.page)) === "synced", 15000);
    check("reconnect: B back to synced", (await status(B.page)) === "synced", await status(B.page));

    // B ticks while offline, then closes the app before reconnecting
    await B.context.setOffline(true);
    await tick(B.page, 9);
    await B.page.close();
    await B.context.setOffline(false);
    B.page = await B.context.newPage();
    B.page.on("pageerror", (e) => B.errors.push(`B: ${e.message}`));
    await B.page.goto(BASE);
    check("resume: B reconnects to the saved list on startup", (await waitFor(async () => (await status(B.page)) === "synced", 15000)) === true);
    check("resume: change made offline before closing reaches A", (await waitFor(async () => (await watchedOf(A.page)).includes(9), 15000)) === true, (await watchedOf(A.page)).join(","));

    // Reset clears the list for both
    await openMenu(A.page);
    await A.page.click("#reset-button");
    check("reset: wording mentions the shared list", (await A.page.textContent("#reset-question")).includes("everyone on the shared list"));
    await A.page.click("#reset-yes");
    check("reset: clears B too", (await waitFor(async () => (await watchedOf(B.page)).length === 0, 10000)) === true, (await watchedOf(B.page)).join(","));

    // The race, and the shared up-next card ("With Ana")
    for (const D of [A, B]) { // back to separate lists, so only the shared card marks for both
      await openSync(D.page);
      await D.page.uncheck("#sync-together");
      await closeSheets(D.page);
    }
    check("race: shown on both, neck and neck", await A.page.isVisible("#race") && (await waitFor(async () => (await A.page.textContent("#race-text")).includes("Neck and neck with Benji"), 10000)) === true, await A.page.textContent("#race-text"));
    await tick(A.page, 1);
    check("race: A sees it's ahead", (await waitFor(async () => (await A.page.textContent("#race-text")) === "You're 1 canon episode ahead of Benji", 10000)) === true, await A.page.textContent("#race-text"));
    check("race: B sees Ana ahead", (await waitFor(async () => (await B.page.textContent("#race-text")) === "Ana is 1 canon episode ahead", 10000)) === true, await B.page.textContent("#race-text"));
    // Ana's headband: B sees it next to her name
    check("headband: before Ana designs one, B sees the default Leaf by her name", await B.page.evaluate(() => { const hb = document.querySelector("#race-rows .race-row:nth-child(2) .mini-hb"); return !!hb && !hb.style.getPropertyValue("--band") && !!hb.querySelector(".app-leaf"); }));
    await A.page.click("#menu-open"); await A.page.click("#menu-headband");
    await A.page.click('#hb-villages [data-v="cloud"]');
    await A.page.click('#hb-colors [data-c="green"]');
    await closeSheets(A.page);
    check("headband: Ana's new headband (Cloud, green) shows by her name for B", (await waitFor(() => B.page.evaluate(() => {
      const hb = document.querySelector("#race-rows .race-row:nth-child(2) .mini-hb");
      return !!hb && hb.style.getPropertyValue("--band") === "#2f8f4e" && !hb.querySelector(".app-leaf") && !!hb.querySelector(".hb-symbol") && !hb.classList.contains("rogue");
    }), 10000)) === true);
    check("headband: and on B's own row, B's default", await B.page.evaluate(() => !!document.querySelector("#race-rows .race-row.me .mini-hb .app-leaf")));
    check("together card: the switch shows on a shared list", await B.page.isVisible("#deck-mode") && (await B.page.textContent("#deck-mode-us")) === "With Ana");
    check("together card: Just Me shows B's own next episode", (await B.page.textContent("#deck-num")) === "Episode 1");
    await B.page.click("#deck-mode-us");
    check("together card: With Ana skips what Ana has seen", (await B.page.textContent("#deck-num")) === "Episode 2" && (await B.page.textContent("#deck-label")).startsWith("Up next for all of you"));
    check("together card: says what B still needs alone", (await B.page.textContent("#deck-hint")).includes("You still need Ep 1 on your own"), await B.page.textContent("#deck-hint"));
    await B.page.click("#deck-watch");
    check("together card: Watched marks it for Ana too", (await waitFor(() => A.page.isChecked("#ep-2 input"), 10000)) === true && await B.page.isChecked("#ep-2 input"));
    await B.page.click(".toast-action");
    check("together card: Undo takes it back for Ana too", (await waitFor(async () => !(await A.page.isChecked("#ep-2 input")), 10000)) === true && !(await B.page.isChecked("#ep-2 input")));
    await B.page.click("#plan-open");
    check("plan: together, it plans for both", (await B.page.textContent("#plan-note")).includes("For you and Ana") && (await B.page.locator("#plan-list .top-item").count()) === 2 && (await B.page.textContent("#plan-list")).includes("2"));
    await B.page.click("#plan-done");
    check("plan: marking them reaches Ana", (await waitFor(async () => same(await watchedOf(A.page), [1, 2, 3]), 10000)) === true && same(await watchedOf(B.page), [2, 3]), `A=${await watchedOf(A.page)} B=${await watchedOf(B.page)}`);
    await B.page.click("#rank-chip");
    check("rank: the team shows Ana's rank", await B.page.isVisible("#rank-people") && (await B.page.textContent("#rank-people-list")).includes("Ana") && (await B.page.textContent("#rank-people-list")).includes("Academy Student"));
    await closeSheets(B.page);

    // Naruto Shippūden on the same shared list: its own progress, ratings and notes (fields sp and sh)
    {
      const api = `http://${EMULATOR}/v1/projects/${PROJECT}/databases/(default)/documents`;
      const roomDoc = async () => (await (await fetch(`${api}/rooms/${code}`, { headers: { Authorization: "Bearer owner" } })).json()).fields.members.mapValue.fields;
      const switchTo = async (pg, show) => {
        await closeSheets(pg);
        await Promise.all([pg.waitForNavigation(), pg.click(`#show-switch [data-series="${show}"]`)]);
        await pg.waitForSelector(show === "shippuden" ? "#ep-500" : "#ep-220", { state: "attached" });
        await waitFor(async () => (await status(pg)) === "synced", 15000);
      };
      const aNaruto = await watchedOf(A.page), bNaruto = await watchedOf(B.page);
      const before = await roomDoc();
      const aNarutoRatings = JSON.stringify(before.anaxxxxxxxxx.mapValue.fields.r);
      await switchTo(A.page, "shippuden");
      await switchTo(B.page, "shippuden");
      check("shippuden: on the shared list, nothing watched in Shippūden yet", (await watchedOf(A.page)).length === 0 && (await watchedOf(B.page)).length === 0);
      await tick(A.page, 5);
      check("shippuden: Ben sees what Ana watched in Shippūden", (await waitFor(async () => (await B.page.textContent("#partner-text")).startsWith("Ana watched Ep 5"), 10000)) === true, await B.page.textContent("#partner-text"));
      check("animations: a toad hops in with Ana's news for Ben", (await waitFor(async () => (await B.page.locator("#fx-layer .toad-msg").count()) > 0 && (await B.page.textContent("#fx-layer .toad-msg")).includes("Ana watched Ep 5"), 6000)) === true);
      check("animations: no toad for your own episode", (await A.page.locator("#fx-layer .toad-msg").count()) === 0);
      await tick(B.page, 5);
      check("animations: marking an episode Ana already watched is the Copy Ninja's glint", (await waitFor(async () => (await B.page.locator("#fx-layer .copy-ninja").count()) === 1 && (await B.page.textContent("#fx-layer .copy-ninja")).includes("Copied! Ana already watched it"), 3000)) === true,
        JSON.stringify(await B.page.evaluate(() => ({ copies: document.querySelectorAll(".copy-ninja").length, text: document.getElementById("fx-layer") && document.getElementById("fx-layer").textContent.slice(0, 120), checked: document.querySelector("#ep-5 input").checked, prefs: JSON.parse(localStorage.getItem("naruto-filler:prefs:v1")) }))));
      await A.page.click("#ep-5 .ep-info");
      await A.page.click('#ep-sheet-stars .star[data-v="4"]');
      await A.page.click('#ep-sheet-reactions [data-e="🔥"]');
      await closeSheets(A.page);
      const doc = await waitFor(async () => { const d = await roomDoc(); const a = d.anaxxxxxxxxx.mapValue.fields; return a.sp && a.sh && a.sh.mapValue.fields.r && a.sh.mapValue.fields.r.mapValue.fields && d; }, 10000);
      const ana = doc && doc.anaxxxxxxxxx.mapValue.fields;
      check("shippuden: progress is saved in its own field (sp), Naruto's (p) is untouched", !!(ana && ana.sp.mapValue.fields["5"]) && JSON.stringify(ana.p) === JSON.stringify(before.anaxxxxxxxxx.mapValue.fields.p));
      check("shippuden: ratings and reactions go in sh, Naruto's stay as they were", !!(ana && ana.sh.mapValue.fields.r.mapValue.fields["5"] && ana.sh.mapValue.fields.n.mapValue.fields["5"]) && JSON.stringify(ana.r) === aNarutoRatings);
      check("shippuden: Ben sees Ana's Shippūden reaction", (await waitFor(async () => (await B.page.textContent("#ep-5 .ep-meta")).includes("🔥"), 10000)) === true);
      await switchTo(A.page, "naruto");
      await switchTo(B.page, "naruto");
      check("shippuden: back on Naruto, both lists are as they were", same(await watchedOf(A.page), aNaruto) && same(await watchedOf(B.page), bNaruto), `A=${await watchedOf(A.page)} B=${await watchedOf(B.page)}`);
      check("shippuden: Naruto's episode 5 doesn't show Ana's Shippūden reaction", !(await B.page.textContent("#ep-5 .ep-meta")).includes("🔥"));
      await openMenu(B.page);
      await B.page.click("#menu-calendar");
      check("shippuden: the calendar shows Ana's Shippūden episodes today", (await waitFor(async () => (await B.page.textContent("#cal-day-list")).includes("Ana · Shippūden"), 10000)) === true, await B.page.textContent("#cal-day-list"));
      await closeSheets(B.page);
    }

    // Leaving stops syncing (two taps)
    await B.page.click("#sync-chip");
    check("chip: tapping it opens Watch Together", await isOpen(B.page, "sync-sheet"));
    await B.page.click("#sync-leave");
    check("leave: first tap asks to confirm", (await B.page.textContent("#sync-leave")).includes("again"));
    await B.page.click("#sync-leave");
    check("leave: setup shown again", await B.page.locator("#sync-create").isVisible());
    await tick(B.page, 11);
    await sleep(1500);
    check("leave: B's changes no longer reach A", !(await watchedOf(A.page)).includes(11));
    await B.page.reload();
    await openSync(B.page);
    check("leave: stays left after reload", await B.page.locator("#sync-create").isVisible());

    // Bad codes
    await B.page.click("#sync-join-toggle");
    await B.page.fill("#sync-code", "2222-3333-4444-5555");
    await B.page.click("#sync-join-submit");
    check("join: unknown code -> clear message", (await waitFor(async () => (await B.page.textContent("#sync-message")).includes("No shared list"), 15000)) === true, await B.page.textContent("#sync-message"));
    await B.page.fill("#sync-code", "abc");
    await B.page.click("#sync-join-submit");
    check("join: malformed code -> format hint", (await B.page.textContent("#sync-message")).includes("16 letters"));
    // Pasting the whole invite link (code in lowercase with dashes) works too
    await B.page.fill("#sync-code", BASE + "#join=" + code.toLowerCase().replace(/(.{4})(?=.)/g, "$1-"));
    await B.page.click("#sync-join-submit");
    check("join: pasted invite link / typed code works", (await waitFor(async () => (await status(B.page)) === "synced", 15000)) === true);

    // Security rules (requests without admin rights, like a browser's)
    const api = `http://${EMULATOR}/v1/projects/${PROJECT}/databases/(default)/documents`;
    const list = await fetch(`${api}/rooms`);
    check("rules: listing rooms is denied", list.status === 403, list.status);
    const badId = await fetch(`${api}/rooms/short?`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { eps: { mapValue: { fields: {} } } } }) });
    check("rules: invalid room code is denied", badId.status === 403, badId.status);
    const extra = await fetch(`${api}/rooms/${code}?updateMask.fieldPaths=evil`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { evil: { stringValue: "x" } } }) });
    check("rules: unexpected fields are denied", extra.status === 403, extra.status);
    const del = await fetch(`${api}/rooms/${code}`, { method: "DELETE" });
    check("rules: deleting a room is denied", del.status === 403, del.status);
    const crowd = {};
    for (let i = 0; i < 11; i++) crowd["member" + i] = { mapValue: { fields: { name: { stringValue: "x" } } } };
    const tooMany = await fetch(`${api}/rooms/${code}?updateMask.fieldPaths=members`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { members: { mapValue: { fields: crowd } } } }) });
    check("rules: more than 10 people on a list is denied", tooMany.status === 403, tooMany.status);
    const other = await fetch(`${api}/other/doc`);
    check("rules: other collections are closed", other.status === 403, other.status);

    // An older shared list (one "eps" list, no per-person progress) carries over on first connect
    const legacyCode = "PASTWATCHE234567";
    const legacyFields = {};
    for (const n of [1, 2, 26]) legacyFields[n] = { mapValue: { fields: { w: { booleanValue: n !== 26 }, s: { booleanValue: n === 26 }, t: { integerValue: String(1700000000000 + n) } } } };
    const made = await fetch(`${api}/rooms/${legacyCode}`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: "Bearer owner" }, body: JSON.stringify({ fields: { eps: { mapValue: { fields: legacyFields } } } }) });
    check("legacy: old-format list created (setup)", made.ok, made.status);
    const C = await device("C");
    await C.page.goto(BASE + "#join=" + legacyCode);
    await C.page.click("#sync-invite-accept");
    await waitFor(async () => (await status(C.page)) === "synced", 15000);
    check("legacy: joining an old list carries its progress over", same(await waitFor(async () => { const w = await watchedOf(C.page); return same(w, [1, 2]) && w; }, 10000), [1, 2]) && (await C.page.locator("#ep-26.is-skipped").count()) === 1, (await watchedOf(C.page)).join(","));
    const doc = await (await fetch(`${api}/rooms/${legacyCode}`, { headers: { Authorization: "Bearer owner" } })).json();
    const cP = doc.fields.members && doc.fields.members.mapValue.fields.catxxxxxxxxx;
    check("legacy: it's saved as this person's own progress", !!(cP && cP.mapValue.fields.p && Object.keys(cP.mapValue.fields.p.mapValue.fields).length === 3));

    await A.page.screenshot({ path: path.join(tmp, "sync-A.png") });
    const errs = [...A.errors, ...B.errors];
    check("no unexpected JS errors", errs.length === 0, errs.join(" | "));
    console.log("\nScreenshots in", tmp);
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll sync checks passed.");
  process.exit(failures ? 1 : 0);
})();
