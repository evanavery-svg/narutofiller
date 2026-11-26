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
  { name: "Naruto", file: "episodes.js", episodes: "EPISODES", songs: "SONGS", total: 220 },
  { name: "Naruto Shippūden", file: "shippuden.js", episodes: "SHIPPUDEN_EPISODES", songs: "SHIPPUDEN_SONGS", total: 500 }
];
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

  const counts = Object.fromEntries(TYPES.map((t) => [t, eps.filter((e) => e.type === t).length]));
  console.log(`${show.name} (data/${show.file})`);
  console.log(`  Episodes: ${eps.length}`);
  for (const t of TYPES) console.log(`    ${t.padEnd(12)} ${counts[t]}`);
  const arcs = new Set(eps.map((e) => e.arc));
  console.log(`  Arcs: ${arcs.size} (${eps.filter((e) => e.arc === "Standalone").length} standalone episodes)`);
  console.log(`  Songs: ${ctx.SONGS.op.length} openings, ${ctx.SONGS.ed.length} endings\n`);
}

if (errors.length) {
  console.error("FAILED:\n  " + errors.join("\n  "));
  process.exit(1);
}
console.log("OK: Naruto has 220 episodes and Shippūden 500, each numbered in order with no gaps or duplicates.");
