#!/usr/bin/env node
/* Random-action ("monkey") test. Optional dev tool; needs Playwright.
 * Does hundreds of random things (ticks, the up-next card, Undo, filters, search, Mark Several,
 * ratings, arcs, menus, reset, reloads, switching between Naruto and Shippūden) and after every one
 * checks that the screen agrees with what's saved for the show on screen: ticks and skips, progress
 * text, the up-next card, ratings, filters, Hide watched, the rank.
 *
 *   python3 -m http.server 8000        (in the project folder)
 *   node tools/monkey-test.js [seed] [steps] [url]
 */
const { chromium } = require("playwright");
const SEED = Number(process.argv[2] || 1), STEPS = Number(process.argv[3] || 300);
const URL_ = process.argv[4] || "http://localhost:8000/";
let seed = SEED; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await ctx.addInitScript(() => {
    window.NF_NO_SPLASH = true;
    if (!localStorage.getItem("naruto-filler:profile:v1")) localStorage.setItem("naruto-filler:profile:v1", JSON.stringify({ id: "monkeymonkey", name: "M", asked: true }));
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  await p.goto(URL_);
  await p.waitForFunction(() => document.documentElement.classList.contains("ready"));
  const problems = [];
  const log = [];
  let TOTAL = 220; // episodes of the show on screen
  const invariants = () => p.evaluate(() => {
    const out = [];
    const SHIP = document.documentElement.getAttribute("data-show") === "shippuden";
    const EPS = SHIP ? SHIPPUDEN_EPISODES : EPISODES, TOT = EPS.length, K = SHIP ? "naruto-filler:shippuden:" : "naruto-filler:";
    const L = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
    const W = new Set(L(K + "watched:v1", [])), Sk = new Set(L(K + "skipped:v1", []));
    const prefs = L("naruto-filler:prefs:v1", {});
    const R = L(K + "ratings:v1", {});
    const N = L(K + "notes:v1", {});
    if (document.querySelectorAll(".episode").length !== TOT) out.push(`${document.querySelectorAll(".episode").length} rows for ${TOT} episodes`);
    for (let n = 1; n <= TOT; n++) {
      const li = document.getElementById("ep-" + n), inp = li.querySelector("input");
      if (inp.checked !== W.has(n)) out.push(`ep ${n}: checkbox ${inp.checked} vs saved ${W.has(n)}`);
      if (li.classList.contains("is-watched") !== W.has(n)) out.push(`ep ${n}: is-watched class wrong`);
      if (li.classList.contains("is-skipped") !== Sk.has(n)) out.push(`ep ${n}: is-skipped class wrong`);
      if (W.has(n) && Sk.has(n)) out.push(`ep ${n}: both watched and skipped`);
      const meta = li.querySelector(".ep-meta").textContent;
      if (R[n] && !meta.includes(String(R[n]))) out.push(`ep ${n}: rating ${R[n]} not shown`);
      if (!R[n] && /\d/.test(meta)) out.push(`ep ${n}: shows a rating it doesn't have (${meta})`);
      const note = N[n] || {};
      if (note.e && !meta.includes(note.e)) out.push(`ep ${n}: reaction ${note.e} not shown`);
      if (!note.e && /[🔥😭😂😮😡💤]/u.test(meta)) out.push(`ep ${n}: shows a reaction it doesn't have`);
      if (!!(note.x && note.x.trim()) !== !!li.querySelector(".meta-note")) out.push(`ep ${n}: note icon wrong`);
      if (note.x && note.x.length > 280) out.push(`ep ${n}: note longer than 280`);
    }
    const canon = EPS.filter((e) => e.type !== "filler");
    const cw = canon.filter((e) => W.has(e.number)).length;
    const head = document.getElementById("progress-canon-text").textContent;
    if (head !== `${cw} of ${canon.length}`) out.push(`headline "${head}" vs ${cw}`);
    const tot = document.getElementById("progress-all-text").textContent;
    if (!tot.startsWith(`${W.size} of ${TOT} total`)) out.push(`total "${tot}" vs ${W.size}`);
    if (Sk.size && !tot.includes(`${Sk.size} skipped`)) out.push(`skipped count missing in "${tot}"`);
    const skipF = prefs.skipFillerNext !== false;
    const next = EPS.find((e) => !W.has(e.number) && !Sk.has(e.number) && !(skipF && e.type === "filler"));
    const card = document.getElementById("deck-card");
    if (next) {
      if (card.hidden) out.push("deck hidden but there is a next episode " + next.number);
      else if (!card.className.includes("fly")) {
        const num = document.getElementById("deck-num").textContent;
        if (num !== "Episode " + next.number) out.push(`deck shows "${num}", expected ${next.number}`);
      }
    } else if (!card.hidden) out.push("deck shows a card but nothing is left");
    const open = [...document.querySelectorAll("dialog[open]")].map((d) => d.id);
    if (open.length > 1) out.push("several dialogs open: " + open.join(","));
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push("horizontal overflow");
    // rank matches canon watched
    const ranks = SHIP ? [[0, "Genin"], [25, "Toad Apprentice"], [70, "Jōnin"], [120, "Sannin"], [180, "Sage"], [240, "Kage"], [297, "Hero of the Leaf"]]
      : [[0, "Academy Student"], [10, "Genin"], [40, "Chūnin"], [75, "Jōnin"], [100, "ANBU"], [120, "Kage"], [130, "Hokage"]];
    const rank = ranks.filter((r) => cw >= r[0]).pop()[1];
    if (document.getElementById("rank-name").textContent !== rank) out.push(`rank "${document.getElementById("rank-name").textContent}" vs ${rank} (${cw} canon)`);
    // visible rows must be consistent with the filter + hide-watched
    const show = prefs.show || "all";
    document.querySelectorAll(".episode").forEach((li) => {
      if (li.hidden) return;
      const n = Number(li.id.slice(3)), e = EPS[n - 1];
      if (show !== "all" && (e.type === "filler" ? "filler" : "canon") !== show) out.push(`ep ${n} visible despite filter ${show}`);
      if (prefs.hideWatched && W.has(n)) out.push(`ep ${n} visible despite Hide watched`);
    });
    return out;
  });
  const closeAll = () => p.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  const actions = {
    tickRandom: async () => { const n = int(1, TOTAL); await p.evaluate((k) => document.querySelector(`#ep-${k} input`).click(), n); await p.waitForTimeout(500); return "tick " + n; }, // a ticked row hides after its animation
    deckWatch: async () => { await closeAll(); if (await p.isVisible("#deck-watch")) { await p.click("#deck-watch"); await p.waitForTimeout(int(0, 1) ? 50 : 600); } return "deck watched"; },
    deckSkip: async () => { await closeAll(); if (await p.isVisible("#deck-skip")) { await p.click("#deck-skip"); await p.waitForTimeout(int(0, 1) ? 50 : 600); } return "deck skip"; },
    undo: async () => { if (await p.isVisible(".toast-action")) { await p.click(".toast-action", { timeout: 1000 }).catch(() => {}); return "undo"; } return "undo (none)"; },
    filter: async () => { await closeAll(); const v = pick(["all", "canon", "filler"]); await p.click(`#filters [data-show="${v}"]`); return "filter " + v; },
    search: async () => { await closeAll(); const q = pick(["", "", "sasuke", "12", "#7", "zzz", "kakashi", "ep 101"]); await p.fill("#search", q); await p.waitForTimeout(40); return "search " + JSON.stringify(q); },
    menuSwitch: async () => { await closeAll(); await p.click("#menu-open"); const id = pick(["skip-filler-next", "hide-watched", "spoiler-shield"]); await p.click("#" + id); await p.keyboard.press("Escape"); return "toggle " + id; },
    bulk: async () => { await closeAll(); await p.click("#menu-open"); await p.click("#menu-bulk"); const a = int(1, TOTAL), c = int(1, TOTAL); await p.fill("#bulk-from", String(a)); await p.fill("#bulk-to", String(c)); if (int(0, 1)) await p.click("#bulk-skip-filler"); const w = int(0, 1); const sel = w ? "#bulk-watch" : "#bulk-unwatch"; if (await p.isDisabled(sel)) { await p.keyboard.press("Escape"); return "bulk (nothing to mark)"; } await p.click(sel); return `bulk ${w ? "watch" : "unwatch"} ${a}-${c}`; },
    rate: async () => { await closeAll(); const n = int(1, TOTAL); await p.evaluate((k) => document.querySelector(`#ep-${k} .ep-info`).click(), n); const v = int(1, 5); await p.click(`#ep-sheet-stars .star[data-v="${v}"]`); if (int(0, 2) === 0) await p.click(`#ep-sheet-state [data-state="${pick(["none", "watched", "skipped"])}"]`); if (int(0, 3) === 0) await p.click("#ep-sheet-fav"); await p.keyboard.press("Escape"); return `rate ${n} ${v}`; },
    rateBar: async () => {
      const open = await p.evaluate(() => [...document.querySelectorAll("dialog[open]")].map((d) => d.id).join(","));
      if (!(await p.isVisible("#rate-prompt"))) return "rate bar (none)";
      try { await p.click(`#rate-stars .star[data-v="${int(1, 5)}"]`, { timeout: 3000 }); return "rate bar"; }
      catch (e) { // why couldn't it be tapped?
        const why = await p.evaluate(() => ({ hidden: document.getElementById("rate-prompt").hidden, top: (() => { const r = document.querySelector("#rate-stars .star").getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el ? (el.id || el.className || el.tagName) : null; })(), dialogs: [...document.querySelectorAll("dialog[open]")].map((d) => d.id).join(",") }));
        if (why.hidden) return "rate bar (faded out on its own)";
        if (why.dialogs) return "rate bar (behind " + why.dialogs + ")"; // e.g. the arc-complete celebration
        throw new Error("rate bar not tappable: " + JSON.stringify(why) + " dialogs before: " + open);
      }
    },
    arc: async () => { await closeAll(); const i = int(0, 31); const vis = await p.isVisible(`#arc-${i} .arc-head`); if (vis) await p.click(`#arc-${i} .arc-head`); return "arc " + i + (vis ? "" : " (hidden)"); },
    guideJump: async () => { await closeAll(); await p.click("#menu-open"); await p.click("#menu-guide"); const n = int(1, TOTAL); await p.click(`#guide-map .cell[data-n="${n}"]`); return "map jump " + n; },
    reset: async () => { if (int(0, 4)) return "reset (skipped)"; await closeAll(); await p.click("#menu-open"); await p.click("#reset-button"); if (await p.isVisible("#reset-yes")) await p.click("#reset-yes"); else await p.click("#reset-cancel"); return "reset"; },
    reload: async () => { if (int(0, 5)) return "reload (skipped)"; await p.reload(); await p.waitForFunction(() => document.documentElement.classList.contains("ready")); return "reload"; },
    note: async () => { await closeAll(); const n = int(1, TOTAL); await p.evaluate((k) => document.querySelector(`#ep-${k} .ep-info`).click(), n); const e = pick(["🔥", "😭", "😂", "😮", "😡", "💤"]); await p.click(`#ep-sheet-reactions [data-e="${e}"]`); if (int(0, 1)) await p.fill("#ep-sheet-note", pick(["", "wow", "so good <b>bold</b>", "a".repeat(400)])); await p.keyboard.press("Escape"); return `note ${n} ${e}`; },
    calendar: async () => { await closeAll(); if (await p.isVisible("#streak-chip") && int(0, 1)) await p.click("#streak-chip"); else { await p.click("#menu-open"); await p.click("#menu-calendar"); } const cells = await p.locator("#cal-grid .cal-cell[data-day]").count(); if (cells) await p.locator("#cal-grid .cal-cell[data-day]").nth(int(0, cells - 1)).click(); await p.keyboard.press("Escape"); return "calendar"; },
    plan: async () => { await closeAll(); await p.click("#plan-open"); const m = pick([30, 45, 60, 90, 120, 180]); await p.click(`#plan-times [data-min="${m}"]`); if (int(0, 1) && await p.isVisible("#plan-done")) { await p.click("#plan-done"); await p.waitForTimeout(50); return "plan " + m + " marked"; } await p.keyboard.press("Escape"); return "plan " + m; },
    rankSheet: async () => { await closeAll(); if (int(0, 1)) await p.click("#rank-chip"); else { await p.click("#menu-open"); await p.click("#menu-rank"); } await p.keyboard.press("Escape"); return "rank sheet"; },
    songs: async () => { await closeAll(); await p.click("#menu-open"); await p.click("#menu-songs"); if (int(0, 1)) { const k = pick(["op", "ed"]); const c = await p.locator(`#${k}-list .song-main`).count(); await p.locator(`#${k}-list .song-main`).nth(int(0, c - 1)).click(); return "song jump"; } await p.keyboard.press("Escape"); return "songs"; },
    theme: async () => { await closeAll(); await p.click("#menu-open"); await p.click("#menu-theme"); const t = pick(["naruto", "akatsuki", "sharingan", "sand", "hyuga"]); await p.click(`#theme-list [data-theme-preview="${t}"]`); await p.keyboard.press("Escape"); return "theme " + t; },
    shareImage: async () => { await closeAll(); const how = int(0, 2); if (how === 0) { await p.click("#menu-open"); await p.click("#menu-wrapped"); await p.click("#wrapped-image"); } else { await p.click("#rank-chip"); if (how === 1 || !(await p.locator("#award-grid button.award").count())) await p.click("#rank-share"); else await p.locator("#award-grid button.award").first().click(); } await p.waitForFunction(() => document.getElementById("share-sheet").open, null, { timeout: 3000 }); await p.keyboard.press("Escape"); return "share image " + how; },
    switchShow: async () => {
      await closeAll();
      const to = (await p.getAttribute("html", "data-show")) === "shippuden" ? "naruto" : "shippuden";
      await Promise.all([p.waitForNavigation(), p.click(`#show-switch [data-series="${to}"]`)]);
      await p.waitForFunction(() => document.documentElement.classList.contains("ready"));
      TOTAL = to === "shippuden" ? 500 : 220;
      return "switch to " + to;
    },
    wrapped: async () => { await closeAll(); await p.click("#menu-open"); await p.click(pick(["#menu-wrapped", "#menu-top"])); await p.keyboard.press("Escape"); return "wrapped/top"; },
  };
  const names = Object.keys(actions);
  const weights = { tickRandom: 6, deckWatch: 5, deckSkip: 2, undo: 3, filter: 2, search: 2, menuSwitch: 2, bulk: 2, rate: 3, rateBar: 2, arc: 2, guideJump: 1, reset: 1, reload: 1, wrapped: 1, note: 2, calendar: 1, plan: 1, rankSheet: 1, songs: 1, theme: 1, shareImage: 1, switchShow: 1 };
  const bag = names.flatMap((n) => Array(weights[n]).fill(n));
  for (let i = 0; i < STEPS; i++) {
    const name = pick(bag);
    let what;
    try { what = await actions[name](); } catch (e) { what = name + " FAILED: " + e.message.replace(/\x1b\[[0-9;]*m/g, "").split("\n").slice(0, 14).join(" / "); problems.push(`step ${i}: action error ${what}`); }
    log.push(what);
    await p.waitForTimeout(30);
    // let any card flight finish before checking the card
    await p.waitForFunction(() => !document.querySelector("#deck-card.fly-right, #deck-card.fly-left"), null, { timeout: 2000 }).catch(() => {});
    const bad = await invariants();
    if (bad.length) { problems.push(`step ${i} after [${log.slice(-3).join(" → ")}]: ${bad.slice(0, 4).join("; ")}`); if (problems.length > 8) break; }
  }
  console.log(`seed ${SEED}: ${STEPS} steps, ${problems.length} problem(s), ${errors.length} JS error(s)`);
  process.exitCode = problems.length || errors.length ? 1 : 0;
  problems.slice(0, 8).forEach((x) => console.log("  -", x));
  [...new Set(errors)].slice(0, 5).forEach((x) => console.log("  !", x));
  await b.close();
})();
