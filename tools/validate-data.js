#!/usr/bin/env node
// Sanity-checks both data files: data/episodes.js (Naruto, 220 episodes) and data/shippuden.js
// (Naruto Shippūden, 500 episodes). For each: every episode numbered in order with no gaps or
// duplicates, valid types, an arc, a description, and theme songs that cover every episode.
// Prints a count per type.
// Usage: node tools/validate-data.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SHOWS = [
  { id: "naruto", name: "Naruto", file: "episodes.js", episodes: "EPISODES", songs: "SONGS", total: 220 },
  { id: "shippuden", name: "Naruto Shippūden", file: "shippuden.js", episodes: "SHIPPUDEN_EPISODES", songs: "SHIPPUDEN_SONGS", total: 500 }
];
// data/extras.js: must-watch episodes, jutsu cards and quizzes for both shows
const extrasCtx = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "data", "extras.js"), "utf8") + "\nthis.EXTRAS = EXTRAS;", extrasCtx);
const TYPES = ["canon", "mixed", "filler", "anime-canon"];
const errors = [];

for (const show of SHOWS) {
  const src = fs.readFileSync(path.join(__dirname, "..", "data", show.file), "utf8");
  const ctx = {};
  vm.runInNewContext(src + `\nthis.EPISODES = ${show.episodes}; this.SONGS = ${show.songs};`, ctx);
  const eps = ctx.EPISODES, total = show.total;
  const err = (msg) => errors.push(`${show.name}: ${msg}`);

  if (eps.length !== total) err(`expected ${total} episodes, found ${eps.length}`);
  const seen = new Set();
  eps.forEach((e, i) => {
    if (!Number.isInteger(e.number) || e.number < 1 || e.number > total) err(`bad number at index ${i}: ${e.number}`);
    if (seen.has(e.number)) err(`duplicate episode ${e.number}`);
    seen.add(e.number);
    if (e.number !== i + 1) err(`out of order at index ${i}: ${e.number}`);
    if (!TYPES.includes(e.type)) err(`episode ${e.number}: invalid type "${e.type}"`);
    if (typeof e.title !== "string" || !e.title.trim()) err(`episode ${e.number}: missing title`);
    if (typeof e.arc !== "string" || !e.arc.trim()) err(`episode ${e.number}: missing arc`);
    if (e.chapters !== undefined && !/^\d+(, \d+)*$/.test(e.chapters)) err(`episode ${e.number}: chapters should look like "12, 13"`);
    if (typeof e.desc !== "string" || e.desc.trim().length < 40) err(`episode ${e.number}: missing description`);
    else if (e.desc.length > 180) err(`episode ${e.number}: description longer than 180 characters`);
  });
  for (let n = 1; n <= total; n++) if (!seen.has(n)) err(`missing episode ${n}`);

  // Theme songs: each list covers every episode in order, with no gaps or overlaps
  for (const kind of ["op", "ed"]) {
    let next = 1;
    (ctx.SONGS[kind] || []).forEach((s, i) => {
      if (s[0] !== next) err(`${kind} ${i + 1} starts at ${s[0]}, expected ${next}`);
      if (!(s[1] >= s[0]) || !s[2] || !s[4]) err(`${kind} ${i + 1}: bad entry`);
      next = s[1] + 1;
    });
    if (next !== total + 1) err(`${kind} songs end at ${next - 1}, expected ${total}`);
  }

  // Extras: must-watch episodes exist; one card per main story arc (that exists and has canon), in story order, with three
  // well-formed questions whose choices are all different
  const extra = extrasCtx.EXTRAS[show.id];
  if (!extra) err("no extras in data/extras.js");
  else {
    Object.keys(extra.mustWatch).forEach((k) => {
      const n = Number(k);
      if (!(n >= 1 && n <= total)) err(`must-watch episode ${k} doesn't exist`);
      if (typeof extra.mustWatch[k] !== "string" || extra.mustWatch[k].length < 20 || extra.mustWatch[k].length > 120) err(`must-watch ${k}: reason should be 20–120 characters`);
    });
    let lastStart = 0;
    const ids = new Set();
    extra.cards.forEach((c, i) => {
      const where = `card ${i + 1} (${c.jutsu})`;
      const parts = eps.filter((e) => e.arc === c.arc);
      if (!parts.length) err(`${where}: no arc named "${c.arc}"`);
      else {
        if (parts[0].number < lastStart) err(`${where}: out of story order`);
        lastStart = parts[0].number;
        if (parts.every((e) => e.type === "filler")) err(`${where}: "${c.arc}" is all filler`);
      }
      if (ids.has(c.arc)) err(`${where}: a second card for "${c.arc}"`);
      ids.add(c.arc);
      for (const f of ["jutsu", "jp", "user", "icon", "desc"]) if (typeof c[f] !== "string" || !c[f].trim()) err(`${where}: missing ${f}`);
      if (!Array.isArray(c.colors) || c.colors.length !== 2 || !c.colors.every((x) => /^#[0-9a-f]{6}$/i.test(x))) err(`${where}: colors should be two #rrggbb values`);
      if (!Array.isArray(c.quiz) || c.quiz.length !== 3) err(`${where}: needs three quiz questions`);
      else c.quiz.forEach((q, k) => {
        if (!Array.isArray(q) || q.length !== 4 || !q.every((x) => typeof x === "string" && x.trim())) err(`${where}: question ${k + 1} needs a question and three answers`);
        else if (new Set(q.slice(1)).size !== 3) err(`${where}: question ${k + 1} repeats an answer`);
        else if (!q[0].endsWith("?")) err(`${where}: question ${k + 1} should end with "?"`);
      });
    });
  }

  const counts = Object.fromEntries(TYPES.map((t) => [t, eps.filter((e) => e.type === t).length]));
  console.log(`${show.name} (data/${show.file})`);
  console.log(`  Episodes: ${eps.length}`);
  for (const t of TYPES) console.log(`    ${t.padEnd(12)} ${counts[t]}`);
  const arcs = new Set(eps.map((e) => e.arc));
  console.log(`  Arcs: ${arcs.size} (${eps.filter((e) => e.arc === "Standalone").length} standalone episodes)`);
  console.log(`  Songs: ${ctx.SONGS.op.length} openings, ${ctx.SONGS.ed.length} endings`);
  if (extra) console.log(`  Extras: ${Object.keys(extra.mustWatch).length} must-watch episodes, ${extra.cards.length} jutsu cards with ${extra.cards.length * 3} quiz questions\n`);
}

if (errors.length) {
  console.error("FAILED:\n  " + errors.join("\n  "));
  process.exit(1);
}
console.log("OK: Naruto has 220 episodes and Shippūden 500, each numbered in order with no gaps or duplicates.");
