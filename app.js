/* Naruto Filler Guide — vanilla JS, no dependencies.
 * Expects EPISODES/SONGS (data/episodes.js) and SHIPPUDEN_EPISODES/SHIPPUDEN_SONGS (data/shippuden.js),
 * and EXTRAS (data/extras.js: must-watch episodes, jutsu cards and quizzes; optional).
 * One show is shown at a time: switching shows saves the choice and reloads the page.
 */
(function (NARUTO_EPISODES, NARUTO_SONGS, SHIP_EPISODES, SHIP_SONGS, ALL_EXTRAS) {
  "use strict";

  // ---------- Which show ----------
  // Each show keeps its own progress, ratings, notes and favorites (its own storage keys and
  // its own fields on a shared list). Your name, settings, badges and shared list are shared.
  var SHOW_KEY = "naruto-filler:show:v1";
  var SHOWS = {
    naruto: { id: "naruto", name: "Naruto", short: "Naruto", episodes: NARUTO_EPISODES, songs: NARUTO_SONGS,
      store: "naruto-filler:", progressKey: "p", detailsKey: "", lastKey: "last", badgePrefix: "" },
    shippuden: { id: "shippuden", name: "Naruto Shippūden", short: "Shippūden", episodes: SHIP_EPISODES, songs: SHIP_SONGS,
      store: "naruto-filler:shippuden:", progressKey: "sp", detailsKey: "sh", lastKey: "lastShippuden", badgePrefix: "s-" }
  };
  if (!SHIP_EPISODES) delete SHOWS.shippuden; // data file missing: Naruto only
  var SHOW = (function () {
    var s = null;
    try { s = window.localStorage.getItem(SHOW_KEY); } catch (e) { /* private mode */ }
    return SHOWS[s] ? s : "naruto";
  })();
  var CUR = SHOWS[SHOW];
  var OTHER = SHOWS[SHOW === "naruto" ? "shippuden" : "naruto"] || null;
  var EPISODES = CUR.episodes, SONGS = CUR.songs;
  var EXTRA = (ALL_EXTRAS && ALL_EXTRAS[SHOW]) || { mustWatch: {}, cards: [] };
  /** Why fans call an episode a must-watch (or "" if it isn't one). */
  function mustWatch(n) { return (EXTRA.mustWatch && EXTRA.mustWatch[n]) || ""; }
  var LAST = CUR.lastKey; // profile[LAST]: your latest episode of this show
  var SHIPPUDEN = SHOW === "shippuden";
  document.documentElement.setAttribute("data-show", SHOW);

  // ---------- Constants ----------
  var TOTAL = EPISODES.length;
  var MINUTES_PER_EPISODE = 23;
  // The site shows just two categories. data/episodes.js keeps Anime Filler List's
  // finer types; "mixed" (and "anime-canon", of which there are none) count as canon,
  // because those episodes adapt the manga's story.
  var TYPES = [
    { id: "canon", label: "Canon", long: "Canon",
      desc: "Tells the manga's story, sometimes with a few anime-only scenes added. Watch these." },
    { id: "filler", label: "Filler", long: "Filler",
      desc: "Anime-only story that isn't in the manga. Safe to skip." }
  ];
  var TYPE_BY_ID = {};
  TYPES.forEach(function (t) { TYPE_BY_ID[t.id] = t; });
  function kindOf(ep) { return ep.type === "filler" ? "filler" : "canon"; }

  /** Storage keys for one show's own data (Naruto keeps the original key names). */
  function showStorage(show) {
    var p = show.store;
    return {
      watched: p + "watched:v1",
      changed: p + "changed:v1",     // { episodeNumber: last-change time in ms }
      skipped: p + "skipped:v1",     // episodes skipped from the up-next deck
      ratings: p + "ratings:v1",     // { episodeNumber: 1–5 stars } (yours)
      favorites: p + "favorites:v1", // [episodeNumber] (yours)
      notes: p + "notes:v1"          // { episodeNumber: { e: reaction emoji, x: note text } } (yours)
    };
  }
  var STORAGE = Object.assign(showStorage(CUR), {
    prefs: "naruto-filler:prefs:v1",
    profile: "naruto-filler:profile:v1", // { id, name, asked, badges, cards, quiz, headband, last: { n, at }, lastShippuden: { n, at } }
    room: "naruto-filler:room:v1"        // shared list code, if any (one list for both shows)
  });

  // ---------- Storage (fails soft, e.g. in private mode) ----------
  function load(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
  }

  // ---------- State ----------
  function loadNumbers(key) {
    return new Set((load(key, []) || []).filter(function (n) {
      return Number.isInteger(n) && n >= 1 && n <= TOTAL;
    }));
  }
  var watched = loadNumbers(STORAGE.watched);
  var skipped = loadNumbers(STORAGE.skipped); // "not watching this one" (a skipped episode is never also watched)
  var defaultPrefs = {
    show: "all",          // "all" | "canon" | "filler"
    hideWatched: false,
    skipFillerNext: true,
    together: false,      // "We watch together": your marks count for everyone on the shared list
    shield: false,        // spoiler shield: blur titles of episodes you haven't watched
    splash: true,         // startup animation
    arcOpen: {}           // arc sections you opened/closed yourself ("name@firstEpisode": true/false)
  };
  var storedPrefs = load(STORAGE.prefs, {}) || {};
  var prefs = Object.assign({}, defaultPrefs, storedPrefs);
  if (!storedPrefs.show && Array.isArray(storedPrefs.types)) { // older versions: toggle buttons per type
    var hasCanon = storedPrefs.types.indexOf("canon") !== -1, hasFiller = storedPrefs.types.indexOf("filler") !== -1;
    prefs.show = hasCanon && !hasFiller ? "canon" : hasFiller && !hasCanon ? "filler" : "all";
  }
  delete prefs.types;
  delete prefs.tab; // older versions had tabs
  if (["all", "canon", "filler"].indexOf(prefs.show) === -1) prefs.show = "all";
  function showsKind(kind) { return prefs.show === "all" || prefs.show === kind; }
  var query = "";

  function savePrefs() {
    save(STORAGE.prefs, prefs);
  }
  function sorted(set) { return Array.from(set).sort(function (a, b) { return a - b; }); }
  function saveWatched() {
    save(STORAGE.watched, sorted(watched));
    save(STORAGE.skipped, sorted(skipped));
    save(STORAGE.changed, changedAt);
  }
  /** Sets one episode's state: "watched", "skipped" or "none". */
  function setState(n, state) {
    if (state === "watched") watched.add(n); else watched.delete(n);
    if (state === "skipped") skipped.add(n); else skipped.delete(n);
  }
  function stateOf(n) { return watched.has(n) ? "watched" : skipped.has(n) ? "skipped" : "none"; }
  function entryOf(n, t) { return { w: watched.has(n), s: skipped.has(n), t: t }; }

  // ---------- You: name, star ratings, favorites ----------
  function randomId(len) {
    var abc = "abcdefghijklmnopqrstuvwxyz0123456789", bytes = new Uint8Array(len), out = "";
    window.crypto.getRandomValues(bytes);
    for (var i = 0; i < len; i++) out += abc[bytes[i] % abc.length];
    return out;
  }
  var profile = load(STORAGE.profile, null) || {};
  if (!/^[a-z0-9]{12}$/.test(profile.id || "")) profile.id = randomId(12);
  if (typeof profile.name !== "string") profile.name = "";
  if (!profile.badges || typeof profile.badges !== "object" || Array.isArray(profile.badges)) profile.badges = {}; // { badgeId: time earned }
  if (!profile.cards || typeof profile.cards !== "object" || Array.isArray(profile.cards)) profile.cards = {}; // { cardId: time unlocked }
  if (!profile.quiz || typeof profile.quiz !== "object" || Array.isArray(profile.quiz)) profile.quiz = {}; // { cardId: best score of 3 }
  save(STORAGE.profile, profile);
  function saveProfile() { save(STORAGE.profile, profile); pushMember(); }

  var ratings = (function () {
    var raw = load(STORAGE.ratings, {}) || {}, out = {};
    Object.keys(raw).forEach(function (k) {
      var n = Number(k), r = raw[k];
      if (n >= 1 && n <= TOTAL && Number.isInteger(r) && r >= 1 && r <= 5) out[n] = r;
    });
    return out;
  })();
  var favorites = loadNumbers(STORAGE.favorites);
  function savePersonal() {
    save(STORAGE.ratings, ratings);
    save(STORAGE.favorites, sorted(favorites));
    pushMember();
  }
  function setRating(n, stars) {
    if (stars) ratings[n] = stars; else delete ratings[n];
    savePersonal();
    refreshPersonal(n);
  }
  function toggleFavorite(n) {
    if (favorites.has(n)) favorites.delete(n); else favorites.add(n);
    savePersonal();
    refreshPersonal(n);
  }
  // ---------- Notes & reactions (yours; partners' arrive with the shared list) ----------
  var REACTIONS = [["🔥", "Hype"], ["😭", "Sad"], ["😂", "Funny"], ["😮", "Shocked"], ["😡", "Angry"], ["💤", "Boring"]];
  var REACTION_SET = REACTIONS.map(function (r) { return r[0]; });
  var NOTE_MAX = 280;
  /** Keeps only valid entries: a known reaction and/or some text. */
  function cleanNotes(raw) {
    var out = {};
    if (!raw || typeof raw !== "object") return out;
    Object.keys(raw).forEach(function (k) {
      var n = Number(k), v = raw[k];
      if (!(Number.isInteger(n) && n >= 1 && n <= TOTAL) || !v || typeof v !== "object") return;
      var e = REACTION_SET.indexOf(v.e) !== -1 ? v.e : "";
      var x = typeof v.x === "string" ? v.x.slice(0, NOTE_MAX) : "";
      if (!x.trim()) x = "";
      if (e || x) { out[n] = {}; if (e) out[n].e = e; if (x) out[n].x = x; }
    });
    return out;
  }
  var notes = cleanNotes(load(STORAGE.notes, {}));
  function setNote(n, patch) {
    var cur = cleanNotes((function () { var o = {}; o[n] = Object.assign({}, notes[n] || {}, patch); return o; })())[n];
    if (cur) notes[n] = cur; else delete notes[n];
    save(STORAGE.notes, notes);
    pushMember();
    if (rows.length === TOTAL) syncRow(n - 1);
    if ($("top-sheet").open) renderTop();
    if (badgesReady) checkBadges();
  }

  /** Remembers the last episode you yourself marked watched (shown to your partner). */
  function noteWatched(n) {
    profile[LAST] = { n: n, at: Date.now() };
    saveProfile();
    copyNinja(n);
  }

  /** Your pace: episodes marked one at a time in the last two weeks (bulk marks share
   *  one timestamp, so groups of 3+ identical times are left out). */
  function paceInfo() {
    var DAY = 864e5, now = Date.now(), byTime = {};
    watched.forEach(function (n) {
      var t = changedAt[n];
      if (t && now - t < 14 * DAY) (byTime[t] = byTime[t] || []).push(n);
    });
    var times = [];
    Object.keys(byTime).forEach(function (t) { if (byTime[t].length < 3) byTime[t].forEach(function () { times.push(Number(t)); }); });
    if (times.length < 2) return null;
    var days = Math.min(14, Math.max(3, (now - Math.min.apply(null, times)) / DAY));
    var perDay = times.length / days;
    var remaining = upcoming(TOTAL).length;
    if (!remaining) return null;
    return { perDay: perDay, remaining: remaining, finish: new Date(now + Math.ceil(remaining / perDay) * DAY) };
  }
  function formatHM(minutes) {
    var h = Math.floor(minutes / 60), m = minutes % 60;
    return h ? h + "h" + (m ? " " + m + "m" : "") : m + "m";
  }
  /** Date formatting with reusable formatters (making one per call is slow on phones). */
  var formatters = {};
  function fmtDate(d, opts) {
    var key = JSON.stringify(opts);
    if (!formatters[key]) {
      try { formatters[key] = new Intl.DateTimeFormat(undefined, opts); } catch (e) { formatters[key] = { format: function (x) { return x.toDateString(); } }; }
    }
    return formatters[key].format(d);
  }
  function formatDate(d) {
    return fmtDate(d, d.getFullYear() !== new Date().getFullYear() ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });
  }
  function timeAgo(at) {
    var m = Math.round((Date.now() - at) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    var h = Math.round(m / 60);
    if (h < 24) return h + "h ago";
    var d = Math.round(h / 24);
    return d === 1 ? "yesterday" : d + " days ago";
  }

  // When each episode was last ticked/unticked on this device (or by a shared-list
  // partner). Used to merge shared lists: the most recent change to an episode wins.
  var changedAt = (function () {
    var raw = load(STORAGE.changed, {}) || {};
    var out = {};
    Object.keys(raw).forEach(function (k) {
      var n = Number(k);
      if (Number.isInteger(n) && n >= 1 && n <= TOTAL && typeof raw[k] === "number") out[n] = raw[k];
    });
    return out;
  })();
  var lastStamp = 0;
  Object.keys(changedAt).forEach(function (k) { lastStamp = Math.max(lastStamp, changedAt[k]); });
  function stamp() { // strictly increasing on this device
    lastStamp = Math.max(Date.now(), lastStamp + 1);
    return lastStamp;
  }

  /** Records local changes and sends them to the shared list (if any). */
  function recordChanges(numbers, timeOf) {
    var t = stamp();
    var entries = {};
    numbers.forEach(function (n) {
      var when = (timeOf && timeOf(n)) || t;
      changedAt[n] = when;
      entries[n] = entryOf(n, when);
    });
    saveWatched();
    if (sync.controller) {
      sync.controller.push(entries);
      if (prefs.together) markForOthers(entries);
    }
  }

  // ---------- Helpers ----------
  var $ = function (id) { return document.getElementById(id); };

  function normalize(s) {
    return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  }

  /** Collapse sorted episode numbers into ranges: [[1,25],[27,96],...] */
  function toRanges(numbers) {
    var ranges = [];
    numbers.forEach(function (n) {
      var last = ranges[ranges.length - 1];
      if (last && n === last[1] + 1) last[1] = n;
      else ranges.push([n, n]);
    });
    return ranges;
  }
  function rangeLabel(r) { return r[0] === r[1] ? String(r[0]) : r[0] + "–" + r[1]; }

  function formatDuration(minutes) {
    var h = Math.floor(minutes / 60);
    var m = minutes % 60;
    if (!h) return m + " min";
    return h + " h" + (m ? " " + m + " min" : "");
  }

  var toastTimer;
  /** Shows a short message; optionally with an action button such as "Undo". */
  function toast(msg, actionLabel, action) {
    var el = $("toast");
    el.textContent = "";
    var text = document.createElement("span");
    text.textContent = msg;
    el.appendChild(text);
    if (actionLabel) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action";
      btn.textContent = actionLabel;
      btn.addEventListener("click", function () { el.hidden = true; if (actionLabel === "Undo") izanagi(); action(); });
      el.appendChild(btn);
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, actionLabel ? 6000 : 2600);
  }

  // Precomputed search text per episode
  var searchIndex = EPISODES.map(function (ep) { return normalize(ep.title + " \u0001 " + (ep.desc || "") + (mustWatch(ep.number) ? " \u0001 must-watch must watch" : "")); });

  // ---------- Build static UI ----------
  // "All / Canon / Filler" segmented control
  var SHOW_OPTIONS = [["all", "All"], ["canon", "Canon"], ["filler", "Filler"]];
  function buildFilters() {
    var wrap = $("filters");
    SHOW_OPTIONS.forEach(function (o, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "radio");
      btn.dataset.show = o[0];
      btn.textContent = o[1];
      btn.addEventListener("click", function () { setShow(o[0]); });
      btn.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        var next = SHOW_OPTIONS[(idx + (e.key === "ArrowRight" ? 1 : SHOW_OPTIONS.length - 1)) % SHOW_OPTIONS.length][0];
        setShow(next);
        wrap.querySelector('[data-show="' + next + '"]').focus();
        e.preventDefault();
      });
      wrap.appendChild(btn);
    });
    syncShowButtons();
  }
  function syncShowButtons() {
    Array.prototype.forEach.call($("filters").children, function (b) {
      var on = b.dataset.show === prefs.show;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    syncSegment($("filters"));
  }
  /** Moves a segmented control's sliding thumb to the selected option. */
  function syncSegment(el) {
    var kids = Array.prototype.slice.call(el.children);
    var i = kids.findIndex(function (b) { return b.getAttribute("aria-checked") === "true"; });
    el.classList.add("slide");
    el.style.setProperty("--n", kids.length);
    el.style.setProperty("--i", Math.max(0, i));
  }
  function setShow(value) {
    var before = rowsOnScreen();
    prefs.show = value;
    savePrefs();
    syncShowButtons();
    applyFilters();
    cloneFilter(before);
  }

  var rows = []; // index-aligned with EPISODES
  var CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  // Consecutive episodes with the same arc form one section of the list
  var arcs = []; // { id, name, kind, start, end, numbers, el, list, head, progress }
  EPISODES.forEach(function (ep) {
    var last = arcs[arcs.length - 1];
    if (last && last.name === ep.arc) { last.end = ep.number; last.numbers.push(ep.number); return; }
    arcs.push({ id: "arc-" + arcs.length, name: ep.arc, start: ep.number, end: ep.number, numbers: [ep.number] });
  });
  arcs.forEach(function (a) {
    var filler = a.numbers.filter(function (n) { return kindOf(EPISODES[n - 1]) === "filler"; }).length;
    a.kind = filler * 2 > a.numbers.length ? "filler" : "canon";
  });
  var arcOf = []; // episode index -> arc
  arcs.forEach(function (a) { a.numbers.forEach(function (n) { arcOf[n - 1] = a; }); });

  var INFO_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.4"/></svg>';
  var STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.3l2.6 5.5 6 .7-4.4 4.1 1.1 6L12 16.7l-5.3 2.9 1.1-6L3.4 9.5l6-.7z"/></svg>';
  var NOTE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.6 3.8c-.5.4-1.4.1-1.4-.6z"/></svg>';
  var HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9-9.3C2 7.6 4.3 4.7 7.4 4.7c1.9 0 3.5 1.1 4.6 2.6 1.1-1.5 2.7-2.6 4.6-2.6 3.1 0 5.4 2.9 4.4 6.3-1.4 4.7-9 9.3-9 9.3z"/></svg>';
  var CHEVRON_SVG = '<svg class="arc-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';

  function buildRow(ep) {
    var kind = kindOf(ep);
    var li = document.createElement("li");
    li.className = "episode";
    li.id = "ep-" + ep.number;
    li.dataset.type = kind;

    // The whole row is one <label>, so tapping the number or title ticks it too
    var row = document.createElement("label");
    row.className = "ep-row";
    var check = document.createElement("span");
    check.className = "ep-check";
    var input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.number = ep.number;
    input.setAttribute("aria-label", "Watched episode " + ep.number + ": " + ep.title);
    var box = document.createElement("span");
    box.className = "box";
    box.innerHTML = CHECK_SVG;
    check.appendChild(input);
    check.appendChild(box);

    var num = document.createElement("span");
    num.className = "ep-number";
    num.textContent = ep.number;

    var main = document.createElement("span");
    main.className = "ep-main";
    var title = document.createElement("span");
    title.className = "ep-title";
    title.textContent = ep.title;
    main.appendChild(title);
    var tags = document.createElement("span");
    tags.className = "ep-tags";
    if (mustWatch(ep.number)) { // a gold tag; why is in the details, once you've seen it
      li.classList.add("must");
      var must = document.createElement("span");
      must.className = "must-badge";
      must.textContent = "Must-watch";
      tags.appendChild(must);
    }
    if (kind === "filler") {
      var badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = "Filler";
      tags.appendChild(badge);
    }
    if (tags.firstChild) main.appendChild(tags);

    var meta = document.createElement("span");
    meta.className = "ep-meta";
    var who = document.createElement("span");
    who.className = "ep-who";
    who.hidden = true;

    row.appendChild(check);
    row.appendChild(num);
    row.appendChild(main);
    row.appendChild(who);
    row.appendChild(meta);
    li.appendChild(row);

    var info = document.createElement("button");
    info.type = "button";
    info.className = "ep-info";
    info.dataset.n = ep.number;
    info.setAttribute("aria-label", "Details for episode " + ep.number);
    info.innerHTML = INFO_SVG;
    li.appendChild(info);

    rows.push({ li: li, input: input, meta: meta, who: who });
    return li;
  }

  function buildList() {
    var container = $("episode-list");
    var frag = document.createDocumentFragment();
    arcs.forEach(function (a) {
      var section = document.createElement("section");
      section.className = "arc card";
      section.id = a.id;
      section.dataset.kind = a.kind;

      var head = document.createElement("button");
      head.type = "button";
      head.className = "arc-head";
      head.setAttribute("aria-controls", a.id + "-list");
      var dot = document.createElement("span");
      dot.className = "arc-dot";
      dot.setAttribute("aria-hidden", "true");
      var text = document.createElement("span");
      text.className = "arc-text";
      var name = document.createElement("span");
      name.className = "arc-name";
      name.textContent = a.name;
      var meta = document.createElement("span");
      meta.className = "arc-meta";
      meta.textContent = (a.start === a.end ? "Episode " + a.start : "Episodes " + a.start + "–" + a.end) +
        " · " + (a.kind === "filler" ? "Filler" : "Canon");
      text.appendChild(name);
      text.appendChild(meta);
      var progress = document.createElement("span");
      progress.className = "arc-progress";
      head.appendChild(dot);
      head.appendChild(text);
      var seal = document.createElement("span"); // 完 ("complete"), stamped on when the arc is finished
      seal.className = "arc-seal";
      seal.setAttribute("aria-hidden", "true");
      seal.textContent = "完";
      head.appendChild(seal);
      head.appendChild(progress);
      head.insertAdjacentHTML("beforeend", CHEVRON_SVG);
      head.addEventListener("click", function () { setArcOpen(a, !isArcOpen(a)); });

      var list = document.createElement("ol");
      list.className = "arc-episodes";
      list.id = a.id + "-list";
      a.numbers.forEach(function (n) { list.appendChild(buildRow(EPISODES[n - 1])); });

      section.appendChild(head);
      section.appendChild(list);
      frag.appendChild(section);
      a.el = section; a.head = head; a.list = list; a.progress = progress; a.meta = meta; a.metaBase = meta.textContent;
    });
    container.appendChild(frag);

    container.addEventListener("click", function (e) {
      var info = e.target.closest && e.target.closest(".ep-info");
      if (info) openEpSheet(Number(info.dataset.n));
    });

    // One delegated listener for all checkboxes
    container.addEventListener("change", function (e) {
      var input = e.target;
      if (!input.matches('input[type="checkbox"]')) return;
      var n = Number(input.dataset.number);
      if (input.checked) buzz(8);
      withCelebration(function () {
        setState(n, input.checked ? "watched" : "none");
        recordChanges([n]);
        if (input.checked) noteWatched(n);
        updateArcProgress();
      });
      syncRow(n - 1);
      if (input.checked) pop(input.nextElementSibling);
      updateProgress();
      if (prefs.hideWatched) setTimeout(applyFilters, 450); // let the tick animation play first
    });
  }

  // Which arc sections are expanded. The arc you're up to opens by itself; finished ones fold
  // away. Once you open or close a section yourself, that choice is remembered.
  function arcKey(a) { return a.name + "@" + a.start; }
  /** The arc you're up to (the one with your next episode). */
  function currentArc() {
    var next = nextEpisode();
    return next ? arcOf[next.number - 1] : null;
  }
  function isArcOpen(a, cur) {
    var key = arcKey(a);
    if (Object.prototype.hasOwnProperty.call(prefs.arcOpen, key)) return prefs.arcOpen[key];
    return a === (cur === undefined ? currentArc() : cur);
  }
  function setArcOpen(a, open, instant) {
    prefs.arcOpen[arcKey(a)] = open;
    savePrefs();
    var animate = !instant && !reduceMotion() && !!a.list.animate;
    if (!open && animate && !a.list.hidden) { // fold: shrink, then hide
      a.el.classList.remove("is-open");
      a.head.setAttribute("aria-expanded", "false");
      a.list.style.overflow = "hidden";
      a.list.animate([{ height: a.list.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0 }],
        { duration: 240, easing: "cubic-bezier(.4, 0, .6, 1)" }).onfinish = function () {
        a.list.style.overflow = "";
        applyFilters();
      };
      return;
    }
    var wasHidden = a.list.hidden;
    applyFilters();
    if (open && animate && wasHidden && !a.list.hidden) { // unfold: grow to full height, rows slide in
      a.list.style.overflow = "hidden";
      a.list.classList.add("unfolding");
      a.list.animate([{ height: "0px", opacity: 0 }, { height: a.list.scrollHeight + "px", opacity: 1 }],
        { duration: 320, easing: "cubic-bezier(.2, .9, .3, 1)" }).onfinish = function () { a.list.style.overflow = ""; };
      setTimeout(function () { a.list.classList.remove("unfolding"); }, 600);
    }
  }

  /** (Re)starts a CSS animation that is tied to a class. */
  function replay(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  /** Shows a number counting up to its value. The element's real text is final at once (screen
   *  readers, tests); the digits you see come from data-shown (see ".counting" in styles.css).
   *  opts: from (default: the last value shown here, or 0), ms, delay, format. */
  function countUp(el, to, opts) {
    opts = opts || {};
    var fmt = opts.format || String;
    var from = opts.from != null ? opts.from : (el._countTo != null ? el._countTo : 0);
    var ms = opts.ms != null ? opts.ms : 800, delay = opts.delay || 0;
    if (el._countTo === to && el._countFrame && opts.from == null) return; // already counting to this
    el.textContent = fmt(to);
    el._countTo = to;
    if (el._countFrame) cancelAnimationFrame(el._countFrame);
    el._countFrame = 0;
    if (!ms || from === to || reduceMotion() || !window.requestAnimationFrame) {
      el.classList.remove("counting");
      el.removeAttribute("data-shown");
      return;
    }
    var start = 0;
    el.setAttribute("data-shown", fmt(from));
    el.classList.add("counting");
    el._countFrame = requestAnimationFrame(function frame(now) {
      if (!start) start = now + delay;
      var t = Math.min(1, Math.max(0, (now - start) / ms)), eased = 1 - Math.pow(1 - t, 3);
      el.setAttribute("data-shown", fmt(Math.round(from + (to - from) * eased)));
      if (t < 1) { el._countFrame = requestAnimationFrame(frame); return; }
      el._countFrame = 0;
      el.classList.remove("counting");
      el.removeAttribute("data-shown");
    });
  }
  /** The next countUp on these starts from zero (a sheet is opening). */
  function resetCounts(ids) { ids.forEach(function (id) { $(id)._countTo = null; }); }
  /** A few copies of an emoji float up from a button inside a sheet. */
  function floatEmoji(btn, emoji) {
    var dlg = btn.closest("dialog");
    if (reduceMotion() || !dlg || !btn.animate) return;
    var br = btn.getBoundingClientRect(), dr = dlg.getBoundingClientRect();
    for (var i = 0; i < 7; i++) (function (i) {
      var el = document.createElement("span");
      el.className = "float-emoji";
      el.textContent = emoji;
      el.setAttribute("aria-hidden", "true");
      el.style.left = (br.left - dr.left + dlg.scrollLeft + br.width / 2 - 13) + "px";
      el.style.top = (br.top - dr.top + dlg.scrollTop) + "px";
      dlg.appendChild(el);
      var dx = (Math.random() - 0.5) * 130, dy = -(80 + Math.random() * 120), rot = (Math.random() - 0.5) * 80, size = 0.7 + Math.random() * 0.9;
      var anim = el.animate([
        { transform: "translate(0, 0) scale(0.3)", opacity: 0 },
        { opacity: 1, offset: 0.15 },
        { transform: "translate(" + dx + "px, " + dy + "px) rotate(" + rot + "deg) scale(" + size + ")", opacity: 0 }
      ], { duration: 900 + Math.random() * 500, delay: i * 45, easing: "cubic-bezier(.2, .7, .3, 1)", fill: "both" });
      anim.onfinish = anim.oncancel = function () { el.remove(); };
    })(i);
  }
  function pop(el) { replay(el, "pop"); }

  // ---------- Jutsu effects (smoke, the substitution log, the kunai) ----------
  /** Where effects are drawn: inside an open sheet (so they show above it), or a fixed layer on the page. */
  function fxHost(el) {
    var dlg = el && el.closest && el.closest("dialog[open]");
    if (dlg) return dlg;
    var layer = $("fx-layer");
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "fx-layer";
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    return layer;
  }
  /** Puts el at a screen point (its center) inside host. */
  function placeAt(host, el, x, y, w, h) {
    var dx = 0, dy = 0;
    if (host.id !== "fx-layer") { var hr = host.getBoundingClientRect(); dx = host.scrollLeft - hr.left; dy = host.scrollTop - hr.top; }
    el.style.left = (x + dx - w / 2) + "px";
    el.style.top = (y + dy - h / 2) + "px";
    el.style.width = w + "px";
    el.style.height = h + "px";
    host.appendChild(el);
  }
  function fxDone(anim, el) { anim.onfinish = anim.oncancel = function () { el.remove(); }; }
  /** A puff of smoke at a screen point. opts: { count, size, spread, dark, delay } */
  function smokePuff(near, x, y, opts) {
    opts = opts || {};
    if (reduceMotion() || !document.body.animate) return;
    var host = fxHost(near), count = opts.count || 9, size = opts.size || 46, spread = opts.spread || 60;
    for (var i = 0; i < count; i++) {
      var el = document.createElement("span");
      el.className = "puff" + (opts.dark ? " dark" : "");
      var s = size * (0.6 + Math.random() * 0.7), a = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      var d = spread * (0.45 + Math.random() * 0.55);
      placeAt(host, el, x + (Math.random() - 0.5) * size * 0.4, y + (Math.random() - 0.5) * size * 0.4, s, s);
      fxDone(el.animate([
        { transform: "translate(0, 0) scale(0.25)", opacity: 0 },
        { opacity: 0.95, offset: 0.2 },
        { transform: "translate(" + (Math.cos(a) * d).toFixed(1) + "px, " + (Math.sin(a) * d - 14).toFixed(1) + "px) scale(" + (1.3 + Math.random() * 0.6).toFixed(2) + ")", opacity: 0 }
      ], { duration: 650 + Math.random() * 350, delay: (opts.delay || 0) + Math.random() * 60, easing: "cubic-bezier(.15, .7, .3, 1)", fill: "both" }), el);
    }
  }
  var LOG_SVG = '<svg viewBox="0 0 120 64" aria-hidden="true">' +
    '<defs><linearGradient id="log-bark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a86f3d"/><stop offset="0.55" stop-color="#7a4a22"/><stop offset="1" stop-color="#5a3415"/></linearGradient></defs>' +
    '<path d="M18 10h80v44H18z" fill="url(#log-bark)"/>' +
    '<path d="M30 18c14 2 30-2 52 1M28 32c20 3 38-3 60 1M34 45c16 1 28-2 46 0" fill="none" stroke="#4a2a10" stroke-width="2" stroke-linecap="round" opacity="0.55"/>' +
    '<path d="M58 10l6-8h7l-4 8" fill="#7a4a22"/>' +
    '<ellipse cx="18" cy="32" rx="12" ry="22" fill="#5a3415"/>' +
    '<ellipse cx="100" cy="32" rx="12" ry="22" fill="#e2b77c"/>' +
    '<ellipse cx="100" cy="32" rx="8" ry="15" fill="none" stroke="#b9854a" stroke-width="2"/>' +
    '<ellipse cx="100" cy="32" rx="4" ry="7.5" fill="none" stroke="#b9854a" stroke-width="2"/></svg>';
  /** Skip = the Substitution Jutsu: the card vanishes in smoke and a log is left in its place. */
  function substitution(card) {
    if (reduceMotion() || !document.body.animate) return;
    var r = card.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    smokePuff(card, x, y, { count: 14, size: 70, spread: Math.min(150, r.width / 2) });
    var host = fxHost(card), log = document.createElement("span");
    log.className = "sub-log";
    log.innerHTML = LOG_SVG;
    placeAt(host, log, x, y, 132, 70);
    fxDone(log.animate([
      { transform: "translateY(-30px) rotate(-14deg) scale(0.5)", opacity: 0 },
      { transform: "translateY(0) rotate(4deg) scale(1.05)", opacity: 1, offset: 0.28 },
      { transform: "translateY(-6px) rotate(-2deg) scale(1)", opacity: 1, offset: 0.4 },
      { transform: "translateY(0) rotate(0deg) scale(1)", opacity: 1, offset: 0.7 },
      { transform: "translateY(4px) rotate(0deg) scale(0.92)", opacity: 0 }
    ], { duration: 950, delay: 40, easing: "ease-out", fill: "both" }), log);
    smokePuff(card, x, y, { count: 7, size: 54, spread: 70, delay: 640 }); // and it poofs away too
  }
  /** Spoiler shield: "Release!" Smoke and the 解 seal, while the blur melts away. */
  function releaseJutsu(scope, at) {
    if (reduceMotion() || !document.body.animate) return;
    scope.classList.add("releasing");
    clearTimeout(scope._releaseTimer);
    scope._releaseTimer = setTimeout(function () { scope.classList.remove("releasing"); }, 800);
    var r = at.getBoundingClientRect(), x = r.left + Math.min(r.width, 280) / 2, y = r.top + r.height / 2;
    var inSheet = !!at.closest("dialog");
    smokePuff(at, x, y, { count: 10, size: 44, spread: 80, dark: inSheet });
    var host = fxHost(at), seal = document.createElement("span");
    seal.className = "kai-seal";
    seal.textContent = "解";
    placeAt(host, seal, x, y, 60, 60);
    fxDone(seal.animate([
      { transform: "scale(0.4) rotate(-20deg)", opacity: 0 },
      { transform: "scale(1.15) rotate(4deg)", opacity: 1, offset: 0.3 },
      { transform: "scale(1) rotate(0deg)", opacity: 1, offset: 0.55 },
      { transform: "scale(1.5) rotate(0deg)", opacity: 0 }
    ], { duration: 750, easing: "ease-out", fill: "both" }), seal);
  }
  var KUNAI_SVG = '<svg viewBox="0 0 80 22" aria-hidden="true">' +
    '<path d="M2 11 20 3.5 40 9v4L20 18.5z" fill="#c9cfd8"/><path d="M2 11 20 3.5 40 9H20z" fill="#eef1f5"/>' +
    '<path d="M40 8.5h26v5H40z" fill="#34343e" stroke="#a7adb7" stroke-width="0.9"/><path d="M43 8.5l3 5M49 8.5l3 5M55 8.5l3 5M61 8.5l3 5" stroke="#8a6a4a" stroke-width="1.6"/>' +
    '<circle cx="72" cy="11" r="5.2" fill="none" stroke="#c9cfd8" stroke-width="2.6"/></svg>';
  /** A kunai flies in from the right edge and sticks into the row. */
  function throwKunai(li) {
    if (reduceMotion() || !document.body.animate) return;
    var r = li.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return;
    var host = fxHost(null), k = document.createElement("span");
    k.className = "kunai";
    k.innerHTML = KUNAI_SVG;
    var tipX = r.right - 122, y = r.top + r.height / 2, from = window.innerWidth + 80 - tipX;
    placeAt(host, k, tipX + 54, y, 108, 30); // the tip sits at the left edge of the kunai
    var flight = k.animate([
      { transform: "translateX(" + from + "px) rotate(-8deg)", opacity: 1 },
      { transform: "translateX(0) rotate(0deg)", opacity: 1 }
    ], { duration: 230, easing: "cubic-bezier(.5, 0, 1, .6)", fill: "both" });
    flight.onfinish = function () {
      buzz(10);
      li.animate([{ transform: "translateX(0)" }, { transform: "translateX(-5px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }], { duration: 260, easing: "ease-out" });
      fxDone(k.animate([
        { transform: "translateX(0) rotate(0deg)", opacity: 1 },
        { transform: "translateX(-2px) rotate(3deg)", opacity: 1, offset: 0.08 },
        { transform: "translateX(0) rotate(-2deg)", opacity: 1, offset: 0.16 },
        { transform: "translateX(0) rotate(0deg)", opacity: 1, offset: 0.75 },
        { transform: "translateX(0) rotate(0deg)", opacity: 0 }
      ], { duration: 1100, easing: "ease-out", fill: "both" }), k);
      for (var i = 0; i < 5; i++) { // sparks where it hits
        var sp = document.createElement("span");
        sp.className = "spark";
        placeAt(host, sp, tipX, y, 4, 4);
        var a = Math.PI * (0.5 + Math.random()), d = 14 + Math.random() * 16;
        fxDone(sp.animate([{ transform: "translate(0, 0) scale(1)", opacity: 1 },
          { transform: "translate(" + (Math.cos(a) * d).toFixed(1) + "px, " + (Math.sin(a) * d).toFixed(1) + "px) scale(0.3)", opacity: 0 }],
          { duration: 320 + Math.random() * 160, easing: "ease-out", fill: "both" }), sp);
      }
    };
    flight.oncancel = function () { k.remove(); };
  }
  /** Calls fn once the page has stopped scrolling (or after maxMs). */
  function afterScroll(fn, maxMs) {
    var last = window.scrollY, still = 0, start = Date.now();
    (function tick() {
      if (window.scrollY === last) still++; else { still = 0; last = window.scrollY; }
      if (still >= 4 || Date.now() - start > (maxMs || 1200)) fn(); else requestAnimationFrame(tick);
    })();
  }
  /** Mark Several: the boxes tick in a wave, each with a puff of shadow-clone smoke. */
  function cloneWave(nums) {
    if (reduceMotion()) return;
    var vh = window.innerHeight, shown = [];
    nums.forEach(function (n) {
      var li = rows[n - 1] && rows[n - 1].li;
      if (!li || !li.isConnected || !li.offsetParent) return;
      var r = li.getBoundingClientRect();
      if (r.bottom > 0 && r.top < vh) shown.push(li);
    });
    shown.slice(0, 24).forEach(function (li, i) {
      var box = li.querySelector(".box");
      if (!box) return;
      var delay = 220 + i * 45;
      li.style.setProperty("--wave", delay + "ms");
      li.classList.remove("clone-wave"); void li.offsetWidth; li.classList.add("clone-wave");
      setTimeout(function () { li.classList.remove("clone-wave"); li.style.removeProperty("--wave"); }, delay + 700);
      setTimeout(function () {
        var b = box.getBoundingClientRect();
        smokePuff(box, b.left + b.width / 2, b.top + b.height / 2, { count: 5, size: 22, spread: 22, dark: true });
      }, delay);
    });
  }
  /** Mark Several from the top of the page: shadow clones pop along the part of the bar that just filled. */
  function clonesOnBar(before) {
    var bar = $("progress-canon-bar"), track = bar.parentNode;
    var max = Number(bar.getAttribute("aria-valuemax")) || 1, after = Number(bar.getAttribute("aria-valuenow")) || 0;
    if (reduceMotion() || after <= before) return;
    var r = track.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return;
    var from = before / max, to = after / max, count = Math.max(2, Math.min(10, Math.round((to - from) * 24)));
    for (var i = 0; i < count; i++) (function (i) {
      var f = from + (to - from) * (count === 1 ? 1 : i / (count - 1));
      setTimeout(function () {
        var t = track.getBoundingClientRect();
        smokePuff(track, t.left + t.width * f, t.top + t.height / 2, { count: 6, size: 32, spread: 30, dark: true });
      }, 260 + i * 70);
    })(i);
  }
  // ---------- Sharingan ----------
  var TOMOE = '<circle cx="100" cy="50" r="13"/><path d="M95.6 37.7 Q125.8 36.0 141.0 57.6 Q122.4 49.8 109.2 60.1 Z"/>';
  var BLADE = '<path d="M100 100 Q138 70 128 22 Q150 62 118 104 Z"/>';
  var S_BLADE = '<path d="M100 100 C122 80 124 52 100 36 C106 58 92 80 100 100 Z"/>';
  /** A Sharingan: the iris, three tomoe (tm1–tm3) and Itachi's Mangekyō (mk); CSS shows the right ones. */
  function sharinganSVG() {
    return '<svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">' +
      '<circle class="iris" cx="100" cy="100" r="92" fill="#d0101f" stroke="#140305" stroke-width="10"/>' +
      '<circle class="ring" cx="100" cy="100" r="50" fill="none" stroke="#3a0509" stroke-width="3" opacity="0.7"/>' +
      '<g class="tomoe" fill="#0c0406"><g class="tm tm1">' + TOMOE + '</g><g class="tm tm2" transform="rotate(120 100 100)">' + TOMOE +
      '</g><g class="tm tm3" transform="rotate(240 100 100)">' + TOMOE + '</g></g>' +
      '<g class="mk" fill="#0c0406"><circle cx="100" cy="100" r="70" fill="none" stroke="#0c0406" stroke-width="8"/>' +
      BLADE + '<g transform="rotate(120 100 100)">' + BLADE + '</g><g transform="rotate(240 100 100)">' + BLADE + '</g></g>' +
      '<g class="smk" fill="#0c0406"><circle cx="100" cy="100" r="60" fill="none" stroke="#0c0406" stroke-width="7"/>' + // Sasuke's Mangekyō
      S_BLADE + '<g transform="rotate(120 100 100)">' + S_BLADE + '</g><g transform="rotate(240 100 100)">' + S_BLADE + '</g></g>' +
      '<circle class="pupil" cx="100" cy="100" r="18" fill="#0c0406"/></svg>';
  }
  /** One tomoe at a quarter of canon, two at half, three at three quarters, the Mangekyō at all of it. */
  var EYE_NAMES = ["not awakened yet", "one tomoe", "two tomoe", "three tomoe", "Mangekyō Sharingan"];
  function updateEye(canon) {
    var el = $("eye-chip"), all = canonEpisodes.length;
    if (!el.firstChild) el.innerHTML = sharinganSVG();
    var stage = canon >= all ? 4 : canon >= 0.75 * all ? 3 : canon >= 0.5 * all ? 2 : canon >= 0.25 * all ? 1 : 0;
    var before = Number(el.dataset.stage);
    el.dataset.stage = stage;
    el.setAttribute("aria-label", "Sharingan: " + EYE_NAMES[stage] + " (" + Math.round((canon / all) * 100) + "% of canon)");
    if (updateEye.ready && stage > before && !reduceMotion()) {
      replay(el, "awaken");
      setTimeout(function () { el.classList.remove("awaken"); }, 1300);
    }
    updateEye.ready = true;
  }
  /** Sasuke's Sharingan where you are in the story (the furthest episode you've watched or skipped, in
   *  either show): dormant, one tomoe (Naruto ep 16), two (ep 30), three (ep 133), his Mangekyō
   *  (Shippūden ep 141). The startup animation shows it; index.html works it out the same way. */
  function sasukeStage() {
    function furthest(show) {
      var m = 0;
      if (show === CUR) { watched.forEach(function (n) { m = Math.max(m, n); }); skipped.forEach(function (n) { m = Math.max(m, n); }); return m; }
      if (!show) return 0;
      var st = showStorage(show);
      [st.watched, st.skipped].forEach(function (k) { (load(k, []) || []).forEach(function (n) { if (typeof n === "number") m = Math.max(m, n); }); });
      return m;
    }
    var na = furthest(SHOWS.naruto), sh = furthest(SHOWS.shippuden);
    return sh >= 141 ? 4 : sh > 0 || na >= 133 ? 3 : na >= 30 ? 2 : na >= 16 ? 1 : 0;
  }
  var SASUKE_AWAKENS = [null,
    ["Sasuke's Sharingan awakens!", "One tomoe"],
    ["Sasuke's Sharingan grows", "Two tomoe"],
    ["Sasuke's Sharingan matures", "Three tomoe, fully awakened"],
    ["Sasuke's Mangekyō Sharingan", "His own, at last"]];
  function checkSasuke() {
    var st = sasukeStage(), before = checkSasuke.last;
    checkSasuke.last = st;
    document.documentElement.setAttribute("data-sasuke", String(st));
    if (before != null && st > before) sasukeAwakens(before, st);
  }
  /** Marking the episode where Sasuke unlocks a new tomoe (or his Mangekyō) plays the eye awakening. */
  function sasukeAwakens(from, to) {
    var el = $("awaken");
    if (!el || reduceMotion() || window.NF_NO_CELEBRATION || prefs.splash === false) return;
    el.innerHTML = '<span class="awaken-eye" data-stage="' + from + '">' + sharinganSVG() + '</span>' +
      '<p class="awaken-caption"></p><p class="awaken-sub"></p>';
    el.querySelector(".awaken-caption").textContent = SASUKE_AWAKENS[to][0];
    el.querySelector(".awaken-sub").textContent = SASUKE_AWAKENS[to][1];
    el.hidden = false;
    if (el.showPopover) { try { if (!el.matches(":popover-open")) el.showPopover(); } catch (e) { /* no top layer */ } }
    replay(el, "play");
    var eye = el.querySelector(".awaken-eye");
    clearTimeout(sasukeAwakens.t1); clearTimeout(sasukeAwakens.t2);
    sasukeAwakens.t1 = setTimeout(function () { eye.dataset.stage = to; replay(eye, "up"); buzz([20, 40, 60]); }, 750); // the new tomoe spin in
    var close = function () {
      clearTimeout(sasukeAwakens.t2);
      if (el.hidePopover) { try { el.hidePopover(); } catch (e) { /* already hidden */ } }
      el.hidden = true;
      el.classList.remove("play");
    };
    el.onclick = close; // tap to skip
    sasukeAwakens.t2 = setTimeout(close, 2800);
  }

  /** Undo is Izanagi: the eye opens, the tomoe spin backwards and what happened is undone. */
  function izanagi() {
    if (reduceMotion() || !document.body.animate) return;
    var host = fxHost(null), eye = document.createElement("span"), flash = document.createElement("span");
    flash.className = "izanagi-flash";
    host.appendChild(flash);
    fxDone(flash.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 700, easing: "ease-out", fill: "both" }), flash);
    eye.className = "izanagi";
    eye.innerHTML = sharinganSVG();
    placeAt(host, eye, window.innerWidth / 2, Math.min(window.innerHeight * 0.4, 340), 110, 110);
    fxDone(eye.animate([
      { transform: "scale(0.9, 0.04)", opacity: 0 },
      { transform: "scale(1, 1)", opacity: 1, offset: 0.22 },
      { transform: "scale(1, 1)", opacity: 1, offset: 0.75 },
      { transform: "scale(1.05, 0.04)", opacity: 0.6, offset: 0.92 },
      { transform: "scale(1.05, 0.04)", opacity: 0 }
    ], { duration: 820, easing: "ease-in-out", fill: "both" }), eye);
    var tomoe = eye.querySelector(".tomoe");
    if (tomoe.animate) tomoe.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(-540deg)" }], // rewinding
      { duration: 620, delay: 120, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "both" });
    buzz([8, 30, 8]);
  }
  /** Skip with the Sharingan theme: the card is sucked into Kamui's vortex. */
  function kamui(card) {
    if (reduceMotion() || !document.body.animate) return;
    var r = card.getBoundingClientRect(), host = fxHost(card), v = document.createElement("span");
    v.className = "kamui-vortex";
    placeAt(host, v, r.left + r.width / 2, r.top + r.height / 2, 220, 220);
    fxDone(v.animate([
      { transform: "scale(0.2) rotate(0deg)", opacity: 0 },
      { transform: "scale(1) rotate(-240deg)", opacity: 1, offset: 0.35 },
      { transform: "scale(0.9) rotate(-480deg)", opacity: 0.9, offset: 0.65 },
      { transform: "scale(0.05) rotate(-760deg)", opacity: 0 }
    ], { duration: 900, easing: "ease-in-out", fill: "both" }), v);
  }
  /** Reset Progress: Amaterasu's black flames burn the list away. */
  function amaterasu() {
    if (reduceMotion() || !document.body.animate) return;
    ["episode-list", "deck"].forEach(function (id) { replay($(id), "burned"); setTimeout(function () { $(id).classList.remove("burned"); }, 1400); });
    var host = fxHost(null), w = window.innerWidth, h = window.innerHeight;
    for (var i = 0; i < 16; i++) {
      var f = document.createElement("span");
      f.className = "black-flame";
      f.textContent = "🔥";
      var x = (i + 0.5) / 16 * w + (Math.random() - 0.5) * 30, size = 30 + Math.random() * 34;
      placeAt(host, f, x, h + 20, size, size);
      f.style.fontSize = size + "px";
      fxDone(f.animate([
        { transform: "translateY(0) scale(0.6)", opacity: 0 },
        { transform: "translateY(-" + Math.round(h * 0.25) + "px) scale(1.1)", opacity: 1, offset: 0.3 },
        { transform: "translateY(-" + Math.round(h * (0.55 + Math.random() * 0.3)) + "px) scale(0.7)", opacity: 0 }
      ], { duration: 1100 + Math.random() * 500, delay: Math.random() * 300, easing: "ease-out", fill: "both" }), f);
    }
    buzz([30, 40, 30]);
  }
  /** Five stars: a Susanoo ribcage flares around them. */
  var SUSANOO_SVG = (function () {
    var ribs = "";
    for (var i = 0; i < 4; i++) {
      var y = 22 + i * 22, end = 58 + i * 16;
      ribs += '<path d="M120 ' + y + ' C 84 ' + (y - 6) + ', 38 ' + (y + 6) + ', 20 ' + end + '"/>' +
        '<path d="M120 ' + y + ' C 156 ' + (y - 6) + ', 202 ' + (y + 6) + ', 220 ' + end + '"/>';
    }
    return '<svg viewBox="0 0 240 130" aria-hidden="true"><ellipse cx="120" cy="66" rx="116" ry="62" fill="rgba(150, 80, 255, 0.22)"/>' +
      '<g fill="none" stroke="#a46bff" stroke-width="7" stroke-linecap="round">' + ribs + '<path d="M120 12 V 120"/></g></svg>';
  })();
  function susanoo(starsEl) {
    if (reduceMotion() || !document.body.animate) return;
    var r = starsEl.getBoundingClientRect(), host = fxHost(starsEl), el = document.createElement("span");
    el.className = "susanoo";
    el.innerHTML = SUSANOO_SVG;
    placeAt(host, el, r.left + r.width / 2, r.top + r.height / 2, r.width + 70, (r.width + 70) * 130 / 240);
    fxDone(el.animate([
      { transform: "scale(0.6)", opacity: 0 },
      { transform: "scale(1.06)", opacity: 0.95, offset: 0.3 },
      { transform: "scale(1)", opacity: 0.85, offset: 0.6 },
      { transform: "scale(1.12)", opacity: 0 }
    ], { duration: 1200, easing: "ease-out", fill: "both" }), el);
  }
  /** Marking an episode someone on your list already watched: the Copy Ninja's glint. */
  function copyNinja(n) {
    if (!sync.roomId) return;
    var who = othersWho(n).filter(function (m) { return m.p[n].t < (changedAt[n] || Date.now()); });
    if (!who.length || document.visibilityState === "hidden") return;
    var host = fxHost(null), el = document.createElement("span");
    el.className = "copy-ninja";
    el.innerHTML = '<span class="copy-eye">' + sharinganSVG() + '</span><span class="copy-text"></span>';
    el.querySelector(".copy-text").textContent = "Copied! " + nameList(who) + " already watched it";
    host.appendChild(el);
    if (reduceMotion() || !el.animate) { setTimeout(function () { el.remove(); }, 2200); return; }
    fxDone(el.animate([
      { transform: "translate(-50%, -12px) scale(0.9)", opacity: 0 },
      { transform: "translate(-50%, 0) scale(1)", opacity: 1, offset: 0.12 },
      { transform: "translate(-50%, 0) scale(1)", opacity: 1, offset: 0.82 },
      { transform: "translate(-50%, -8px) scale(1)", opacity: 0 }
    ], { duration: 2200, easing: "ease-out", fill: "both" }), el);
    var eye = el.querySelector(".copy-eye svg");
    if (eye.animate) eye.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 700, easing: "cubic-bezier(.3, .7, .3, 1)" });
  }
  /** Opening Wrapped: a split second of Tsukuyomi (red sky, black moon, inverted colours). */
  function tsukuyomi() {
    var el = $("tsukuyomi");
    if (reduceMotion() || !el) return;
    el.hidden = false;
    if (el.showPopover) { try { if (!el.matches(":popover-open")) el.showPopover(); } catch (e) { /* no top layer */ } }
    replay(el, "play");
    clearTimeout(tsukuyomi.timer);
    tsukuyomi.timer = setTimeout(function () {
      if (el.hidePopover) { try { el.hidePopover(); } catch (e) { /* already hidden */ } }
      el.hidden = true;
      el.classList.remove("play");
    }, 820);
  }
  /** Switching to the Sharingan theme: a Mangekyō spins out from your finger. */
  function mangekyoWipe(near, x, y) {
    if (reduceMotion() || !document.body.animate) return;
    var host = fxHost(near), el = document.createElement("span");
    el.className = "mangekyo-wipe";
    el.innerHTML = sharinganSVG();
    placeAt(host, el, x, y, 80, 80);
    fxDone(el.animate([
      { transform: "scale(0.3) rotate(0deg)", opacity: 1 },
      { transform: "scale(3) rotate(220deg)", opacity: 0.9, offset: 0.45 },
      { transform: "scale(9) rotate(420deg)", opacity: 0 }
    ], { duration: 950, easing: "cubic-bezier(.3, .6, .3, 1)", fill: "both" }), el);
  }

  // ---------- More jutsu ----------
  /** One tail of the Nine-Tails' chakra on the up-next card for each episode you've watched today (both shows). */
  function updateCloak() {
    var el = $("deck-cloak");
    if (!el) return;
    var today = myLogAll()[dayKey(startOfToday())] || [], tails = Math.min(9, today.length), before = Number(el.dataset.tails) || 0;
    el.dataset.tails = tails;
    Array.prototype.forEach.call(el.children, function (t, i) {
      t.classList.toggle("on", i < tails);
      var f = tails > 1 ? i / (tails - 1) : 0.5; // spread across the card, leaning outward, the middle ones tallest
      t.style.setProperty("--x", (8 + f * 84).toFixed(1) + "%");
      t.style.setProperty("--a", ((f - 0.5) * 50).toFixed(1) + "deg");
      t.style.setProperty("--h", (46 + (1 - Math.abs(f - 0.5) * 2) * 22).toFixed(0) + "%");
    });
    $("deck-card").classList.toggle("cloaked", tails > 0);
    if (updateCloak.ready && tails > before && !reduceMotion()) {
      var fresh = el.children[tails - 1];
      replay(fresh, "grow");
    }
    updateCloak.ready = true;
  }
  /** Watched on the card: a Rasengan spins up from the button (Chidori with the Sharingan theme). */
  function watchedJutsu(btn) {
    if (reduceMotion() || !document.body.animate) return;
    var r = btn.getBoundingClientRect(), host = fxHost(null), x = r.left + 34, y = r.top + r.height / 2;
    if (themeOf(prefs.theme).id === "sharingan") {
      var bolt = document.createElement("span");
      bolt.className = "chidori";
      placeAt(host, bolt, x, y, 120, 120);
      var draw = function () { // fresh jagged lightning every frame or two
        var d = "";
        for (var i = 0; i < 7; i++) {
          var a = Math.random() * Math.PI * 2, px = 60, py = 60;
          d += "M60 60";
          for (var k = 0; k < 4; k++) { px += Math.cos(a) * 12 + (Math.random() - 0.5) * 14; py += Math.sin(a) * 12 + (Math.random() - 0.5) * 14; d += "L" + px.toFixed(1) + " " + py.toFixed(1); }
        }
        bolt.innerHTML = '<svg viewBox="0 0 120 120"><path d="' + d + '"/></svg>';
      };
      draw();
      var timer = setInterval(draw, 45);
      var anim = bolt.animate([{ transform: "scale(0.3)", opacity: 0 }, { transform: "scale(1)", opacity: 1, offset: 0.2 }, { transform: "scale(1.1)", opacity: 1, offset: 0.7 }, { transform: "scale(1.4)", opacity: 0 }],
        { duration: 560, easing: "ease-out", fill: "both" });
      anim.onfinish = anim.oncancel = function () { clearInterval(timer); bolt.remove(); };
      return;
    }
    var ball = document.createElement("span");
    ball.className = "rasengan";
    placeAt(host, ball, x, y, 40, 40);
    fxDone(ball.animate([
      { transform: "scale(0.1) rotate(0deg)", opacity: 0 },
      { transform: "scale(1) rotate(300deg)", opacity: 1, offset: 0.35 },
      { transform: "scale(1.15) rotate(520deg)", opacity: 1, offset: 0.7 },
      { transform: "scale(2) rotate(700deg)", opacity: 0 }
    ], { duration: 560, easing: "ease-out", fill: "both" }), ball);
  }
  /** All / Canon / Filler: rows that go vanish like dispelled shadow clones; rows that come back poof in. */
  function rowsOnScreen() {
    var out = {}, vh = window.innerHeight;
    rows.forEach(function (row, i) {
      if (row.li.hidden || !row.li.offsetParent) return;
      var r = row.li.getBoundingClientRect();
      if (r.bottom > 0 && r.top < vh) out[i] = r;
    });
    return out;
  }
  function cloneFilter(before) {
    if (reduceMotion()) return;
    var after = rowsOnScreen(), gone = 0, back = 0;
    Object.keys(before).forEach(function (i) {
      if (after[i] || gone >= 14) return;
      var r = before[i];
      gone++;
      smokePuff(null, r.left + r.width * 0.3, r.top + r.height / 2, { count: 4, size: 30, spread: 26, dark: !(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) });
    });
    Object.keys(after).forEach(function (i) {
      if (before[i] || back >= 24) return;
      var li = rows[i].li;
      li.style.setProperty("--poof", back++ * 30 + "ms");
      replay(li, "clone-in");
      setTimeout(function () { li.classList.remove("clone-in"); }, 900);
    });
  }
  /** The shuriken in the corner: spins and flies up, and the page follows it to the top. */
  function initToTop() {
    var btn = $("to-top");
    if (!btn) return;
    var shown = false;
    function check() {
      var want = window.scrollY > 1400 && !document.querySelector("dialog[open]");
      if (want === shown) return;
      shown = want;
      if (want) { btn.hidden = false; replay(btn, "in"); } else btn.hidden = true;
    }
    window.addEventListener("scroll", function () { if (!check.frame) check.frame = requestAnimationFrame(function () { check.frame = 0; check(); }); }, { passive: true });
    btn.addEventListener("click", function () {
      var reduce = reduceMotion();
      if (!reduce && btn.animate) {
        var r = btn.getBoundingClientRect(), host = fxHost(null), star = document.createElement("span");
        star.className = "flying-shuriken";
        star.innerHTML = btn.innerHTML;
        placeAt(host, star, r.left + r.width / 2, r.top + r.height / 2, r.width, r.height);
        fxDone(star.animate([{ transform: "translateY(0) rotate(0deg)", opacity: 1 }, { transform: "translateY(-" + (r.top + 60) + "px) rotate(1440deg)", opacity: 1 }],
          { duration: 650, easing: "cubic-bezier(.4, 0, .7, .2)", fill: "both" }), star);
        btn.hidden = true;
        shown = false;
        buzz(10);
      }
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    });
  }
  /** Searching with the Byakugan: veins spread around the box, and what it finds glows. */
  function byakuganSearch(active) {
    var wrap = $("search").parentNode;
    wrap.classList.toggle("byakugan", !!active && !reduceMotion());
    if (!active || reduceMotion()) return;
    clearTimeout(byakuganSearch.timer);
    byakuganSearch.timer = setTimeout(function () { // once the list has redrawn
      var on = rowsOnScreen(), k = 0;
      Object.keys(on).forEach(function (i) {
        if (k >= 16) return;
        var li = rows[i].li;
        li.style.setProperty("--poof", k++ * 35 + "ms");
        replay(li, "seen");
        setTimeout(function () { li.classList.remove("seen"); }, 1100);
      });
    }, 260);
  }
  /** Birthdays: a greeting and a shower of that character's things. */
  var BIRTHDAYS = {
    "10-10": ["Naruto", ["🍜", "🍥", "🦊", "🎉"]], "07-23": ["Sasuke", ["⚡", "🔥", "🍅"]], "03-28": ["Sakura", ["🌸", "💪", "🎉"]],
    "09-15": ["Kakashi", ["📙", "⚡", "🐕"]], "12-27": ["Hinata", ["💜", "🌸", "🍥"]], "06-09": ["Itachi", ["🐦‍⬛", "🍡", "🔴"]],
    "01-19": ["Gaara", ["🏜️", "🌵", "🎉"]], "09-22": ["Shikamaru", ["☁️", "♟️", "🦌"]], "11-27": ["Rock Lee", ["💪", "🔥", "🟢"]],
    "11-11": ["Jiraiya", ["🐸", "📖", "🎉"]], "08-02": ["Tsunade", ["🎲", "🍶", "🐌"]], "05-01": ["Chōji", ["🍖", "🥔", "🦋"]],
    "09-23": ["Ino", ["🌸", "💐", "🌼"]], "07-03": ["Neji", ["🌀", "🕊️", "👁️"]], "02-18": ["Iruka", ["🍜", "📚", "🎉"]]
  };
  function todayBirthday() {
    var d = window.NF_TODAY ? new Date(window.NF_TODAY + "T12:00:00") : new Date();
    var b = BIRTHDAYS[pad2(d.getMonth() + 1) + "-" + pad2(d.getDate())];
    return b ? { name: b[0], emoji: b[1], key: dayKey(d) } : null;
  }
  function initBirthday() {
    var b = todayBirthday(), el = $("birthday");
    if (!b || !el) return;
    el.textContent = "🎂 Happy birthday, " + b.name + "! " + b.emoji.join("");
    el.hidden = false;
    var seenKey = "naruto-filler:birthday:v1";
    try { if (window.localStorage.getItem(seenKey) === b.key) return; window.localStorage.setItem(seenKey, b.key); } catch (e) { return; }
    whenSplashDone(function () { birthdayShower(b); });
  }
  function birthdayShower(b) {
    if (reduceMotion() || !document.body.animate) return;
    var host = fxHost(null), w = window.innerWidth, h = window.innerHeight;
    for (var i = 0; i < 26; i++) {
      var e = document.createElement("span");
      e.className = "bday";
      e.textContent = b.emoji[i % b.emoji.length];
      var size = 22 + Math.random() * 18;
      placeAt(host, e, Math.random() * w, -30, size, size);
      e.style.fontSize = size + "px";
      fxDone(e.animate([
        { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
        { transform: "translate(" + ((Math.random() - 0.5) * 120).toFixed(0) + "px, " + (h + 60) + "px) rotate(" + ((Math.random() - 0.5) * 540).toFixed(0) + "deg)", opacity: 0.9 }
      ], { duration: 2200 + Math.random() * 1400, delay: Math.random() * 900, easing: "cubic-bezier(.3, .1, .6, 1)", fill: "both" }), e);
    }
  }

  /** An arc just finished: the 完 seal stamps onto its header with a little ink spatter. */
  function stampSeal(a) {
    if (reduceMotion() || !a.head) return;
    replay(a.el, "seal-in");
    setTimeout(function () { a.el.classList.remove("seal-in"); }, 1400);
    var seal = a.head.querySelector(".arc-seal");
    setTimeout(function () {
      var r = seal.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > window.innerHeight) return;
      var host = fxHost(seal);
      for (var i = 0; i < 7; i++) {
        var dot = document.createElement("span");
        dot.className = "ink";
        var size = 3 + Math.random() * 5, ang = Math.random() * Math.PI * 2, d = 16 + Math.random() * 18;
        placeAt(host, dot, r.left + r.width / 2, r.top + r.height / 2, size, size);
        fxDone(dot.animate([{ transform: "translate(0, 0) scale(0.4)", opacity: 0.9 },
          { transform: "translate(" + (Math.cos(ang) * d).toFixed(1) + "px, " + (Math.sin(ang) * d).toFixed(1) + "px) scale(1)", opacity: 0.85, offset: 0.4 },
          { transform: "translate(" + (Math.cos(ang) * d * 1.1).toFixed(1) + "px, " + (Math.sin(ang) * d * 1.1).toFixed(1) + "px) scale(1)", opacity: 0 }],
          { duration: 700 + Math.random() * 300, easing: "ease-out", fill: "both" }), dot);
      }
    }, 260); // when the seal lands
  }
  /** A quarter, half or three quarters of canon: a Rasengan charges at the end of the bar and bursts. */
  function rasenganMilestone(m) {
    if (reduceMotion() || !document.body.animate) return;
    var bar = $("progress-canon-bar"), track = bar.parentNode.getBoundingClientRect();
    if (track.bottom < 0 || track.top > window.innerHeight) return;
    var host = fxHost(null), x = track.left + track.width * m, y = track.top + track.height / 2;
    var ball = document.createElement("span");
    ball.className = "rasengan";
    placeAt(host, ball, x, y, 44, 44);
    fxDone(ball.animate([
      { transform: "scale(0.1) rotate(0deg)", opacity: 0 },
      { transform: "scale(1) rotate(360deg)", opacity: 1, offset: 0.4 },
      { transform: "scale(1.08) rotate(620deg)", opacity: 1, offset: 0.72 },
      { transform: "scale(1.9) rotate(760deg)", opacity: 0 }
    ], { duration: 1300, easing: "cubic-bezier(.3, .7, .4, 1)", fill: "both" }), ball);
    setTimeout(function () { // the burst: wind lines fly out
      for (var i = 0; i < 12; i++) {
        var line = document.createElement("span");
        line.className = "wind";
        var ang = (i / 12) * 360 + Math.random() * 14;
        placeAt(host, line, x, y, 22, 3);
        fxDone(line.animate([
          { transform: "rotate(" + ang + "deg) translateX(10px) scaleX(0.3)", opacity: 1 },
          { transform: "rotate(" + ang + "deg) translateX(" + (46 + Math.random() * 26) + "px) scaleX(1)", opacity: 0 }
        ], { duration: 520, easing: "ease-out", fill: "both" }), line);
      }
      buzz(14);
    }, 900);
    var label = document.createElement("span");
    label.className = "milestone-label";
    label.textContent = Math.round(m * 100) + "% of canon!";
    placeAt(host, label, Math.min(Math.max(x, 70), window.innerWidth - 70), y + 30, 130, 24);
    fxDone(label.animate([
      { transform: "translateY(6px) scale(0.8)", opacity: 0 },
      { transform: "translateY(0) scale(1)", opacity: 1, offset: 0.2 },
      { transform: "translateY(0) scale(1)", opacity: 1, offset: 0.8 },
      { transform: "translateY(-8px) scale(1)", opacity: 0 }
    ], { duration: 2000, easing: "ease-out", fill: "both" }), label);
  }
  /** Every canon episode: Naruto gets the Hokage's hat, Shippūden a blazing chakra cloak. */
  function finale() {
    if (window.NF_NO_CELEBRATION || reduceMotion()) return;
    var el = $("finale");
    el.textContent = "";
    el.className = "finale " + (SHIPPUDEN ? "cloak" : "hat");
    if (SHIPPUDEN) {
      el.innerHTML = '<span class="finale-cloak"></span>';
    } else {
      el.innerHTML = '<svg class="finale-hat" viewBox="0 0 200 130" aria-hidden="true">' +
        '<ellipse cx="100" cy="104" rx="96" ry="20" fill="#f4f1ea" stroke="#cfc8b8" stroke-width="2"/>' +
        '<path d="M28 100 Q100 -6 172 100 Z" fill="#fbf9f4" stroke="#cfc8b8" stroke-width="2"/>' +
        '<path d="M68 44 Q100 4 132 44 Q100 36 68 44 Z" fill="#c8221d"/>' +
        '<text x="100" y="86" text-anchor="middle" font-size="40" font-weight="700" fill="#c8221d" font-family="Hiragino Mincho ProN, Yu Mincho, Noto Serif CJK JP, serif">火</text></svg>';
    }
    var caption = document.createElement("span");
    caption.className = "finale-caption";
    caption.textContent = SHIPPUDEN ? "Every canon episode of Shippūden!" : "Every canon episode. Hokage!";
    el.appendChild(caption);
    el.hidden = false;
    if (el.showPopover) { try { if (!el.matches(":popover-open")) el.showPopover(); } catch (e) { /* top layer not supported */ } }
    replay(el, "play");
    buzz([20, 60, 20, 60, 40]);
    clearTimeout(finale.timer);
    finale.timer = setTimeout(function () {
      if (el.hidePopover) { try { el.hidePopover(); } catch (e) { /* already hidden */ } }
      el.hidden = true;
      el.classList.remove("play");
    }, 3600);
  }
  /** Turning the spoiler shield on or off: the Sharingan spins. The blur washes down the list
   *  once the menu closes, where you can see it. */
  function shieldWave(on) {
    if (reduceMotion()) return;
    replay($("shield-eye"), on ? "spin-in" : "spin-out");
    shieldWave.pending = on;
  }
  function shieldWaveOnClose() {
    var on = shieldWave.pending;
    shieldWave.pending = null;
    if (on == null || reduceMotion()) return;
    var body = document.body, card = $("deck-card"), i = 0, vh = window.innerHeight;
    document.querySelectorAll(".deck-arc, .deck-title, .deck-desc, .episode .ep-title, .arc-name").forEach(function (el) {
      var r = el.getBoundingClientRect();
      el.style.setProperty("--wave", r.bottom > 0 && r.top < vh ? 180 + Math.min(i++, 30) * 30 + "ms" : "0ms");
    });
    var cardClasses = ["is-hidden-title", "is-hidden-arc"].filter(function (c) { return card.classList.contains(c); });
    body.classList.toggle("shield", !on); // as it looked before, then wash over to the new look
    if (on) cardClasses.forEach(function (c) { card.classList.remove(c); });
    void body.offsetWidth;
    body.classList.add("shield-wave");
    body.classList.toggle("shield", on);
    cardClasses.forEach(function (c) { card.classList.add(c); });
    clearTimeout(shieldWave.timer);
    shieldWave.timer = setTimeout(function () { body.classList.remove("shield-wave"); }, 1800);
  }
  /** A toad hops in with a scroll: someone on your shared list just watched an episode. */
  function toadMessage(text) {
    if (document.visibilityState === "hidden") return;
    var host = fxHost(null), toad = document.createElement("span");
    toad.className = "toad-msg";
    toad.innerHTML = '<span class="toad">🐸</span><span class="toad-scroll"></span>';
    toad.querySelector(".toad-scroll").textContent = text;
    host.appendChild(toad);
    if (reduceMotion() || !toad.animate) { setTimeout(function () { toad.remove(); }, 3500); return; }
    var w = window.innerWidth, tw = toad.offsetWidth, mid = (w - tw) / 2;
    var at = function (x, y, offset) { return { transform: "translate(" + Math.round(x) + "px, " + y + "px)", offset: offset }; };
    fxDone(toad.animate([ // hops in from the right, waits, hops off to the left
      at(w + 10, 0, 0), at(w * 0.8, -26, 0.06), at(w * 0.66, 0, 0.12), at((w * 0.66 + mid) / 2, -22, 0.18), at(mid, 0, 0.24),
      at(mid, 0, 0.74), at(mid - w * 0.22, -24, 0.82), at(-tw - 20, 0, 0.94), at(-tw - 40, 0, 1)
    ], { duration: 4200, easing: "ease-in-out", fill: "both" }), toad);
    buzz(8);
  }
  /** The first trip to Shippūden: "Two and a half years later…", like the show. */
  var TIMESKIP_KEY = "naruto-filler:timeskip:v1";
  function timeSkip() {
    var el = $("timeskip");
    if (!el || reduceMotion()) return false;
    try { if (window.localStorage.getItem(TIMESKIP_KEY)) return false; window.localStorage.setItem(TIMESKIP_KEY, "1"); } catch (e) { return false; }
    el.hidden = false;
    replay(el, "play");
    var done = function () { el.hidden = true; el.classList.remove("play"); };
    el.addEventListener("click", done, { once: true });
    setTimeout(done, 2900);
    return true;
  }
  /** Switching shows: a puff of smoke, like a summoning. */
  function summonPuff() {
    if (reduceMotion()) return;
    var x = window.innerWidth / 2, y = Math.min(window.innerHeight * 0.42, 380);
    var darkMode = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    smokePuff(null, x, y, { count: 18, size: 120, spread: Math.min(190, window.innerWidth / 2), dark: !darkMode }); // gray smoke on a light page
  }

  /** The up-next description fades in a word at a time. Its text stays the same. */
  function wordsIn(el) {
    if (reduceMotion()) return;
    var text = el.textContent;
    el.textContent = "";
    var i = 0;
    text.split(/(\s+)/).forEach(function (w) {
      if (!w) return;
      if (/^\s+$/.test(w)) { el.appendChild(document.createTextNode(w)); return; }
      var span = document.createElement("span");
      span.className = "word";
      span.style.setProperty("--i", i++);
      span.textContent = w;
      el.appendChild(span);
    });
  }

  // ---------- Episode maps (one square per episode) ----------
  var mapCells = { guide: [] };
  function buildMap(container, cells) {
    var frag = document.createDocumentFragment();
    EPISODES.forEach(function (ep) {
      var cell = document.createElement("span");
      cell.className = "cell";
      cell.dataset.type = kindOf(ep);
      cell.dataset.n = ep.number;
      cell.title = "Ep " + ep.number + " · " + ep.title + " (" + TYPE_BY_ID[kindOf(ep)].long + ")";
      frag.appendChild(cell);
      cells.push(cell);
    });
    container.appendChild(frag);
    // Tap a square to jump to that episode (the list itself is the accessible route)
    container.addEventListener("click", function (e) {
      var n = Number(e.target.dataset && e.target.dataset.n);
      if (n) jumpTo(EPISODES[n - 1]);
    });
  }
  function syncRow(i) {
    var n = EPISODES[i].number;
    rows[i].input.checked = watched.has(n);
    rows[i].li.classList.toggle("is-watched", watched.has(n));
    rows[i].li.classList.toggle("is-skipped", skipped.has(n));
    var meta = "", label = [];
    var reacts = reactionsFor(n), noted = hasNoteText(n);
    // reaction emoji come from the fixed REACTIONS list (cleanNotes drops anything else)
    if (reacts.length) { meta += '<span class="meta-react">' + reacts.slice(0, 3).join("") + "</span>"; label.push("reactions " + reacts.join(" ")); }
    if (noted) { meta += '<span class="meta-note" title="Has notes">' + NOTE_SVG + "</span>"; label.push("has notes"); }
    if (ratings[n]) { meta += '<span class="meta-stars">' + STAR_SVG + ratings[n] + "</span>"; label.push(ratings[n] + " stars"); }
    if (favorites.has(n)) { meta += '<span class="meta-fav" title="Favorite">' + HEART_SVG + "</span>"; label.push("favorite"); }
    if (rows[i].metaHTML !== meta) { // fixed markup, numbers and the fixed emoji only
      rows[i].metaHTML = meta;
      rows[i].meta.innerHTML = meta;
      rows[i].meta.setAttribute("aria-label", label.join(", "));
    }
  }

  // ---------- Filtering + search ----------
  function matchesQuery(i) {
    if (!query) return true;
    var ep = EPISODES[i];
    // "12", "#12", "ep 12", "episode 12" all match episode 12 exactly
    var numMatch = query.match(/^(?:#|ep\.?|episode)?\s*(\d+)$/);
    if (numMatch && Number(numMatch[1]) === ep.number) return true;
    return searchIndex[i].indexOf(query) !== -1;
  }

  function isVisible(i) {
    var ep = EPISODES[i];
    if (!showsKind(kindOf(ep))) return false;
    if (prefs.hideWatched && watched.has(ep.number)) return false;
    return matchesQuery(i);
  }

  var lastCurrentArc;
  function setHidden(el, hidden) { if (el.hidden !== hidden) el.hidden = hidden; }
  function applyFilters() {
    var shown = 0;
    var cur = currentArc();
    for (var i = 0; i < TOTAL; i++) {
      var vis = isVisible(i);
      setHidden(rows[i].li, !vis);
      if (vis) shown++;
    }
    arcs.forEach(function (a) {
      var first = null;
      a.numbers.forEach(function (n) {
        var li = rows[n - 1].li;
        if (!li.hidden && !first) first = li;
        if (li.classList.contains("first-vis") !== (li === first)) li.classList.toggle("first-vis", li === first);
      });
      var visible = !!first;
      var open = visible && (isArcOpen(a, cur) || !!query); // a search opens every section with a match
      setHidden(a.el, !visible);
      setHidden(a.list, !open);
      if (a.el.classList.contains("is-open") !== open) a.el.classList.toggle("is-open", open);
      if (a.head.getAttribute("aria-expanded") !== String(open)) a.head.setAttribute("aria-expanded", String(open));
    });
    setHidden($("empty-state"), shown !== 0);
  }
  /** Typing in the search box: redraw at most once per frame. */
  var filterFrame = 0;
  function scheduleFilters() {
    if (filterFrame) return;
    filterFrame = requestAnimationFrame(function () { filterFrame = 0; applyFilters(); });
  }

  /** Finished: everything watched or skipped (filler doesn't count while skipping filler). */
  function arcDone(a) {
    return a.numbers.every(function (n) {
      return watched.has(n) || skipped.has(n) || (prefs.skipFillerNext && kindOf(EPISODES[n - 1]) === "filler");
    });
  }
  function doneArcs() { return arcs.filter(arcDone); }
  /** Runs a single-episode change; celebrates any arc it finishes. */
  function withCelebration(fn) {
    var before = doneArcs(), rankBefore = myRank(), canonBefore = myCanon();
    fn();
    var canonNow = myCanon(), all = canonEpisodes.length;
    if (canonNow === all && canonBefore < all) setTimeout(finale, 60); // after any celebration sheet, so it's on top
    else {
      var crossed = [0.75, 0.5, 0.25].filter(function (m) { return canonBefore < m * all && canonNow >= m * all; })[0];
      if (crossed) rasenganMilestone(crossed);
    }
    var fresh = doneArcs().filter(function (a) { return before.indexOf(a) === -1 && a.numbers.some(function (n) { return watched.has(n); }); });
    var rank = myRank(), up = rank > rankBefore ? rank : -1;
    if (fresh.length) celebrate(fresh[fresh.length - 1], up);
    else if (up !== -1) celebrateRank(up);
  }

  function updateArcProgress() {
    arcs.forEach(function (a) {
      var w = a.numbers.filter(function (n) { return watched.has(n); }).length;
      var done = arcDone(a);
      // A filler arc you're skipping (nothing watched, nothing to watch) says "Skip", not "Done"
      var skipIt = done && !w && !a.numbers.every(function (n) { return skipped.has(n); });
      a.progress.textContent = skipIt ? "Skip" : done ? "Done" : w + "/" + a.numbers.length;
      var finished = done && !skipIt;
      if (finished && a.wasDone === false) stampSeal(a); // just finished (not on startup)
      a.wasDone = finished;
      a.el.classList.toggle("is-done", finished);
      a.el.classList.toggle("unstarted", !arcStarted(a)); // spoiler shield blurs its name
      var rated = a.numbers.filter(function (n) { return ratings[n]; });
      var avg = rated.length ? rated.reduce(function (sum, n) { return sum + ratings[n]; }, 0) / rated.length : 0;
      a.meta.textContent = a.metaBase + (avg ? " · ★ " + avg.toFixed(1) : "");
    });
  }

  // ---------- Progress + next episode ----------
  var canonEpisodes = EPISODES.filter(function (e) { return kindOf(e) === "canon"; });

  /** The next episodes still to do (not watched or skipped), in order. */
  function upcoming(count) {
    var out = [];
    for (var i = 0; i < TOTAL && out.length < count; i++) {
      var ep = EPISODES[i];
      if (watched.has(ep.number) || skipped.has(ep.number)) continue;
      if (prefs.skipFillerNext && kindOf(ep) === "filler") continue;
      out.push(ep);
    }
    return out;
  }
  function nextEpisode() { return upcoming(1)[0] || null; }

  function setBar(id, value, max) {
    var bar = $(id);
    if (bar.getAttribute("aria-valuenow") !== String(value) && rows.length === TOTAL && document.documentElement.classList.contains("ready")) {
      replay(bar, "bump");
      replay($("progress-canon-text"), "bump-text");
    }
    bar.style.width = (max ? (value / max) * 100 : 0) + "%";
    bar.setAttribute("aria-valuenow", String(value));
    bar.setAttribute("aria-valuemax", String(max));
  }

  function updateProgress() {
    var total = watched.size;
    var canon = canonEpisodes.filter(function (e) { return watched.has(e.number); }).length;
    var pct = Math.round((total / TOTAL) * 100);
    // Canon is the headline (and the bar); all episodes and skips are the smaller line
    var headline = $("progress-canon-text"), jump = headline._countTo != null && Math.abs(canon - headline._countTo) >= 2;
    countUp(headline, canon, { ms: jump && document.documentElement.classList.contains("ready") ? 650 : 0,
      format: function (v) { return v + " of " + canonEpisodes.length; } });
    $("progress-all-text").textContent = total + " of " + TOTAL + " total" +
      (skipped.size ? " · " + skipped.size + " skipped" : "");
    setBar("progress-canon-bar", canon, canonEpisodes.length);
    updateEye(canon);
    checkSasuke();
    // Time left, and (with a few episodes marked one at a time) your pace and finish date
    var left = upcoming(TOTAL).length;
    var pace = paceInfo();
    var what = prefs.skipFillerNext ? "canon" : "the series";
    var parts = left ? [formatHM(left * MINUTES_PER_EPISODE) + " of " + (prefs.skipFillerNext ? "canon" : "episodes") + " left"] : [];
    if (pace) {
      var per = pace.perDay >= 1 ? String(Math.round(pace.perDay)) : pace.perDay.toFixed(1);
      parts.push("about " + per + " a day · done with " + what + " around " + formatDate(pace.finish));
    }
    $("pace-text").hidden = !parts.length;
    $("pace-text").textContent = parts.join(" · ");
    updateStreak();
    updateRank();
    renderRace();
    updateArcProgress();
    renderDeckMode();
    renderDeck();
    checkBadges();
    if (rows.length === TOTAL && arcs[0].el) { // the arc you're up to may have changed
      var cur = currentArc();
      if (cur !== lastCurrentArc) { lastCurrentArc = cur; applyFilters(); }
    }

    var n = watched.size + skipped.size;
    $("reset-question").textContent = n
      ? "Clear all " + n + " watched or skipped " + CUR.short + " episode" + (n === 1 ? "" : "s") +
        (sync.roomId && prefs.together ? " for everyone on the shared list" : "") + "? This can't be undone."
      : "Nothing to reset yet.";
    $("reset-yes").hidden = n === 0;
  }

  // ---------- Up-next deck (one card at a time) ----------
  var deckBusy = false;
  var deck = { revealed: {} }; // titles revealed this session (spoiler shield)
  function reduceMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function renderDeck() {
    if (deckBusy) return;
    var eps = deckUpcoming(3), us = deckMode() === "us";
    var ep = eps[0];
    $("deck").dataset.count = String(eps.length);
    $("deck-card").hidden = !ep;
    $("deck-empty").hidden = !!ep;
    $("deck-layer-1").dataset.kind = eps[1] ? kindOf(eps[1]) : "none";
    $("deck-layer-2").dataset.kind = eps[2] ? kindOf(eps[2]) : "none";
    if (!ep) {
      $("deck-empty-text").textContent = us && nextEpisode()
        ? "Nothing left that none of you has watched. Switch to Just Me to see your next episode."
        : prefs.skipFillerNext
        ? "You've finished every canon episode." + (skipped.size ? " Skipped episodes are marked in the list." : "")
        : "You've been through every episode.";
      return;
    }
    var kind = kindOf(ep);
    $("deck-card").dataset.kind = kind;
    $("deck-arc").textContent = ep.arc;
    $("deck-kind").textContent = kind === "filler" ? "Filler" : "Canon";
    $("deck-must").hidden = !mustWatch(ep.number);
    $("deck-card").classList.toggle("must", !!mustWatch(ep.number));
    $("deck-num").textContent = "Episode " + ep.number;
    $("deck-title").textContent = ep.title;
    $("deck-desc").textContent = ep.desc || "";
    var hide = prefs.shield && !deck.revealed[ep.number];
    $("deck-card").classList.toggle("is-hidden-title", hide);
    $("deck-desc").setAttribute("aria-hidden", String(hide)); // a screen reader shouldn't read out a hidden summary
    $("deck-card").classList.toggle("is-hidden-arc", hide && !arcStarted(arcOf[ep.number - 1]));
    $("deck-label").textContent = (us ? "Up next for all of you" : "Up next") + (hide ? " · tap to reveal" : "");
    var already = sync.roomId && !us ? othersWho(ep.number) : [];
    // together: episodes before this one that you still need (the others have seen them)
    var catchUp = us ? upcoming(TOTAL).filter(function (e) { return e.number < ep.number; }).map(function (e) { return e.number; }) : [];
    $("deck-hint").textContent = (kind === "filler" ? "Anime-only. Safe to skip." : "Part of the manga's story.") +
      (already.length ? " " + nameList(already) + " already watched it." : "") +
      (catchUp.length ? " You still need Ep " + toRanges(catchUp).map(rangeLabel).join(", ") + " on your own." : "");
    var fresh = newSongs(ep.number);
    $("deck-song").hidden = !fresh.length;
    if (fresh.length) {
      var songLine = fresh.length === 2 ? "New opening and ending!" : fresh[0] === "op"
        ? "New opening: " + SONG_LIST.op[songIndex("op", ep.number)][2] : "New ending: " + SONG_LIST.ed[songIndex("ed", ep.number)][2];
      if ($("deck-song").dataset.line !== songLine) { // (re)built only when it changes, so the note keeps bopping
        $("deck-song").dataset.line = songLine;
        $("deck-song").textContent = "";
        var note = document.createElement("span"); note.className = "note"; note.textContent = "🎵";
        $("deck-song").appendChild(note);
        $("deck-song").appendChild(document.createTextNode(songLine));
      }
    }
    $("deck-find").setAttribute("aria-label", "Show episode " + ep.number + " in the list");
  }

  /** "watched" or "skipped": the card flies off and the next one comes up. */
  function deckAct(state) {
    var ep = deckUpcoming(1)[0];
    if (!ep || deckBusy) return;
    var n = ep.number, before = stateOf(n);
    var lastBefore = profile[LAST] ? { n: profile[LAST].n, at: profile[LAST].at } : null;
    var card = $("deck-card");
    deckBusy = true;
    buzz(state === "watched" ? 12 : 6);
    resetTilt();
    var useKamui = state === "skipped" && themeOf(prefs.theme).id === "sharingan" && !reduceMotion();
    if (state === "watched") watchedJutsu($("deck-watch"));
    card.classList.add(state === "watched" ? "fly-right" : "fly-left"); // the stamp lands, then it flies (or, skipped, vanishes in smoke)
    if (useKamui) { card.classList.add("kamui"); setTimeout(function () { kamui(card); }, 90); } // Sharingan theme: Kamui's vortex
    else if (state === "skipped") setTimeout(function () { substitution(card); }, 150);
    setTimeout(function () {
      withCelebration(function () {
        setState(n, state);
        recordChanges([n]);
        shareIfTogether([n]);
        if (state === "watched") noteWatched(n);
        updateArcProgress();
      });
      syncRow(n - 1);
      card.classList.remove("fly-right", "fly-left", "kamui");
      showRatePrompt(state === "watched" ? n : 0);
      deckBusy = false;
      updateProgress();
      applyFilters();
      if (!reduceMotion()) {
        replay(card, "enter");
        replay($("deck"), "advance");
        if (!card.classList.contains("is-hidden-title")) wordsIn($("deck-desc"));
        setTimeout(function () { card.classList.remove("enter"); $("deck").classList.remove("advance"); }, 850);
      }
      toast((state === "watched" ? "Watched" : "Skipped") + " episode " + n, "Undo", function () {
        setState(n, before);
        recordChanges([n]);
        shareIfTogether([n]);
        syncRow(n - 1);
        if (state === "watched") { // you didn't watch it after all: put "last watched" back
          if (lastBefore) profile[LAST] = lastBefore; else delete profile[LAST];
          saveProfile();
        }
        if (ratePrompt.n === n) showRatePrompt(0);
        updateProgress();
        applyFilters();
      });
    }, reduceMotion() ? 0 : 460);
  }

  // With a mouse, the card tilts toward the pointer
  function resetTilt() {
    var card = $("deck-card");
    card.classList.remove("tilting");
    ["--rx", "--ry", "--gx", "--gy"].forEach(function (v) { card.style.removeProperty(v); });
  }
  function initTilt() {
    var card = $("deck-card");
    if (!window.matchMedia || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    card.addEventListener("pointermove", function (e) {
      if (deckBusy || reduceMotion()) return;
      var r = card.getBoundingClientRect();
      var x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      var y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      card.classList.add("tilting");
      card.style.setProperty("--ry", ((x - 0.5) * 7).toFixed(2) + "deg");
      card.style.setProperty("--rx", ((0.5 - y) * 6).toFixed(2) + "deg");
      card.style.setProperty("--gx", (x * 100).toFixed(1) + "%");
      card.style.setProperty("--gy", (y * 100).toFixed(1) + "%");
    });
    card.addEventListener("pointerleave", resetTilt);
  }

  // ---------- Startup animation ----------
  var SPLASH_MS = document.documentElement.getAttribute("data-splash") === "summon" ? 1800 : 1500; // when it gives way (matches styles.css)
  var splash = { done: false, queue: [] };
  /** Runs fn now, or as the startup animation gives way to the app. */
  function whenSplashDone(fn) { if (splash.done) fn(); else splash.queue.push(fn); }
  function finishSplash() {
    if (splash.done) return;
    splash.done = true;
    var q = splash.queue; splash.queue = [];
    q.forEach(function (fn) { fn(); });
  }
  function initSplash() {
    var el = $("splash");
    if (!el || getComputedStyle(el).display === "none") { if (el) el.remove(); finishSplash(); return; }
    // Under the eye: your streak and what's next
    var st = streaks(myLogAll()), next = nextEpisode(), bits = [];
    if (st.current) bits.push("🔥 " + plural(st.current, "day") + (st.current > 1 ? " in a row" : ""));
    bits.push(next ? "Next: " + (SHIPPUDEN ? "Shippūden " : "") + "Ep " + next.number : "All caught up!");
    var bday = todayBirthday();
    if (bday) bits.unshift("🎂 " + bday.name + "'s birthday");
    $("splash-greet").textContent = bits.join(" · ");
    var elapsed = Date.now() - (window.NF_SPLASH_START || Date.now());
    var t1 = setTimeout(finishSplash, Math.max(0, SPLASH_MS - elapsed));
    var t2 = setTimeout(function () { el.remove(); }, Math.max(0, SPLASH_MS + 550 - elapsed));
    el.addEventListener("click", function () { // tap to skip
      clearTimeout(t1); clearTimeout(t2);
      el.classList.add("skip");
      finishSplash();
      setTimeout(function () { el.remove(); }, 220);
    });
  }

  // The leaf logo draws itself; tap it for a spin
  function drawLeaf(mark, duration) {
    var path = mark && mark.querySelector("path");
    if (!path || !path.animate || !path.getTotalLength || reduceMotion()) return;
    var len = path.getTotalLength();
    path.style.strokeDasharray = len;
    path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
      { duration: duration || 1300, easing: "cubic-bezier(.5, 0, .2, 1)" }).onfinish = function () { path.style.strokeDasharray = ""; };
  }
  function initLogo() {
    var mark = document.querySelector(".top .app-mark");
    drawLeaf(mark);
    mark.addEventListener("click", function () { replay(mark, "spin"); });
  }
  function initDeck() {
    initTilt();
    $("deck-watch").addEventListener("click", function () { deckAct("watched"); });
    $("deck-skip").addEventListener("click", function () { deckAct("skipped"); });
    $("deck-find").addEventListener("click", function () {
      var ep = nextEpisode();
      if (!ep) return;
      if (prefs.shield && !deck.revealed[ep.number]) { // first tap reveals
        deck.revealed[ep.number] = true;
        releaseJutsu($("deck-card"), $("deck-title"));
        renderDeck();
        return;
      }
      jumpTo(ep, { kunai: true });
    });
  }

  /** Scrolls the list to an episode, adjusting filters/search if they hide it. */
  function jumpTo(ep, opts) {
    var i = ep.number - 1;
    closeAllSheets();
    if (!isArcOpen(arcOf[i])) setArcOpen(arcOf[i], true, true);
    // Make sure the target is visible: clear search / enable its type if needed.
    if (!isVisible(i)) {
      if (prefs.hideWatched && watched.has(ep.number)) {
        prefs.hideWatched = false;
        $("hide-watched").checked = false;
        savePrefs();
      }
      if (!matchesQuery(i)) { $("search").value = ""; query = ""; }
      if (!showsKind(kindOf(ep))) { prefs.show = "all"; savePrefs(); syncShowButtons(); }
      applyFilters();
      toast("Showing all episodes so you can see episode " + ep.number);
    }
    var li = rows[i].li;
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Off-screen arcs normally aren't drawn (faster), so their heights are estimates. Draw them all
    // for the jump, so the scroll lands on the real position.
    var html = document.documentElement;
    html.classList.add("jumping");
    void li.offsetTop; // lay everything out now
    clearTimeout(jumpTo.timer);
    jumpTo.timer = setTimeout(function () { html.classList.remove("jumping"); }, 1200);
    li.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    li.classList.remove("is-highlight");
    void li.offsetWidth; // restart animation
    li.classList.add("is-highlight");
    rows[i].input.focus({ preventScroll: true });
    if (opts && opts.kunai && !reduce) afterScroll(function () { throwKunai(li); });
  }

  // ---------- Reset (two-step confirm) ----------
  function showResetConfirm(show, quiet) {
    $("reset-button").hidden = show;
    $("reset-confirm").hidden = !show;
    if (quiet) return;
    if (show) ($("reset-yes").hidden ? $("reset-cancel") : $("reset-yes")).focus();
    else $("reset-button").focus();
  }
  function doReset() {
    var cleared = sorted(watched).concat(sorted(skipped));
    watched.clear();
    skipped.clear();
    recordChanges(cleared);
    for (var i = 0; i < TOTAL; i++) syncRow(i);
    updateProgress();
    applyFilters();
    showResetConfirm(false, true);
    closeDialog($("menu-sheet"));
    if (cleared.length) amaterasu();
    toast(CUR.short + " progress reset");
  }

  // ---------- Spoiler shield ----------
  /** You've watched or skipped at least one episode of this arc (its name is no spoiler). */
  function arcStarted(a) {
    return a.numbers.some(function (n) { return watched.has(n) || skipped.has(n); });
  }
  function applyShield() {
    document.body.classList.toggle("shield", !!prefs.shield);
    mapCells.guide.forEach(function (cell, i) { // map tooltips
      var ep = EPISODES[i];
      cell.title = "Ep " + ep.number + (prefs.shield && !watched.has(ep.number) ? "" : " · " + ep.title);
    });
    renderDeck();
  }

  // ---------- Arc complete! ----------
  /** The confetti card. rank: show the headband for a new rank (-1 for none). */
  var celebrateCard = null;
  function showCelebration(title, text, rank, card) {
    $("celebrate-title").textContent = title;
    $("celebrate-text").textContent = text;
    var hasRank = rank >= 0 && !card; // a new jutsu card takes the headband's place
    celebrateCard = card || null;
    $("celebrate-emoji").hidden = hasRank || !!card;
    $("celebrate-rank").hidden = !hasRank;
    if (hasRank) fillEmblem($("celebrate-rank"), rank);
    $("celebrate-card").hidden = !card;
    $("celebrate-card").textContent = "";
    if (card) $("celebrate-card").appendChild(cardEl(card));
    $("celebrate-quiz").hidden = !card;
    $("celebrate-share").hidden = !hasRank;
    openDialog($("celebrate-sheet"), $("celebrate-ok"));
    buzz(hasRank ? [18, 60, 18, 60, 40] : [14, 50, 28]);
    confetti($("confetti"), hasRank);
  }
  function celebrate(a, rankUp) {
    if (window.NF_NO_CELEBRATION) return; // automated tests that tick through whole arcs
    var rated = a.numbers.filter(function (n) { return ratings[n]; });
    var avg = rated.length ? rated.reduce(function (sum, n) { return sum + ratings[n]; }, 0) / rated.length : 0;
    var idx = arcs.indexOf(a), next = arcs[idx + 1];
    var w = a.numbers.filter(function (n) { return watched.has(n); }).length;
    var up = rankUp >= 0 ? rankUp : -1;
    checkCards(); // (progress may not be redrawn yet)
    var card = CARDS.filter(function (c) { return c.def.arc === a.name && pendingCards.indexOf(c) !== -1; })[0];
    if (card) pendingCards.splice(pendingCards.indexOf(card), 1); // shown here instead of announced
    showCelebration(a.name + " complete!", w + " episode" + (w === 1 ? "" : "s") + " watched" +
      (avg ? " · your average ★ " + avg.toFixed(1) : "") + (next ? ". Next up: " + (prefs.shield && !arcStarted(next) ? "the next arc" : next.name) + "." : ". That's the whole series!") +
      (up !== -1 ? " And you're now " + (/^[AEIOU]/.test(RANKS[up].name) ? "an " : "a ") + RANKS[up].name + "!" : "") +
      (card ? " New jutsu card: " + card.def.jutsu + "!" : ""), up, card);
  }
  /** Confetti from the middle of the card. leaves: for a new rank, leaves drift down as well. */
  function confetti(canvas, leaves) {
    if (reduceMotion() || !canvas.getContext) return;
    var ctx = canvas.getContext("2d");
    var w = canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1);
    var h = canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1);
    var colors = ["#f68b22", "#ffb800", "#34c759", "#ff3b30", "#007aff", "#ffffff"];
    var bits = [], dpr = window.devicePixelRatio || 1, life = leaves ? 4600 : 3200;
    var greens = ["#34c759", "#2f9e44", "#8ce99a", "#51cf66", "#f08c00"];
    if (leaves) for (var k = 0; k < 44; k++) {
      bits.push({ leaf: true, x: Math.random() * w, y: -Math.random() * h * 0.5, vy: h * (0.0035 + Math.random() * 0.004),
        sway: (12 + Math.random() * 26) * dpr, phase: Math.random() * 6.3, s: (7 + Math.random() * 7) * dpr,
        r: Math.random() * 6.3, vr: (Math.random() - 0.5) * 0.08, c: greens[k % greens.length] });
    }
    for (var i = 0; i < (leaves ? 70 : 140); i++) {
      bits.push({ x: w / 2 + (Math.random() - 0.5) * w * 0.3, y: h * 0.35, vx: (Math.random() - 0.5) * w * 0.02,
        vy: -Math.random() * h * 0.02 - h * 0.005, s: (4 + Math.random() * 6) * (window.devicePixelRatio || 1),
        r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: colors[i % colors.length] });
    }
    var start = performance.now();
    (function frame(now) {
      var t = now - start;
      ctx.clearRect(0, 0, w, h);
      bits.forEach(function (b) {
        ctx.save();
        if (b.leaf) { // a leaf drifts down, swaying and turning
          b.y += b.vy; b.r += b.vr;
          ctx.translate(b.x + Math.sin(t / 420 + b.phase) * b.sway, b.y);
          ctx.rotate(b.r + Math.sin(t / 300 + b.phase) * 0.5);
          ctx.globalAlpha = Math.max(0, Math.min(1, (life - t) / 900));
          ctx.fillStyle = b.c;
          ctx.beginPath();
          ctx.moveTo(0, -b.s);
          ctx.quadraticCurveTo(b.s * 0.85, -b.s * 0.1, 0, b.s);
          ctx.quadraticCurveTo(-b.s * 0.85, -b.s * 0.1, 0, -b.s);
          ctx.fill();
          ctx.strokeStyle = "rgba(0, 0, 0, 0.18)"; ctx.lineWidth = dpr;
          ctx.beginPath(); ctx.moveTo(0, -b.s * 0.7); ctx.lineTo(0, b.s * 1.25); ctx.stroke();
        } else {
          b.vy += h * 0.0006; b.x += b.vx; b.y += b.vy; b.r += b.vr;
          ctx.translate(b.x, b.y); ctx.rotate(b.r);
          ctx.globalAlpha = Math.max(0, 1 - t / 3200);
          ctx.fillStyle = b.c; ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
        }
        ctx.restore();
      });
      if (t < life && $("celebrate-sheet").open) requestAnimationFrame(frame); else ctx.clearRect(0, 0, w, h);
    })(start);
  }

  // ---------- Naruto Wrapped ----------
  function wrappedData() {
    var list = sorted(watched);
    var times = list.map(function (n) { return changedAt[n]; }).filter(Boolean);
    var first = times.length ? Math.min.apply(null, times) : 0;
    var days = first ? Math.max(1, Math.ceil((Date.now() - first) / 864e5)) : 0;
    var top = Object.keys(ratings).map(Number).sort(function (a, b) { return ratings[b] - ratings[a] || a - b; }).slice(0, 3);
    // favorite arc: best average (2+ ratings), else the one you watched most of
    var bestArc = null, bestScore = -1;
    arcs.forEach(function (a) {
      var r = a.numbers.filter(function (n) { return ratings[n]; });
      var score = r.length >= 2 ? 10 + r.reduce(function (sum, n) { return sum + ratings[n]; }, 0) / r.length
        : a.numbers.filter(function (n) { return watched.has(n); }).length / 1000;
      if (score > bestScore && a.numbers.some(function (n) { return watched.has(n); })) { bestScore = score; bestArc = a; }
    });
    var people = partners().map(function (m) {
      var both = Object.keys(ratings).map(Number).filter(function (n) { return m.r[n]; });
      var agree = both.filter(function (n) { return m.r[n] === ratings[n]; }).length;
      var diff = both.slice().sort(function (a, b) { return Math.abs(m.r[b] - ratings[b]) - Math.abs(m.r[a] - ratings[a]); })[0];
      return { m: m, both: both.length, agree: agree, diff: diff && Math.abs(m.r[diff] - ratings[diff]) >= 2 ? diff : 0 };
    });
    var log = myLog(), st = streaks(log), counts = {}, react = "";
    Object.keys(notes).forEach(function (k) { var e = notes[k].e; if (e) counts[e] = (counts[e] || 0) + 1; });
    Object.keys(counts).forEach(function (e) { if (!react || counts[e] > counts[react]) react = e; });
    return { count: list.length, hours: Math.round(list.length * MINUTES_PER_EPISODE / 60), days: days,
      top: top, arc: bestArc, favs: favorites.size, skipped: skipped.size, people: people,
      longest: st.longest, best: st.best ? { day: st.best, count: log[st.best].length } : null,
      react: react ? { e: react, count: counts[react] } : null };
  }
  function renderWrapped() {
    var d = wrappedData();
    $("wrapped-who").textContent = profile.name ? profile.name + "'s " + CUR.short : "Your " + CUR.short;
    countUp($("wrapped-count"), d.count, { ms: 1000, delay: 450 });
    $("wrapped-count").nextElementSibling.textContent = d.count === 1 ? "episode" : "episodes";
    $("wrapped-hours").nextElementSibling.textContent = d.hours === 1 ? "hour" : "hours";
    countUp($("wrapped-hours"), d.hours, { ms: 1000, delay: 530 });
    countUp($("wrapped-days"), d.days, { ms: 1000, delay: 610 });
    $("wrapped-days-label").textContent = d.days === 1 ? "day" : "days";
    // One bowl of ramen per hour watched: they drop in one by one and steam
    var ramen = $("wrapped-ramen"), bowls = Math.min(d.hours, 24);
    ramen.textContent = "";
    ramen.hidden = !d.hours;
    ramen.setAttribute("aria-label", plural(d.hours, "bowl") + " of ramen, one per hour watched");
    for (var b = 0; b < bowls; b++) {
      var bowl = document.createElement("span");
      bowl.className = "bowl";
      bowl.textContent = "🍜";
      bowl.style.setProperty("--i", b);
      ramen.appendChild(bowl);
    }
    if (d.hours > bowls) {
      var more = document.createElement("span");
      more.className = "bowl-more";
      more.textContent = "+" + (d.hours - bowls);
      more.style.setProperty("--i", bowls);
      ramen.appendChild(more);
    }
    var box = $("wrapped-details");
    box.textContent = "";
    function line(label, value) {
      var p = document.createElement("p");
      p.className = "wrapped-line";
      var l = document.createElement("span"); l.className = "wrapped-label"; l.textContent = label;
      var v = document.createElement("span"); v.className = "wrapped-value"; v.textContent = value;
      p.appendChild(l); p.appendChild(v); box.appendChild(p);
    }
    if (d.top.length) d.top.forEach(function (n, i) {
      line(i === 0 ? "Your top episodes" : "", "★" + ratings[n] + "  Ep " + n + " · " + EPISODES[n - 1].title);
    });
    if (d.arc) line("Favorite arc", d.arc.name);
    if (d.longest >= 2) line("Longest streak", "🔥 " + d.longest + " days in a row");
    if (d.best && d.best.count >= 2) line("Biggest binge", d.best.count + " episodes · " + formatDate(parseDay(d.best.day)));
    if (d.react && d.react.count >= 2) line("Go-to reaction", d.react.e + " × " + d.react.count);
    if (d.favs) line("Favorites", String(d.favs));
    if (d.skipped) line("Episodes skipped", String(d.skipped));
    d.people.forEach(function (p) {
      if (!p.both) return;
      line("You & " + p.m.name, "agree on " + p.agree + " of " + p.both + " shared ratings");
      if (p.diff) line("Biggest debate", "Ep " + p.diff + ": you ★" + ratings[p.diff] + ", " + p.m.name + " ★" + p.m.r[p.diff]);
    });
    if (!d.count) line("", "Watch a few episodes and come back!");
  }
  function shareWrapped() {
    var d = wrappedData();
    var text = (profile.name ? profile.name + "'s" : "My") + " " + CUR.short + " so far: " + d.count + " episodes, about " + d.hours + " hours" +
      (d.days ? " in " + d.days + " day" + (d.days === 1 ? "" : "s") : "") +
      (d.top.length ? ". Top episode: Ep " + d.top[0] + " (★" + ratings[d.top[0]] + ")" : "") +
      (d.arc ? ". Favorite arc: " + d.arc.name : "") + ".";
    if (navigator.share) navigator.share({ title: "My " + CUR.short + " Wrapped", text: text }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast("Copied to the clipboard"); });
  }

  // ---------- Watch calendar & streaks ----------
  var CAL_WEEKS = 18;
  var cal = { selected: "" };
  function pad2(x) { return (x < 10 ? "0" : "") + x; }
  function dayKey(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function parseDay(k) { var p = k.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(d, k) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + k); }
  function startOfToday() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  /** Episodes watched per day, { "2026-11-13": [45, 46] }, from [episode, time] pairs. Marks that
   *  share one time with 2+ others came from Mark Several (or a restore), so they don't count. */
  function dayLog(pairs) {
    var byTime = {}, days = {};
    pairs.forEach(function (p) { (byTime[p[1]] = byTime[p[1]] || []).push(p[0]); });
    Object.keys(byTime).forEach(function (t) {
      if (byTime[t].length >= 3) return;
      var k = dayKey(new Date(Number(t)));
      days[k] = (days[k] || []).concat(byTime[t]);
    });
    Object.keys(days).forEach(function (k) { days[k].sort(function (a, b) { return a - b; }); });
    return days;
  }
  /** Your log for this show (Wrapped is per show). */
  function myLog() {
    var pairs = [];
    watched.forEach(function (n) { if (changedAt[n]) pairs.push([n, changedAt[n]]); });
    return dayLog(pairs);
  }
  /** Your log for the other show, read from its saved data (it doesn't change while this one is open). */
  var otherLogCache = null;
  function otherLog() {
    if (otherLogCache) return otherLogCache;
    var pairs = [];
    if (OTHER) {
      var st = showStorage(OTHER), w = load(st.watched, []) || [], c = load(st.changed, {}) || {};
      if (Array.isArray(w)) w.forEach(function (n) { if (Number.isInteger(n) && typeof c[n] === "number") pairs.push([n, c[n]]); });
    }
    return (otherLogCache = dayLog(pairs));
  }
  /** Two day logs as one: the streak and calendar count both shows. */
  function mergeLogs(a, b) {
    var out = {};
    [a, b].forEach(function (log) { Object.keys(log).forEach(function (k) { out[k] = (out[k] || []).concat(log[k]); }); });
    return out;
  }
  function myLogAll() { return mergeLogs(myLog(), otherLog()); }
  function progressLog(p) {
    var pairs = [];
    Object.keys(p || {}).forEach(function (k) { if (p[k].state === "watched") pairs.push([Number(k), p[k].t]); });
    return dayLog(pairs);
  }
  /** Someone's log for both shows (their streak), or just this show's with only=true. */
  function memberLog(m, only) { return only ? progressLog(m.p) : mergeLogs(progressLog(m.p), progressLog(m.op)); }
  /** current: days in a row up to today (or yesterday, so it lasts until a whole day is missed). */
  function streaks(days) {
    var keys = Object.keys(days).sort(), longest = 0, run = 0, prev = "", best = "";
    keys.forEach(function (k) {
      run = prev && dayKey(addDays(parseDay(prev), 1)) === k ? run + 1 : 1;
      longest = Math.max(longest, run);
      prev = k;
      if (!best || days[k].length > days[best].length) best = k;
    });
    var today = startOfToday(), d = days[dayKey(today)] ? today : addDays(today, -1), current = 0;
    while (days[dayKey(d)]) { current++; d = addDays(d, -1); }
    return { current: current, longest: longest, count: keys.length, best: best, today: !!days[dayKey(today)] };
  }
  function dayName(k) {
    var today = startOfToday();
    if (k === dayKey(today)) return "Today";
    if (k === dayKey(addDays(today, -1))) return "Yesterday";
    var d = parseDay(k), opts = { weekday: "long", month: "short", day: "numeric" };
    if (d.getFullYear() !== today.getFullYear()) opts.year = "numeric";
    return fmtDate(d, opts);
  }
  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  /** The 🔥 chip next to your progress and the count in the menu. */
  var lastStreak = null;
  function updateStreak() {
    var st = streaks(myLogAll()), chip = $("streak-chip");
    var level = st.current >= 30 ? 2 : st.current >= 7 ? 1 : 0; // orange, then blue at a week, then Amaterasu black
    chip.dataset.level = level;
    if (lastStreak !== null && level > (updateStreak.level || 0) && !reduceMotion()) {
      replay(chip, "level-up");
      clearTimeout(updateStreak.timer);
      updateStreak.timer = setTimeout(function () { chip.classList.remove("level-up"); }, 1300);
      buzz([12, 50, 20]);
    }
    updateStreak.level = level;
    updateCloak();
    chip.hidden = !st.current;
    $("streak-count").textContent = st.current;
    chip.classList.toggle("at-risk", !!st.current && !st.today);
    chip.setAttribute("aria-label", plural(st.current, "day") + " in a row" + (level === 2 ? " (black flame)" : level === 1 ? " (blue flame)" : "") +
      (st.current && !st.today ? ". Watch an episode today to keep it going" : "") + ". Open the watch calendar");
    $("menu-streak").textContent = st.current ? "🔥 " + st.current : "";
    if (lastStreak !== null && st.current > lastStreak) {
      pop(chip);
      setTimeout(function () { chip.classList.remove("pop"); }, 900); // then the flame goes back to flickering
    }
    lastStreak = st.current;
  }

  function calLevel(count) { return count >= 5 ? 4 : count >= 3 ? 3 : count; }
  function renderCalendar() {
    var log = myLogAll(), st = streaks(log);
    countUp($("cal-current"), st.current, { ms: 700, delay: 150 });
    countUp($("cal-longest"), st.longest, { ms: 700, delay: 220 });
    countUp($("cal-days"), st.count, { ms: 700, delay: 290 });
    $("cal-days-label").textContent = st.count === 1 ? "day watched" : "days watched";

    var today = startOfToday(), todayKey = dayKey(today);
    var start = addDays(today, -today.getDay() - (CAL_WEEKS - 1) * 7); // a Sunday
    var grid = $("cal-grid"), months = $("cal-months");
    grid.textContent = "";
    months.textContent = "";
    grid.style.setProperty("--weeks", CAL_WEEKS);
    months.style.setProperty("--weeks", CAL_WEEKS);
    if (!cal.selected) cal.selected = todayKey;
    var cells = document.createDocumentFragment(); // built off-page, added in one go
    for (var w = 0; w < CAL_WEEKS; w++) {
      var first = addDays(start, w * 7);
      // a month's name goes above the first week that starts in it (and above the first
      // column, if that month lasts long enough for the name to fit)
      var label = w === 0 ? addDays(first, 14).getMonth() === first.getMonth() : addDays(first, -7).getMonth() !== first.getMonth();
      if (label) {
        var m = document.createElement("span");
        m.textContent = fmtDate(first, { month: "short" });
        m.style.gridColumn = (w + 1) + " / span 3";
        months.appendChild(m);
      }
      for (var i = 0; i < 7; i++) {
        var d = addDays(first, i), k = dayKey(d);
        var cell;
        if (d > today) {
          cell = document.createElement("span");
          cell.className = "cal-cell future";
        } else {
          var eps = log[k] || [];
          cell = document.createElement("button");
          cell.type = "button";
          cell.className = "cal-cell";
          cell.dataset.day = k;
          cell.dataset.level = calLevel(eps.length);
          cell.setAttribute("aria-label", dayName(k) + ": " +
            (eps.length ? plural(eps.length, "episode") : "nothing watched"));
          if (k === todayKey) cell.classList.add("today");
          if (k === cal.selected) { cell.classList.add("selected"); cell.setAttribute("aria-pressed", "true"); }
          else cell.setAttribute("aria-pressed", "false");
        }
        cell.style.cssText = "--w:" + w + ";--d:" + i; // for the wave when the sheet opens
        cells.appendChild(cell);
      }
    }
    grid.appendChild(cells);
    renderCalDay();

    // Everyone's streaks, while sharing
    var people = sync.roomId ? partners() : [];
    $("cal-people").hidden = !people.length;
    var list = $("cal-people-list");
    list.textContent = "";
    if (people.length) [{ name: "You", st: st }].concat(people.map(function (m) { return { name: m.name, st: streaks(memberLog(m)) }; }))
      .forEach(function (p) {
        var row = document.createElement("div");
        row.className = "row";
        var l = document.createElement("span"); l.className = "row-label"; l.textContent = p.name;
        var v = document.createElement("span"); v.className = "row-value";
        v.textContent = (p.st.current ? "🔥 " + p.st.current : "No streak") + " · best " + p.st.longest;
        row.appendChild(l); row.appendChild(v); list.appendChild(row);
      });
  }
  function renderCalDay() {
    var k = cal.selected, eps = myLog()[k] || [], otherEps = otherLog()[k] || [];
    $("cal-day-title").textContent = dayName(k);
    var box = $("cal-day-list");
    box.textContent = "";
    function line(label, value) {
      var row = document.createElement("div");
      row.className = "row";
      var l = document.createElement("span"); l.className = "row-label"; l.textContent = label;
      var v = document.createElement("span"); v.className = "row-value"; v.textContent = value;
      row.appendChild(l); row.appendChild(v); box.appendChild(row);
    }
    function eps2(list) { return "Ep " + toRanges(list.slice().sort(function (a, b) { return a - b; })).map(rangeLabel).join(", "); }
    eps.forEach(function (n) { box.appendChild(topItem(n, ratings[n] ? "★ " + ratings[n] : "")); });
    if (otherEps.length) line("You · " + OTHER.short, eps2(otherEps));
    if (sync.roomId) partners().forEach(function (m) {
      var theirs = progressLog(m.p)[k], theirsOther = progressLog(m.op)[k];
      if (theirs) line(m.name, eps2(theirs));
      if (theirsOther) line(m.name + " · " + OTHER.short, eps2(theirsOther));
    });
    box.hidden = !box.children.length;
    $("cal-day-empty").hidden = !!box.children.length;
    $("cal-day-empty").textContent = k === dayKey(startOfToday()) ? "Nothing watched yet today." : "Nothing watched this day.";
  }
  function initCalendar() {
    $("cal-grid").addEventListener("click", function (e) {
      var cell = e.target.closest(".cal-cell[data-day]");
      if (!cell) return;
      cal.selected = cell.dataset.day;
      Array.prototype.forEach.call(this.querySelectorAll(".cal-cell.selected"), function (c) {
        c.classList.remove("selected");
        c.setAttribute("aria-pressed", "false");
      });
      cell.classList.add("selected");
      cell.setAttribute("aria-pressed", "true");
      renderCalDay();
    });
    function openCalendar() {
      cal.selected = "";
      resetCounts(["cal-current", "cal-longest", "cal-days"]);
      renderCalendar();
      openDialog($("calendar-sheet"));
    }
    $("menu-calendar").addEventListener("click", openCalendar);
    $("streak-chip").addEventListener("click", openCalendar);
  }

  // ---------- Ninja rank & badges ----------
  // Ranks go by canon episodes watched (the headline number).
  // Shippūden has its own ladder (its last rung is every one of its canon episodes).
  var RANKS = SHOW === "shippuden" ? [
    { name: "Genin", at: 0 },
    { name: "Toad Apprentice", at: 25 },
    { name: "Jōnin", at: 70 },
    { name: "Sannin", at: 120 },
    { name: "Sage", at: 180 },
    { name: "Kage", at: 240 },
    { name: "Hero of the Leaf", at: 297 }
  ] : [
    { name: "Academy Student", at: 0 },
    { name: "Genin", at: 10 },
    { name: "Chūnin", at: 40 },
    { name: "Jōnin", at: 75 },
    { name: "ANBU", at: 100 },
    { name: "Kage", at: 120 },
    { name: "Hokage", at: 130 }
  ];
  function canonWatchedBy(has) { return canonEpisodes.filter(function (e) { return has(e.number); }).length; }
  function myCanon() { return canonWatchedBy(function (n) { return watched.has(n); }); }
  function memberCanon(m) { return canonWatchedBy(function (n) { return m.p[n] && m.p[n].state === "watched"; }); }
  function rankFor(count) {
    var r = 0;
    RANKS.forEach(function (k, i) { if (count >= k.at) r = i; });
    return r;
  }
  function myRank() { return rankFor(myCanon()); }
  /** The headband: a cloth band behind a metal plate with your village's symbol. hb: whose (yours by default). */
  function fillEmblem(el, rank, hb) {
    hb = hb || myHeadband();
    if (!el.firstChild) {
      var band = document.createElement("span");
      band.className = "emblem-band";
      var plate = document.createElement("span");
      plate.className = "emblem-plate";
      el.appendChild(band);
      el.appendChild(plate);
    }
    var pl = el.querySelector(".emblem-plate");
    if (pl.dataset.v !== hb.v) { pl.dataset.v = hb.v; pl.textContent = ""; pl.appendChild(symbolEl(hb.v)); }
    el.dataset.rank = rank;
    var col = hbColor(hb);
    if (col) el.style.setProperty("--band", col); else el.style.removeProperty("--band");
    el.classList.toggle("rogue", hb.r);
  }

  // ---------- Your headband ----------
  // Village symbol, cloth color ("rank" follows your rank) and a rogue ninja's scratch. Saved in your
  // profile (both shows), and shared on a shared list as "village.color.0|1".
  var VILLAGES = [["leaf", "Leaf"], ["sand", "Sand"], ["mist", "Mist"], ["cloud", "Cloud"], ["stone", "Stone"], ["sound", "Sound"], ["rain", "Rain"]];
  var HB_PATHS = { // 100 × 100, stroked like the leaf
    sand: "M28 22H72M28 78H72M35 23Q50 50 35 77M65 23Q50 50 65 77M50 36v.1M44 66v.1M56 66v.1",
    mist: "M33 22Q27 50 22 78M49 22Q43 50 38 78M65 22Q59 50 54 78M81 22Q75 50 70 78",
    cloud: "M30 72C14 72 14 50 29 49C28 31 52 26 59 40C73 33 89 45 81 57C92 62 86 74 74 72ZM34 61H70",
    stone: "M12 76L36 36L50 58L62 40L88 76ZM36 36L42 52M62 40L56 54",
    sound: "M27 72a11 9 -20 1 0 22 -4a11 9 -20 1 0 -22 4M48 68V22Q63 28 70 45",
    rain: "M30 24V76M43 24V76M57 24V76M70 24V76"
  };
  var HB_COLORS = [["rank", "Rank", ""], ["navy", "Navy", "#2f5fb3"], ["black", "Black", "#2b2d31"], ["red", "Red", "#c8221d"],
    ["purple", "Purple", "#6b3fa0"], ["green", "Green", "#2f8f4e"], ["pink", "Pink", "#d6457f"], ["orange", "Orange", "#ef7d18"]];
  function villageIds() { return VILLAGES.map(function (v) { return v[0]; }); }
  function cleanHeadband(h) {
    if (!h || typeof h !== "object") return null;
    var v = villageIds().indexOf(h.v) !== -1 ? h.v : "leaf";
    var c = HB_COLORS.some(function (x) { return x[0] === h.c; }) ? h.c : "rank";
    return { v: v, c: c, r: h.r === true };
  }
  function myHeadband() { return cleanHeadband(profile.headband) || { v: "leaf", c: "rank", r: false }; }
  function hbColor(hb) { var x = HB_COLORS.filter(function (k) { return k[0] === hb.c; })[0]; return x ? x[2] : ""; }
  function hbCode(hb) { return hb.v + "." + hb.c + "." + (hb.r ? 1 : 0); }
  function parseHb(code) {
    var m = typeof code === "string" && /^([a-z]{3,8})\.([a-z]{3,8})\.([01])$/.exec(code);
    return m ? cleanHeadband({ v: m[1], c: m[2], r: m[3] === "1" }) : null;
  }
  function hbName(hb) {
    var v = VILLAGES.filter(function (x) { return x[0] === hb.v; })[0][1];
    return (hb.r ? "a scratched-through " : "") + v + " headband" + (hb.c === "rank" ? "" : ", " + hbColorName(hb).toLowerCase() + " cloth");
  }
  function hbColorName(hb) { return HB_COLORS.filter(function (k) { return k[0] === hb.c; })[0][1]; }
  function symbolEl(v) {
    if (v === "leaf") { var leaf = document.querySelector(".app-mark .app-leaf"); if (leaf) return leaf.cloneNode(true); }
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("class", "hb-symbol");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", HB_PATHS[v] || "");
    svg.appendChild(path);
    return svg;
  }
  /** A tiny headband for next to a name. */
  function miniHeadband(hb, rank) {
    var el = document.createElement("span");
    el.className = "mini-hb" + (hb.r ? " rogue" : "");
    el.dataset.rank = rank;
    el.setAttribute("aria-hidden", "true");
    var col = hbColor(hb);
    if (col) el.style.setProperty("--band", col);
    var plate = document.createElement("span");
    plate.className = "mini-plate";
    plate.appendChild(symbolEl(hb.v));
    el.appendChild(plate);
    return el;
  }
  function renderHeadbandSheet() {
    var hb = myHeadband();
    fillEmblem($("hb-preview"), myRank(), hb);
    var desc = hbName(hb);
    $("hb-desc").textContent = desc.charAt(0).toUpperCase() + desc.slice(1);
    var vs = $("hb-villages");
    if (!vs.firstChild) VILLAGES.forEach(function (v) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.v = v[0];
      b.className = "hb-village";
      var plate = document.createElement("span");
      plate.className = "hb-village-plate";
      plate.appendChild(symbolEl(v[0]));
      b.appendChild(plate);
      b.appendChild(document.createTextNode(v[1]));
      vs.appendChild(b);
    });
    Array.prototype.forEach.call(vs.children, function (b) { b.setAttribute("aria-checked", String(b.dataset.v === hb.v)); });
    var cs = $("hb-colors");
    if (!cs.firstChild) HB_COLORS.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", c[0] === "rank" ? "Rank color (changes as you rank up)" : c[1]);
      b.dataset.c = c[0];
      b.className = "hb-color" + (c[0] === "rank" ? " rank" : "");
      if (c[2]) b.style.setProperty("--sw", c[2]);
      if (c[0] === "rank") b.textContent = "Rank";
      cs.appendChild(b);
    });
    Array.prototype.forEach.call(cs.children, function (b) { b.setAttribute("aria-checked", String(b.dataset.c === hb.c)); });
    $("hb-rogue").checked = hb.r;
  }
  function setHeadband(change) {
    var before = myHeadband();
    profile.headband = cleanHeadband(Object.assign({}, before, change));
    saveProfile(); // and tells a shared list
    renderHeadbandSheet();
    if (!reduceMotion()) replay($("hb-preview"), change.v ? "restrike" : "retie");
    updateRank();
    if ($("rank-sheet").open) renderRankSheet();
    $("race-rows").dataset.key = ""; // rebuilt with the new headband
    renderRace();
  }
  function openHeadband() {
    renderHeadbandSheet();
    openDialog($("headband-sheet"));
  }

  // Each show has its own badges (Shippūden's ids start with "s-"); the streak and binge badges
  // count both shows, so they're shared.
  var MAIN_ARCS = SHOW === "shippuden"
    ? [["Kazekage Rescue Mission", "🏜️"], ["Pain's Assault", "🌧️"], ["Five Kage Summit", "🗻"], ["Fourth Shinobi World War: Climax", "⚔️"], ["Kaguya Ōtsutsuki Strikes", "🌕"]]
    : [["Land of Waves", "🌉"], ["Chūnin Exams", "📜"], ["Konoha Crush", "🏯"], ["Search for Tsunade", "🐸"], ["Sasuke Recovery Mission", "🌀"]];
  function arcNamed(name) { return arcs.filter(function (a) { return a.name === name; })[0]; }
  function arcsNamed(name) { return arcs.filter(function (a) { return a.name === name; }); } // an arc can come back after a filler arc
  var P = CUR.badgePrefix;
  var BADGES = [{ id: P + "first", icon: SHIPPUDEN ? "🎒" : "🍃", name: SHIPPUDEN ? "Homecoming" : "First Mission",
    desc: SHIPPUDEN ? "Watch your first Shippūden episode" : "Watch your first episode", test: function (s) { return s.watched >= 1; } }]
    .concat(MAIN_ARCS.map(function (x, i) {
      return { id: P + "arc" + (i + 1), icon: x[1], name: x[0], arc: x[0], desc: "Finish the arc", test: function () {
        var parts = arcsNamed(x[0]);
        return !!parts.length && parts.every(arcDone) && parts.some(function (a) { return a.numbers.some(function (n) { return watched.has(n); }); });
      } };
    }))
    .concat([
      { id: "streak3", icon: "🔥", name: "Warming Up", desc: "Watch 3 days in a row", test: function (s) { return s.longest >= 3; } },
      { id: "streak7", icon: "☄️", name: "Will of Fire", desc: "Watch 7 days in a row", test: function (s) { return s.longest >= 7; } },
      { id: "streak30", icon: "🌋", name: "Unstoppable", desc: "Watch 30 days in a row", test: function (s) { return s.longest >= 30; } },
      { id: "binge", icon: "🍜", name: "Ramen Binge", desc: "Watch 5 episodes in one day", test: function (s) { return s.bestDay >= 5; } },
      { id: P + "critic", icon: "⭐", name: "Critic", desc: "Rate 25 episodes", test: function (s) { return s.rated >= 25; } },
      { id: P + "notes", icon: "💬", name: "Storyteller", desc: "React to or note 10 episodes", test: function (s) { return s.notes >= 10; } },
      { id: P + "dodger", icon: "💨", name: "Filler Dodger", desc: "Skip 10 filler episodes", test: function (s) { return s.fillerSkipped >= 10; } },
      { id: P + "fillerfan", icon: "🍡", name: "Filler Fan", desc: "Watch 25 filler episodes", test: function (s) { return s.fillerWatched >= 25; } },
      { id: P + "team", icon: "🤝", name: SHIPPUDEN ? "Team Kakashi" : "Team 7", desc: "Share 10 watched episodes with someone on your list", test: function (s) { return s.shared >= 10; } },
      { id: P + "quiz", icon: "🎓", name: "Top of the Class", desc: "Get every question right in an arc quiz", test: function (s) { return s.aced >= 1; } },
      { id: P + "quizall", icon: "📚", name: "The Professor", desc: "Ace every arc quiz", test: function (s) { return CARDS.length > 0 && s.aced >= CARDS.length; } },
      { id: P + "cards", icon: "🃏", name: "Jutsu Master", desc: "Collect every jutsu card", test: function (s) { return CARDS.length > 0 && s.cards >= CARDS.length; } },
      { id: P + "hokage", icon: "👑", name: SHIPPUDEN ? "Hero of the Leaf" : "Hokage", desc: "Watch every canon episode", test: function (s) { return s.canon >= canonEpisodes.length; } },
      { id: P + "believe", icon: "🍥", name: "Believe It!", desc: "Get through all " + TOTAL + " episodes (watched or skipped)", test: function (s) { return s.through >= TOTAL; } }
    ]);
  function badgeStats() {
    var log = myLogAll(), st = streaks(log), bestDay = 0; // streaks and binges count both shows
    Object.keys(log).forEach(function (k) { bestDay = Math.max(bestDay, log[k].length); });
    var fillerSkipped = 0, fillerWatched = 0, shared = 0;
    skipped.forEach(function (n) { if (kindOf(EPISODES[n - 1]) === "filler") fillerSkipped++; });
    watched.forEach(function (n) {
      if (kindOf(EPISODES[n - 1]) === "filler") fillerWatched++;
      if (sync.roomId && othersWho(n).length) shared++;
    });
    return { watched: watched.size, canon: myCanon(), longest: st.longest, bestDay: bestDay, rated: Object.keys(ratings).length,
      notes: Object.keys(notes).length, fillerSkipped: fillerSkipped, fillerWatched: fillerWatched, shared: shared,
      through: watched.size + skipped.size, cards: CARDS.filter(cardEarned).length,
      aced: CARDS.filter(function (c) { return profile.quiz[c.id] === 3; }).length };
  }
  var badgesReady = false;
  /** Saves newly earned badges (they stay earned) and announces them, except on startup. */
  function checkBadges() {
    checkCards();
    if (!profile.badges || typeof profile.badges !== "object") profile.badges = {};
    var s = badgeStats(), fresh = [];
    BADGES.forEach(function (b) {
      if (!profile.badges[b.id] && b.test(s)) { profile.badges[b.id] = Date.now(); fresh.push(b); }
    });
    if (fresh.length) {
      saveProfile();
      if (badgesReady) badgePop(fresh);
      if ($("rank-sheet").open) renderRankSheet();
    }
    badgesReady = true;
  }
  function badgeCount() { return Object.keys(profile.badges || {}).length; }
  function badgeName(b) { // a future arc's name is a spoiler while the shield is on
    return b.arc && prefs.shield && !profile.badges[b.id] && !arcStarted(arcNamed(b.arc)) ? "" : b.name;
  }
  var badgePopTimer = null;
  function badgePop(list, text) {
    var el = $("badge-pop");
    $("badge-pop-icon").textContent = list[0].icon;
    $("badge-pop-text").textContent = text || (list.length === 1 ? "Badge earned: " + (badgeName(list[0]) || "a new arc") : list.length + " badges earned");
    el.hidden = false;
    // a popover sits in the top layer, above any open sheet
    if (el.showPopover) { try { if (!el.matches(":popover-open")) el.showPopover(); } catch (e) { /* not supported */ } }
    replay(el, "show");
    buzz([10, 40, 16]);
    clearTimeout(badgePopTimer);
    badgePopTimer = setTimeout(hideBadgePop, 4000);
  }
  // ---------- Jutsu cards & arc quizzes ----------
  // One card per main story arc (data/extras.js). Finishing the arc unlocks the card and its quiz,
  // three questions about that arc only. Cards stay collected, like badges.
  var CARDS = (EXTRA.cards || []).map(function (c, i) { return { id: CUR.badgePrefix + "card" + (i + 1), no: i + 1, def: c }; });
  function cardEarned(c) { return !!profile.cards[c.id]; }
  /** The arc (every part of it) is finished, and you watched some of it. */
  function cardReady(c) {
    var parts = arcsNamed(c.def.arc);
    return !!parts.length && parts.every(arcDone) && parts.some(function (a) { return a.numbers.some(function (n) { return watched.has(n); }); });
  }
  var cardsReady = false, pendingCards = [];
  function checkCards() {
    var fresh = CARDS.filter(function (c) { return !cardEarned(c) && cardReady(c); });
    if (fresh.length) {
      fresh.forEach(function (c) { profile.cards[c.id] = Date.now(); });
      saveProfile();
      if (cardsReady) { pendingCards = pendingCards.concat(fresh); setTimeout(announceCards, 0); } // unless the arc's celebration shows it
      if ($("cards-sheet").open) renderCards();
    }
    cardsReady = true;
    $("menu-cards-value").textContent = CARDS.filter(cardEarned).length + " of " + CARDS.length;
  }
  function announceCards() {
    if (!pendingCards.length) return;
    if (!$("badge-pop").hidden) { setTimeout(announceCards, 4300); return; } // after the badge
    var list = pendingCards;
    pendingCards = [];
    badgePop(list.map(function (c) { return { icon: c.def.icon }; }), list.length === 1 ? "Jutsu card unlocked: " + list[0].def.jutsu : list.length + " jutsu cards unlocked");
  }
  /** The arc's name, unless the spoiler shield hides an arc you haven't started. */
  function cardArcName(c) {
    var first = arcsNamed(c.def.arc)[0];
    return prefs.shield && !cardEarned(c) && first && !arcStarted(first) ? "a later arc" : c.def.arc;
  }
  function mk(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function cardEl(c) {
    var el = mk("div", "jutsu-card");
    el.appendChild(mk("span", "jc-no", "No. " + c.no));
    if (!cardEarned(c)) {
      el.classList.add("locked");
      el.appendChild(mk("span", "jc-lock", "?"));
      el.appendChild(mk("span", "jc-arc", "Finish " + cardArcName(c)));
      el.setAttribute("aria-label", "Card " + c.no + ", locked. Finish " + cardArcName(c) + " to unlock it.");
      return el;
    }
    var d = c.def;
    el.style.setProperty("--c1", d.colors[0]);
    el.style.setProperty("--c2", d.colors[1]);
    el.appendChild(mk("span", "jc-icon", d.icon)).setAttribute("aria-hidden", "true");
    el.appendChild(mk("span", "jc-name", d.jutsu));
    el.appendChild(mk("span", "jc-kanji", d.jp)).setAttribute("lang", "ja");
    el.appendChild(mk("span", "jc-user", d.user));
    el.appendChild(mk("span", "jc-desc", d.desc));
    el.appendChild(mk("span", "jc-arc", d.arc.replace("Fourth Shinobi World War: ", "The War: ")));
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", "Card " + c.no + ": " + d.jutsu + " (" + d.jp + "), " + d.user + ". " + d.desc + " From " + d.arc + ".");
    return el;
  }
  function quizLabel(c) {
    var best = profile.quiz[c.id];
    return best === 3 ? "✓ Quiz aced" : best != null ? "Quiz: " + best + " of 3 · Retry" : "Take the Quiz";
  }
  function renderCards() {
    var have = CARDS.filter(cardEarned).length, aced = CARDS.filter(function (c) { return profile.quiz[c.id] === 3; }).length;
    $("cards-count").textContent = have + " of " + CARDS.length + " collected" + (have ? " · " + aced + " quiz" + (aced === 1 ? "" : "zes") + " aced" : "");
    var grid = $("card-grid");
    grid.textContent = "";
    CARDS.forEach(function (c, i) {
      var slot = mk("div", "card-slot");
      slot.style.setProperty("--i", i);
      var card = cardEl(c);
      slot.appendChild(card);
      if (cardEarned(c)) {
        card.tabIndex = 0;
        card.addEventListener("click", function () { replay(card, "spin"); });
        var q = mk("button", "card-quiz" + (profile.quiz[c.id] === 3 ? " aced" : ""), quizLabel(c));
        q.type = "button";
        q.dataset.card = c.id;
        q.setAttribute("aria-label", c.def.arc + " quiz. " + quizLabel(c));
        slot.appendChild(q);
      }
      grid.appendChild(slot);
    });
  }
  function openCards() {
    renderCards();
    openDialog($("cards-sheet"));
  }

  var quiz = { card: null, i: 0, right: 0, answered: false };
  function shuffled(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function openQuiz(c) {
    if (!c || !cardEarned(c)) return;
    quiz = { card: c, i: 0, right: 0, answered: false, marks: [] };
    $("quiz-title").textContent = c.def.arc + " Quiz";
    $("quiz-play").hidden = false;
    $("quiz-result").hidden = true;
    renderQuestion();
    openDialog($("quiz-sheet"));
  }
  function renderQuizSteps() {
    Array.prototype.forEach.call(document.querySelectorAll("#quiz-play .quiz-steps i"), function (dot, k) {
      dot.className = quiz.marks[k] || (k === quiz.i ? "now" : "");
    });
  }
  function renderQuestion() {
    var q = quiz.card.def.quiz[quiz.i];
    quiz.answered = false;
    $("quiz-step").textContent = "Question " + (quiz.i + 1) + " of " + quiz.card.def.quiz.length;
    $("quiz-question").textContent = q[0];
    var box = $("quiz-choices");
    box.textContent = "";
    shuffled([1, 2, 3]).forEach(function (k, pos) {
      var b = mk("button", "quiz-choice", q[k]);
      b.type = "button";
      b.style.setProperty("--i", pos);
      b.addEventListener("click", function () { quizAnswer(b, k === 1, q[1]); });
      box.appendChild(b);
    });
    $("quiz-feedback").textContent = "";
    $("quiz-feedback").className = "quiz-feedback";
    $("quiz-next").hidden = true;
    renderQuizSteps();
    if (!reduceMotion()) replay(box, "deal");
  }
  function quizAnswer(btn, right, answer) {
    if (quiz.answered) return;
    quiz.answered = true;
    Array.prototype.forEach.call($("quiz-choices").children, function (b) {
      b.disabled = true;
      if (b.textContent === answer) b.classList.add("right");
    });
    if (!right) btn.classList.add("wrong");
    else quiz.right++;
    quiz.marks[quiz.i] = right ? "right" : "wrong";
    renderQuizSteps();
    $("quiz-feedback").textContent = right ? "Correct!" : "Not quite. It's " + answer + ".";
    $("quiz-feedback").className = "quiz-feedback " + (right ? "good" : "bad");
    buzz(right ? 12 : [20, 40, 20]);
    var last = quiz.i === quiz.card.def.quiz.length - 1;
    $("quiz-next").textContent = last ? "See Your Score" : "Next Question";
    $("quiz-next").hidden = false;
    $("quiz-next").focus();
  }
  function quizNext() {
    if (!quiz.answered) return;
    quiz.i++;
    if (quiz.i < quiz.card.def.quiz.length) { renderQuestion(); $("quiz-choices").firstChild.focus(); return; }
    var c = quiz.card, score = quiz.right, total = c.def.quiz.length;
    if (!(profile.quiz[c.id] >= score)) { profile.quiz[c.id] = score; saveProfile(); }
    $("quiz-play").hidden = true;
    $("quiz-result").hidden = false;
    var sc = $("quiz-score");
    sc.textContent = "";
    for (var k = 0; k < total; k++) {
      var star = mk("span", "quiz-star" + (k < score ? " on" : ""), k < score ? "★" : "☆");
      star.style.setProperty("--i", k);
      sc.appendChild(star);
    }
    sc.setAttribute("aria-label", score + " of " + total + " right");
    sc.setAttribute("role", "img");
    $("quiz-verdict").textContent = score === total ? "Perfect! You were paying attention." : score === total - 1 ? score + " of " + total + ". So close: one more go?"
      : score ? score + " of " + total + ". Maybe a quick rewatch?" : "0 of " + total + ". Were you watching the filler instead?";
    $("quiz-again").hidden = score === total;
    if (score === total) { replay($("quiz-result"), "aced"); buzz([10, 40, 16]); }
    checkBadges();
    if ($("cards-sheet").open) renderCards();
    $("quiz-done").focus();
  }
  function hideBadgePop() {
    var el = $("badge-pop");
    if (el.hidePopover) { try { el.hidePopover(); } catch (e) { /* already hidden */ } }
    el.hidden = true;
  }
  function updateRank() {
    var r = myRank();
    $("rank-name").textContent = RANKS[r].name;
    $("rank-chip").dataset.rank = r;
    var col = hbColor(myHeadband());
    if (col) $("rank-chip").style.setProperty("--band", col); else $("rank-chip").style.removeProperty("--band");
    $("rank-chip").setAttribute("aria-label", "Rank: " + RANKS[r].name + ", " + badgeCount() + " badges. Open Rank and Badges");
    $("menu-rank-value").textContent = RANKS[r].name;
  }
  function renderRankSheet() {
    var c = myCanon(), r = rankFor(c), next = RANKS[r + 1];
    fillEmblem($("rank-emblem"), r);
    $("rank-title").textContent = RANKS[r].name;
    $("rank-next").textContent = next
      ? plural(next.at - c, "more canon episode") + " to " + next.name
      : "The highest rank. Every canon episode watched!";
    var pct = next ? Math.round(((c - RANKS[r].at) / (next.at - RANKS[r].at)) * 100) : 100;
    $("rank-bar").style.width = pct + "%";
    $("rank-bar").setAttribute("aria-valuenow", String(pct));
    var ladder = $("rank-ladder");
    ladder.textContent = "";
    RANKS.forEach(function (k, i) {
      var row = document.createElement("div");
      row.className = "row rank-step" + (i < r ? " done" : i === r ? " current" : "");
      row.style.setProperty("--i", i);
      var dot = document.createElement("span"); dot.className = "rank-step-dot"; dot.setAttribute("aria-hidden", "true");
      var l = document.createElement("span"); l.className = "row-label"; l.textContent = k.name;
      var v = document.createElement("span"); v.className = "row-value";
      v.textContent = i === r ? "You're here" : k.at ? k.at + " canon" : "Start";
      row.appendChild(dot); row.appendChild(l); row.appendChild(v);
      ladder.appendChild(row);
    });
    var people = sync.roomId ? partners() : [];
    $("rank-people").hidden = !people.length;
    var list = $("rank-people-list");
    list.textContent = "";
    if (people.length) [{ name: "You", c: c, b: badgeCount(), hb: myHeadband() }].concat(people.map(function (m) { return { name: m.name, c: memberCanon(m), b: m.b, hb: m.hb }; }))
      .forEach(function (p) {
        var row = document.createElement("div");
        row.className = "row";
        var l = document.createElement("span"); l.className = "row-label person-hb"; l.textContent = p.name;
        l.insertBefore(miniHeadband(p.hb || { v: "leaf", c: "rank", r: false }, rankFor(p.c)), l.firstChild);
        var v = document.createElement("span"); v.className = "row-value";
        v.textContent = RANKS[rankFor(p.c)].name + (typeof p.b === "number" ? " · " + plural(p.b, "badge") : "");
        row.appendChild(l); row.appendChild(v); list.appendChild(row);
      });
    $("badge-count").textContent = BADGES.filter(function (b) { return profile.badges[b.id]; }).length + " of " + BADGES.length;
    var grid = $("award-grid");
    grid.textContent = "";
    BADGES.forEach(function (b) {
      var got = profile.badges[b.id];
      var card = document.createElement(got ? "button" : "div"); // earned ones can be shared
      if (got) card.type = "button";
      card.dataset.id = b.id;
      card.className = "award" + (got ? " earned" : "");
      card.style.setProperty("--i", grid.children.length);
      var icon = document.createElement("span"); icon.className = "award-icon"; icon.textContent = b.icon; icon.setAttribute("aria-hidden", "true");
      var name = document.createElement("span"); name.className = "award-name";
      var shown = badgeName(b);
      name.textContent = shown || "Hidden arc";
      if (!shown) name.classList.add("is-hidden-title");
      var desc = document.createElement("span"); desc.className = "award-desc";
      desc.textContent = got ? "Earned " + formatDate(new Date(got)) : b.desc;
      card.setAttribute("aria-label", (shown || "Hidden arc") + ". " + (got ? "Earned " + formatDate(new Date(got)) + ". Share it" : "Not earned yet: " + b.desc));
      if (!got) card.setAttribute("role", "img");
      card.appendChild(icon); card.appendChild(name); card.appendChild(desc);
      grid.appendChild(card);
    });
  }
  function celebrateRank(r) {
    if (window.NF_NO_CELEBRATION) return;
    var next = RANKS[r + 1];
    showCelebration("Rank up: " + RANKS[r].name + "!",
      plural(myCanon(), "canon episode") + " watched. " + (next ? "Next rank: " + next.name + " at " + next.at + "." : "That's every canon episode. Believe it!"), r);
  }

  // ---------- Watching together: the shared up-next card and the race ----------
  /** "us": the card shows the next episode nobody on the list has watched (or skipped), and marks it for everyone. */
  function deckMode() { return prefs.deckMode === "us" && sync.roomId && partners().length ? "us" : "me"; }
  function seenByOthers(n) { return partners().some(function (m) { return m.p[n] && m.p[n].state !== "none"; }); }
  function deckUpcoming(count) {
    if (deckMode() !== "us") return upcoming(count);
    return upcoming(TOTAL).filter(function (ep) { return !seenByOthers(ep.number); }).slice(0, count);
  }
  function renderDeckMode() {
    var people = sync.roomId ? partners() : [];
    $("deck-mode").hidden = !people.length;
    if (!people.length) return;
    $("deck-mode-us").textContent = people.length === 1 ? "With " + people[0].name : "Together";
    var mode = deckMode();
    Array.prototype.forEach.call($("deck-mode").children, function (b) { b.setAttribute("aria-checked", String(b.dataset.mode === mode)); });
    syncSegment($("deck-mode"));
  }
  /** Marks entries for everyone else too when the card or plan is in "together" mode. */
  function shareIfTogether(numbers) {
    if (deckMode() !== "us" || prefs.together) return; // "We always watch together" already does it
    var entries = {};
    numbers.forEach(function (n) { entries[n] = entryOf(n, changedAt[n] || stamp()); });
    markForOthers(entries);
  }
  function renderRace() {
    var people = sync.roomId ? partners() : [];
    $("race").hidden = !people.length;
    if (!people.length) return;
    var mine = myCanon(), total = canonEpisodes.length;
    var rows = [{ name: "You", c: mine, me: true, hb: myHeadband() }].concat(people.map(function (m) { return { name: m.name, c: memberCanon(m), hb: m.hb }; }));
    var box = $("race-rows");
    var key = rows.map(function (p) { return p.name + " " + (p.hb ? hbCode(p.hb) : "") + " " + rankFor(p.c); }).join("\n");
    if (box.dataset.key !== key) { // someone joined, left or changed their name: rebuild
      box.dataset.key = key;
      box.textContent = "";
      rows.forEach(function (p) {
        var row = document.createElement("span"); row.className = "race-row" + (p.me ? " me" : "");
        var name = document.createElement("span"); name.className = "race-name"; name.textContent = p.name;
        name.insertBefore(miniHeadband(p.hb || { v: "leaf", c: "rank", r: false }, rankFor(p.c)), name.firstChild);
        var track = document.createElement("span"); track.className = "race-track";
        var fill = document.createElement("span"); fill.className = "race-fill"; fill.style.width = "0%";
        track.appendChild(fill);
        var count = document.createElement("span"); count.className = "race-count";
        row.appendChild(name); row.appendChild(track); row.appendChild(count);
        box.appendChild(row);
      });
      void box.offsetWidth; // start the bars at zero so they grow in
    }
    rows.forEach(function (p, i) { // the bars slide to the new numbers
      var row = box.children[i];
      row.querySelector(".race-fill").style.width = (p.c / total * 100) + "%";
      countUp(row.querySelector(".race-count"), p.c, { ms: 500 });
    });
    var lead = rows.slice(1).sort(function (a, b) { return b.c - a.c; })[0];
    var diff = mine - lead.c, text;
    if (people.length === 1) {
      text = diff > 0 ? "You're " + plural(diff, "canon episode") + " ahead of " + lead.name
        : diff < 0 ? lead.name + " is " + plural(-diff, "canon episode") + " ahead"
        : "Neck and neck with " + lead.name;
    } else {
      text = diff > 0 ? "You're in the lead by " + plural(diff, "canon episode") : diff < 0 ? lead.name + " is in the lead" : "You're tied for the lead";
    }
    $("race-text").textContent = text;
    $("race").setAttribute("aria-label", rows.map(function (p) { return p.name + " " + p.c; }).join(", ") + " canon episodes. " + text + ". Open Rank and Badges");
  }

  // ---------- Opening & ending songs ----------
  var SONG_LIST = typeof SONGS !== "undefined" ? SONGS : { op: [], ed: [] }; // data/episodes.js
  function songIndex(kind, n) {
    for (var i = 0; i < SONG_LIST[kind].length; i++) if (n >= SONG_LIST[kind][i][0] && n <= SONG_LIST[kind][i][1]) return i;
    return -1;
  }
  function songText(kind, n) {
    var i = songIndex(kind, n);
    return i === -1 ? "" : (kind === "op" ? "OP " : "ED ") + (i + 1) + " · " + SONG_LIST[kind][i][2];
  }
  /** "New opening" when an episode is the first with a new song (episode 1 doesn't count). */
  function newSongs(n) {
    var out = [];
    ["op", "ed"].forEach(function (kind) {
      var i = songIndex(kind, n);
      if (i > 0 && SONG_LIST[kind][i][0] === n) out.push(kind);
    });
    return out;
  }
  /** The song list is built once; after that only the "Now" marker moves. */
  function renderSongs() {
    var cur = nextEpisode(), now = cur ? cur.number : 0;
    ["op", "ed"].forEach(function (kind) {
      var box = $(kind + "-list");
      if (!box.children.length) SONG_LIST[kind].forEach(function (s, i) {
        var row = document.createElement("div");
        row.className = "row song-row";
        row.style.setProperty("--i", i);
        var main = document.createElement("button");
        main.type = "button";
        main.className = "song-main";
        var num = document.createElement("span"); num.className = "song-num"; num.textContent = i + 1;
        var text = document.createElement("span"); text.className = "song-text";
        var head = document.createElement("span"); head.className = "song-head";
        var title = document.createElement("span"); title.className = "song-title"; title.textContent = s[2];
        var pill = document.createElement("span"); pill.className = "song-now";
        var eq = document.createElement("span"); eq.className = "eq"; eq.setAttribute("aria-hidden", "true");
        eq.appendChild(document.createElement("i")); eq.appendChild(document.createElement("i")); eq.appendChild(document.createElement("i"));
        pill.appendChild(eq);
        pill.appendChild(document.createTextNode("Now"));
        head.appendChild(title); head.appendChild(pill);
        var sub = document.createElement("span"); sub.className = "song-sub";
        sub.textContent = (s[3] ? "“" + s[3] + "” · " : "") + s[4] + " · Ep " + s[0] + "–" + s[1];
        text.appendChild(head); text.appendChild(sub);
        main.appendChild(num); main.appendChild(text);
        main.addEventListener("click", function () { closeDialog($("songs-sheet")); jumpTo(EPISODES[s[0] - 1]); });
        var play = document.createElement("a");
        play.className = "song-play";
        play.href = "https://www.youtube.com/results?search_query=" + encodeURIComponent((SHIPPUDEN ? "Naruto Shippuden " : "Naruto ") + (kind === "op" ? "opening " : "ending ") + (i + 1) + " " + s[2] + " " + s[4]);
        play.target = "_blank";
        play.rel = "noopener noreferrer";
        play.setAttribute("aria-label", "Find " + s[2] + " on YouTube");
        play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
        row.appendChild(main);
        row.appendChild(play);
        box.appendChild(row);
      });
      SONG_LIST[kind].forEach(function (s, i) {
        var playing = now >= s[0] && now <= s[1], row = box.children[i];
        row.classList.toggle("now", playing);
        row.querySelector(".song-main").setAttribute("aria-label", (kind === "op" ? "Opening " : "Ending ") + (i + 1) + ": " + s[2] + " by " + s[4] +
          ", episodes " + s[0] + " to " + s[1] + (playing ? ", playing where you are" : "") + ". Jump to episode " + s[0]);
      });
    });
  }


  // ---------- Plan tonight ----------
  var PLAN_TIMES = [[30, "30 min"], [45, "45 min"], [60, "1 hr"], [90, "1½ hr"], [120, "2 hr"], [180, "3 hr"]];
  function planMinutes() {
    return PLAN_TIMES.some(function (t) { return t[0] === prefs.planMinutes; }) ? prefs.planMinutes : 60;
  }
  function planEpisodes() {
    var minutes = planMinutes();
    var count = Math.max(1, Math.floor((minutes + 5) / MINUTES_PER_EPISODE)); // a few minutes over is fine
    return deckUpcoming(count);
  }
  function renderPlan() {
    var minutes = planMinutes();
    Array.prototype.forEach.call($("plan-times").children, function (b) {
      b.setAttribute("aria-checked", String(Number(b.dataset.min) === minutes));
    });
    var eps = planEpisodes();
    countUp($("plan-count"), eps.length, { ms: 350 });
    $("plan-count-label").textContent = eps.length === 1 ? "episode" : "episodes";
    var end = new Date(Date.now() + eps.length * MINUTES_PER_EPISODE * 60000);
    $("plan-end").textContent = eps.length ? "Done around " + fmtDate(end, { hour: "numeric", minute: "2-digit" }) : "";
    var people = deckMode() === "us" ? partners() : [];
    var lines = [];
    if (people.length) lines.push("For you and " + nameList(people) + ": episodes none of you has watched.");
    lines.push(prefs.skipFillerNext ? "Skipping filler." : "Including filler.");
    $("plan-note").textContent = lines.join(" ");
    var list = $("plan-list");
    list.textContent = "";
    eps.forEach(function (ep) {
      var s = newSongs(ep.number);
      list.appendChild(topItem(ep.number, s.length ? "🎵" : kindOf(ep) === "filler" ? "Filler" : ""));
    });
    list.hidden = !eps.length;
    $("plan-empty").hidden = !!eps.length;
    $("plan-done").hidden = !eps.length;
    $("plan-done").textContent = eps.length ? "Mark " + (eps.length === 1 ? "It" : "All " + eps.length) + " Watched" + (people.length ? " Together" : "") : "";
  }
  /** Marks tonight's episodes watched, one at a time so they count for the calendar. */
  function finishPlan() {
    var eps = planEpisodes().map(function (e) { return e.number; });
    if (!eps.length) return;
    var before = {}, lastBefore = profile[LAST] ? { n: profile[LAST].n, at: profile[LAST].at } : null;
    eps.forEach(function (n) { before[n] = stateOf(n); });
    withCelebration(function () {
      eps.forEach(function (n) { setState(n, "watched"); recordChanges([n]); });
      shareIfTogether(eps);
      noteWatched(eps[eps.length - 1]);
      updateArcProgress();
    });
    eps.forEach(function (n) { syncRow(n - 1); });
    updateProgress();
    applyFilters();
    closeDialog($("plan-sheet"));
    toast("Marked " + plural(eps.length, "episode") + " watched", "Undo", function () {
      eps.forEach(function (n) { setState(n, before[n]); recordChanges([n]); syncRow(n - 1); });
      shareIfTogether(eps);
      if (lastBefore) profile[LAST] = lastBefore; else delete profile[LAST];
      saveProfile();
      updateProgress();
      applyFilters();
    });
  }
  function initExtras() {
    PLAN_TIMES.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "plan-time";
      b.setAttribute("role", "radio");
      b.dataset.min = t[0];
      b.textContent = t[1];
      b.addEventListener("click", function () { prefs.planMinutes = t[0]; savePrefs(); renderPlan(); pop(b); });
      $("plan-times").appendChild(b);
    });
    function openPlan() { renderPlan(); openDialog($("plan-sheet")); }
    $("plan-open").addEventListener("click", openPlan);
    $("menu-plan").addEventListener("click", openPlan);
    $("plan-done").addEventListener("click", finishPlan);
    function openRank() {
      renderRankSheet();
      openDialog($("rank-sheet"));
      var bar = $("rank-bar"), width = bar.style.width; // grow the bar from empty
      if (!reduceMotion()) {
        bar.style.width = "0%";
        requestAnimationFrame(function () { requestAnimationFrame(function () { bar.style.width = width; }); });
      }
    }
    $("rank-chip").addEventListener("click", openRank);
    $("menu-rank").addEventListener("click", openRank);
    $("race").addEventListener("click", openRank);
    $("badge-pop").addEventListener("click", function () { hideBadgePop(); openRank(); });
    $("menu-songs").addEventListener("click", function () { renderSongs(); openDialog($("songs-sheet")); });
    Array.prototype.forEach.call($("deck-mode").children, function (b) {
      b.addEventListener("click", function () {
        if (prefs.deckMode === b.dataset.mode || (!prefs.deckMode && b.dataset.mode === "me")) return;
        prefs.deckMode = b.dataset.mode;
        savePrefs();
        deck.revealed = {};
        renderDeckMode();
        renderDeck();
        if (!reduceMotion() && !deckBusy) { // the card flips over to the other "next"
          var card = $("deck-card").hidden ? $("deck-empty") : $("deck-card");
          replay(card, "flip");
          setTimeout(function () { card.classList.remove("flip"); }, 600);
        }
      });
    });
    checkBadges();
  }

  // ---------- Themes ----------
  var THEMES = [
    { id: "naruto", name: "Naruto", sub: SHIPPUDEN ? "Shippūden red-orange" : "Jumpsuit orange" },
    { id: "akatsuki", name: "Akatsuki", sub: "Black and red clouds" },
    { id: "sharingan", name: "Sharingan", sub: "Uchiha red" },
    { id: "sand", name: "Hidden Sand", sub: "Desert gold" },
    { id: "hyuga", name: "Hyūga", sub: "Byakugan lavender" }
  ];
  function themeOf(id) { return THEMES.filter(function (t) { return t.id === id; })[0] || THEMES[0]; }
  /** Sets the theme on the page (the inline script in index.html does it before the first paint too). */
  /** animate: the new colours spread in a circle from origin ({x, y} on screen), where the
   *  browser can do that (View Transitions); otherwise they fade over. */
  function applyTheme(animate, origin) {
    var t = themeOf(prefs.theme), root = document.documentElement;
    function set() {
      var id = themeOf(prefs.theme).id; // the latest choice, if this runs a frame later
      if (id === "naruto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", id);
      // the browser's bar colour follows the theme's background
      var cs = getComputedStyle(root);
      document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) {
        var dark = (m.getAttribute("media") || "").indexOf("dark") !== -1;
        var v = cs.getPropertyValue(dark ? "--bg-dark" : "--bg-light").trim();
        if (v) m.setAttribute("content", v);
      });
    }
    if (animate && !reduceMotion() && document.startViewTransition) {
      root.style.setProperty("--vt-x", (origin ? origin.x : window.innerWidth / 2) + "px");
      root.style.setProperty("--vt-y", (origin ? origin.y : window.innerHeight / 2) + "px");
      root.classList.add("theme-reveal");
      var turn = applyTheme.turn = (applyTheme.turn || 0) + 1;
      var done = function () { if (applyTheme.turn === turn) root.classList.remove("theme-reveal"); };
      try { document.startViewTransition(set).finished.then(done, done); } catch (e) { set(); done(); }
    } else {
      if (animate && !reduceMotion()) {
        root.classList.add("theme-fade");
        clearTimeout(applyTheme.timer);
        applyTheme.timer = setTimeout(function () { root.classList.remove("theme-fade"); }, 500);
      }
      set();
    }
    $("menu-theme-value").textContent = t.name;
    Array.prototype.forEach.call($("theme-list").children, function (b) {
      b.setAttribute("aria-checked", String(b.dataset.themePreview === t.id));
    });
  }
  function initThemes() {
    var leaf = document.querySelector(".app-mark .app-leaf");
    THEMES.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "theme-option";
      b.setAttribute("role", "radio");
      b.dataset.themePreview = t.id;
      var sw = document.createElement("span");
      sw.className = "theme-swatch";
      sw.setAttribute("aria-hidden", "true");
      if (leaf) sw.appendChild(leaf.cloneNode(true));
      var name = document.createElement("span"); name.className = "theme-name"; name.textContent = t.name;
      var sub = document.createElement("span"); sub.className = "theme-sub"; sub.textContent = t.sub;
      b.appendChild(sw); b.appendChild(name); b.appendChild(sub);
      b.addEventListener("click", function () {
        if (themeOf(prefs.theme).id === t.id) return;
        prefs.theme = t.id;
        savePrefs();
        var r = sw.getBoundingClientRect();
        applyTheme(true, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
        if (t.id === "sharingan") mangekyoWipe(sw, r.left + r.width / 2, r.top + r.height / 2);
        pop(sw);
      });
      $("theme-list").appendChild(b);
    });
    $("menu-theme").addEventListener("click", function () { openDialog($("theme-sheet")); });
    applyTheme(false);
  }

  // ---------- Share images (1080 × 1920, story size) ----------
  var CARD_W = 1080, CARD_H = 1920;
  var RANK_BANDS = ["#8e8e93", "#2f5fb3", "#3f7d3a", "#2d5a3c", "#2b2b30", "#c8221d", "#e8590c"]; // as in styles.css
  var CARD_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  var EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  var leafPath = null;
  function leafShape() {
    if (leafPath === null) {
      var p = document.querySelector(".app-mark .app-leaf path");
      try { leafPath = p && window.Path2D ? new Path2D(p.getAttribute("d")) : false; } catch (e) { leafPath = false; }
    }
    return leafPath;
  }
  function cardColors() {
    var cs = getComputedStyle(document.documentElement), g = function (n) { return cs.getPropertyValue(n).trim(); };
    return { accent: g("--accent"), hi: g("--accent-hi"), deep: g("--accent-deep"), on: g("--on-accent"), glass: g("--card-glass") || "rgba(255,255,255,0.35)" };
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function font(weight, size, family) { return weight + " " + size + "px " + (family || CARD_FONT); }
  /** Draws text centred (or from x when align is "left"), wrapped to maxW; returns the y after it. */
  function textBlock(ctx, text, x, y, maxW, lineH, maxLines, align) {
    ctx.textAlign = align || "center";
    var words = String(text).split(" "), lines = [], line = "";
    words.forEach(function (w) {
      var test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    });
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      var last = lines[maxLines - 1];
      while (ctx.measureText(last + "…").width > maxW && last.length) last = last.slice(0, -1);
      lines[maxLines - 1] = last + "…";
    }
    lines.forEach(function (l, i) { ctx.fillText(l, x, y + i * lineH); });
    return y + lines.length * lineH;
  }
  function spaced(ctx, px) { if ("letterSpacing" in ctx) ctx.letterSpacing = px + "px"; }
  function paintLeaf(ctx, x, y, size, color, width) {
    var path = leafShape();
    if (!path) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 100, size / 100);
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 100 / size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(path);
    ctx.restore();
  }
  function drawHeadband(ctx, cx, cy, w, rank, hb) {
    hb = hb || myHeadband();
    var bandH = w * 0.32, pw = w * 0.58, ph = w * 0.42;
    var band = ctx.createLinearGradient(0, cy - bandH / 2, 0, cy + bandH / 2);
    var c = hbColor(hb) || RANK_BANDS[rank] || RANK_BANDS[1];
    band.addColorStop(0, c); band.addColorStop(1, "rgba(0,0,0,0.35)");
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.25)"; ctx.shadowBlur = w * 0.06; ctx.shadowOffsetY = w * 0.02;
    rr(ctx, cx - w / 2, cy - bandH / 2, w, bandH, bandH * 0.18); ctx.fillStyle = c; ctx.fill();
    ctx.shadowColor = "transparent";
    rr(ctx, cx - w / 2, cy - bandH / 2, w, bandH, bandH * 0.18); ctx.fillStyle = band; ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
    ctx.shadowColor = "rgba(0,0,0,0.3)"; ctx.shadowBlur = w * 0.05; ctx.shadowOffsetY = w * 0.02;
    var plate = ctx.createLinearGradient(cx - pw / 2, cy - ph / 2, cx + pw / 2, cy + ph / 2);
    plate.addColorStop(0, "#fbfcfd"); plate.addColorStop(0.45, "#d5dbe2"); plate.addColorStop(1, "#9aa4b0");
    rr(ctx, cx - pw / 2, cy - ph / 2, pw, ph, ph * 0.2); ctx.fillStyle = plate; ctx.fill();
    ctx.restore();
    if (hb.v === "leaf" || !window.Path2D) paintLeaf(ctx, cx - ph * 0.36, cy - ph * 0.36, ph * 0.72, "#3b424b", ph * 0.05);
    else {
      ctx.save();
      ctx.translate(cx - ph * 0.36, cy - ph * 0.36);
      ctx.scale(ph * 0.72 / 100, ph * 0.72 / 100);
      ctx.strokeStyle = "#3b424b"; ctx.lineWidth = 7; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.stroke(new Path2D(HB_PATHS[hb.v]));
      ctx.restore();
    }
    if (hb.r) { // a rogue ninja's scratch
      ctx.save();
      ctx.strokeStyle = "#3b424b"; ctx.lineWidth = ph * 0.06; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx - pw * 0.42, cy + ph * 0.05); ctx.lineTo(cx + pw * 0.42, cy - ph * 0.08); ctx.stroke();
      ctx.restore();
    }
  }
  /** Background, logo and link shared by every card. */
  function drawFrame(ctx, col) {
    var g = ctx.createRadialGradient(CARD_W, 0, 0, CARD_W, 0, CARD_H * 1.1);
    g.addColorStop(0, col.hi); g.addColorStop(0.45, col.accent); g.addColorStop(1, col.deep);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
    ctx.save(); // a big faint leaf in the corner
    ctx.globalAlpha = 0.09;
    paintLeaf(ctx, -260, CARD_H - 900, 1100, col.on, 34);
    ctx.restore();
    // header: the app's mark and name
    rr(ctx, 90, 110, 96, 96, 24); ctx.fillStyle = col.glass; ctx.fill();
    paintLeaf(ctx, 100, 120, 76, col.on, 7);
    ctx.fillStyle = col.on;
    ctx.font = font(700, 46);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("Naruto Filler Guide", 212, 160);
    ctx.textBaseline = "alphabetic";
    ctx.globalAlpha = 0.8;
    ctx.font = font(600, 36);
    ctx.textAlign = "center";
    ctx.fillText(appLink().replace(/^https?:\/\//, "").replace(/\/$/, ""), CARD_W / 2, CARD_H - 110);
    ctx.globalAlpha = 1;
  }
  function whose() { return profile.name ? profile.name + "'s" : "My"; }
  function drawWrappedCard(ctx, col) {
    var d = wrappedData(), c = myCanon(), r = rankFor(c);
    ctx.fillStyle = col.on;
    ctx.font = font(800, 104);
    textBlock(ctx, whose() + " " + CUR.short, CARD_W / 2, 380, 940, 112, 2);
    ctx.font = font(500, 40);
    ctx.globalAlpha = 0.85;
    ctx.fillText("So far · " + fmtDate(new Date(), { month: "long", day: "numeric", year: "numeric" }), CARD_W / 2, 460);
    ctx.globalAlpha = 1;
    [[d.count, d.count === 1 ? "episode" : "episodes"], [d.hours, d.hours === 1 ? "hour" : "hours"], [d.days, d.days === 1 ? "day" : "days"]].forEach(function (s, i) {
      var x = 90 + i * 310;
      rr(ctx, x, 530, 280, 230, 36); ctx.fillStyle = col.glass; ctx.fill();
      ctx.fillStyle = col.on;
      ctx.font = font(800, 110);
      ctx.fillText(String(s[0]), x + 140, 670);
      ctx.font = font(600, 40);
      ctx.fillText(s[1], x + 140, 728);
    });
    drawHeadband(ctx, CARD_W / 2, 900, 380, r);
    ctx.fillStyle = col.on;
    ctx.font = font(800, 76);
    ctx.fillText(RANKS[r].name, CARD_W / 2, 1105);
    ctx.font = font(500, 38);
    ctx.globalAlpha = 0.85;
    ctx.fillText(c + " canon episodes · " + plural(badgeCount(), "badge"), CARD_W / 2, 1163);
    ctx.globalAlpha = 1;
    var lines = [];
    if (d.top.length) lines.push(["Top episode", "★" + ratings[d.top[0]] + "  Ep " + d.top[0] + " · " + EPISODES[d.top[0] - 1].title]);
    if (d.arc) lines.push(["Favorite arc", d.arc.name]);
    if (d.longest >= 2) lines.push(["Longest streak", "🔥 " + d.longest + " days in a row"]);
    else if (d.react && d.react.count >= 2) lines.push(["Go-to reaction", d.react.e + " × " + d.react.count]);
    if (!lines.length) lines.push(["Just getting started", "Believe it!"]);
    var y = 1230;
    lines.slice(0, 3).forEach(function (l) {
      rr(ctx, 90, y, 900, 150, 32); ctx.fillStyle = col.glass; ctx.fill();
      ctx.fillStyle = col.on;
      ctx.font = font(700, 30);
      ctx.textAlign = "left";
      spaced(ctx, 3);
      ctx.fillText(l[0].toUpperCase(), 140, y + 54);
      spaced(ctx, 0);
      ctx.textAlign = "left";
      ctx.font = font(600, 44) + ", " + EMOJI_FONT;
      textBlock(ctx, l[1], 140, y + 112, 800, 50, 1, "left");
      ctx.textAlign = "center";
      y += 170;
    });
  }
  function drawRankCard(ctx, col) {
    var c = myCanon(), r = rankFor(c), next = RANKS[r + 1];
    drawHeadband(ctx, CARD_W / 2, 760, 700, r);
    ctx.fillStyle = col.on;
    ctx.font = font(700, 44);
    spaced(ctx, 8);
    ctx.globalAlpha = 0.85;
    ctx.fillText((whose() + " rank").toUpperCase(), CARD_W / 2, 1130);
    ctx.globalAlpha = 1;
    spaced(ctx, 0);
    ctx.font = font(800, 160);
    textBlock(ctx, RANKS[r].name, CARD_W / 2, 1290, 960, 160, 1);
    ctx.font = font(600, 48);
    ctx.fillText(c + " of " + canonEpisodes.length + " canon episodes watched", CARD_W / 2, 1390);
    var pct = next ? (c - RANKS[r].at) / (next.at - RANKS[r].at) : 1;
    rr(ctx, 160, 1450, 760, 30, 15); ctx.fillStyle = col.glass; ctx.fill();
    rr(ctx, 160, 1450, Math.max(30, 760 * pct), 30, 15); ctx.fillStyle = col.on; ctx.fill();
    ctx.font = font(500, 40);
    ctx.globalAlpha = 0.85;
    ctx.fillText(next ? "Next: " + next.name + " at " + next.at : "The highest rank. Believe it!", CARD_W / 2, 1550);
    ctx.globalAlpha = 1;
  }
  function drawBadgeCard(ctx, col, b) {
    ctx.beginPath(); ctx.arc(CARD_W / 2, 780, 300, 0, Math.PI * 2); ctx.fillStyle = col.glass; ctx.fill();
    ctx.font = font(400, 330, EMOJI_FONT);
    ctx.fillStyle = "#000"; // emoji keep their own colours but take the fill's transparency
    ctx.textBaseline = "middle";
    ctx.fillText(b.icon, CARD_W / 2, 800);
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = col.on;
    ctx.font = font(700, 44);
    spaced(ctx, 8);
    ctx.globalAlpha = 0.85;
    ctx.fillText("BADGE EARNED", CARD_W / 2, 1210);
    ctx.globalAlpha = 1;
    spaced(ctx, 0);
    ctx.font = font(800, 120);
    var y = textBlock(ctx, b.name, CARD_W / 2, 1350, 940, 124, 2);
    ctx.font = font(500, 48);
    y = textBlock(ctx, b.desc, CARD_W / 2, y + 10, 900, 60, 2);
    ctx.font = font(600, 40);
    ctx.globalAlpha = 0.85;
    var got = profile.badges[b.id];
    ctx.fillText((profile.name ? profile.name + " · " : "") + RANKS[myRank()].name + (got ? " · " + formatDate(new Date(got)) : ""), CARD_W / 2, y + 40);
    ctx.globalAlpha = 1;
  }
  var share = { blob: null, url: "", file: "" };
  /** Draws a card ("wrapped", "rank" or a badge) and shows it with Share and Save buttons. */
  function shareImage(kind, badge) {
    var canvas = document.createElement("canvas");
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    var ctx = canvas.getContext("2d"), col = cardColors();
    drawFrame(ctx, col);
    ctx.textAlign = "center";
    if (kind === "wrapped") drawWrappedCard(ctx, col);
    else if (kind === "rank") drawRankCard(ctx, col);
    else drawBadgeCard(ctx, col, badge);
    var title = kind === "wrapped" ? "Share Your Wrapped" : kind === "rank" ? "Share Your Rank" : "Share Badge";
    share.file = "naruto-" + (kind === "badge" ? "badge-" + badge.id : kind) + ".png";
    share.text = kind === "wrapped" ? whose() + " " + CUR.short + " so far" : kind === "rank" ? "I'm " + (/^[AEIOU]/.test(RANKS[myRank()].name) ? "an " : "a ") + RANKS[myRank()].name + " in " + CUR.name + "!" : "Badge earned: " + badge.name;
    canvas.toBlob(function (blob) {
      if (!blob) { toast("Couldn't make the image"); return; }
      if (share.url) URL.revokeObjectURL(share.url);
      share.blob = blob;
      share.url = URL.createObjectURL(blob);
      $("share-img").src = share.url;
      $("share-img").alt = share.text;
      $("share-title").textContent = title;
      var canShare = false;
      try { canShare = !!(navigator.canShare && window.File && navigator.canShare({ files: [new File([blob], share.file, { type: "image/png" })] })); } catch (e) { canShare = false; }
      $("share-send").hidden = !canShare;
      $("share-save").className = canShare ? "button-plain" : "button-filled";
      openDialog($("share-sheet"), canShare ? $("share-send") : $("share-save"));
    }, "image/png");
  }
  function initShare() {
    $("share-send").addEventListener("click", function () {
      if (!share.blob) return;
      var f = new File([share.blob], share.file, { type: "image/png" });
      navigator.share({ files: [f], title: "Naruto Filler Guide", text: share.text }).catch(function (err) {
        if (err && err.name !== "AbortError") toast("Couldn't share. Try Save Image instead.");
      });
    });
    $("share-save").addEventListener("click", function () {
      if (!share.url) return;
      var a = document.createElement("a");
      a.href = share.url;
      a.download = share.file;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("Image saved");
    });
    $("wrapped-image").addEventListener("click", function () { shareImage("wrapped"); });
    $("rank-share").addEventListener("click", function () { shareImage("rank"); });
    $("celebrate-share").addEventListener("click", function () { shareImage("rank"); });
    $("award-grid").addEventListener("click", function (e) {
      var card = e.target.closest(".award.earned");
      if (card) shareImage("badge", BADGES.filter(function (b) { return b.id === card.dataset.id; })[0]);
    });
  }

  // ---------- Backup ----------
  /** One show's saved data, as a backup holds it. */
  function showBackup(show) {
    var st = showStorage(show);
    return { watched: load(st.watched, []) || [], skipped: load(st.skipped, []) || [], changedAt: load(st.changed, {}) || {},
      ratings: load(st.ratings, {}) || {}, favorites: load(st.favorites, []) || [], notes: load(st.notes, {}) || {} };
  }
  /** Both shows: Naruto at the top level (as older backups have it), Shippūden under shows.shippuden. */
  function exportBackup() {
    saveWatched(); savePersonal(); save(STORAGE.notes, notes); // everything on disk is current
    var data = Object.assign({ app: "naruto-filler-guide", backup: 2, exported: new Date().toISOString(), name: profile.name || "",
      badges: profile.badges || {}, cards: profile.cards || {}, quiz: profile.quiz || {}, headband: profile.headband || null }, showBackup(SHOWS.naruto));
    if (SHOWS.shippuden) data.shows = { shippuden: showBackup(SHOWS.shippuden) };
    var file = "naruto-filler-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    var blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    // Phones: the share sheet ("Save to Files") is more reliable than a download, especially
    // in an installed iPhone app
    if (platform.mobile && window.File && navigator.canShare) {
      var shared = new File([blob], file, { type: "application/json" });
      if (navigator.canShare({ files: [shared] })) {
        navigator.share({ files: [shared], title: "Naruto Filler Guide backup" })
          .then(function () { toast("Backup saved"); })
          .catch(function (err) { if (!err || err.name !== "AbortError") download(); });
        return;
      }
    }
    download();
    function download() {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast("Backup saved: " + file);
    }
  }
  var pendingRestore = null;
  function readBackup(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var d;
      try { d = JSON.parse(reader.result); } catch (e) { d = null; }
      if (!d || d.app !== "naruto-filler-guide") { toast("That file isn't a Naruto Filler Guide backup"); return; }
      var parts = {};
      Object.keys(SHOWS).forEach(function (id) {
        var src = id === "naruto" ? d : d.shows && d.shows[id];
        var part = parseShowBackup(src, SHOWS[id].episodes.length);
        if (part) parts[id] = part;
      });
      if (!parts.naruto && !parts.shippuden) { toast("That file isn't a Naruto Filler Guide backup"); return; }
      pendingRestore = {
        cur: parts[SHOW] || null, other: OTHER && parts[OTHER.id] || null, // a backup from before Shippūden leaves it alone
        name: typeof d.name === "string" ? d.name.slice(0, 30) : "", exported: d.exported,
        badges: d.badges && typeof d.badges === "object" ? d.badges : {},
        cards: d.cards && typeof d.cards === "object" ? d.cards : {}, quiz: d.quiz && typeof d.quiz === "object" ? d.quiz : {},
        headband: d.headband || null
      };
      function summary(p) {
        return p.watched.length + " watched, " + p.skipped.length + " skipped, " +
          Object.keys(p.ratings).length + " ratings, " + p.favorites.length + " favorites" +
          (p.notes ? ", " + Object.keys(p.notes).length + " notes" : "");
      }
      var when = Date.parse(d.exported), r = pendingRestore, bits = [];
      if (r.cur) bits.push(summary(r.cur));
      if (r.other && (r.other.watched.length || r.other.skipped.length || !r.cur)) bits.push((r.cur ? "and " : "") + OTHER.short + ": " + summary(r.other));
      $("restore-text").textContent = "From " + (when ? formatDate(new Date(when)) : "an unknown date") + ": " +
        (r.cur && bits.length > 1 ? CUR.short + ": " : "") + bits.join(", ") + ". " +
        "This replaces what's on this device" + (sync.roomId ? " (and your progress on the shared list)" : "") + ".";
      openDialog($("restore-sheet"), $("restore-yes"));
    };
    reader.readAsText(file);
  }
  /** One show's part of a backup, checked; null if it has none. */
  function parseShowBackup(src, total) {
    if (!src || typeof src !== "object") return null;
    var nums = function (a) { return Array.isArray(a) ? a.filter(function (n) { return Number.isInteger(n) && n >= 1 && n <= total; }) : null; };
    if (!nums(src.watched)) return null;
    var ratingsIn = src.ratings && typeof src.ratings === "object" ? src.ratings : {}, cleanRatings = {};
    Object.keys(ratingsIn).forEach(function (k) {
      var n = Number(k), v = ratingsIn[k];
      if (n >= 1 && n <= total && Number.isInteger(v) && v >= 1 && v <= 5) cleanRatings[n] = v;
    });
    return {
      watched: nums(src.watched), skipped: nums(src.skipped) || [], favorites: nums(src.favorites) || [], ratings: cleanRatings,
      notes: src.notes && typeof src.notes === "object" ? cleanNotes(src.notes) : null, // older backups have none
      changedAt: src.changedAt && typeof src.changedAt === "object" ? src.changedAt : {}
    };
  }
  /** Writes a backup's part straight into the other show's saved data (it isn't loaded right now). */
  function restoreOtherShow(p) {
    var st = showStorage(OTHER), now = Date.now();
    var oldW = load(st.watched, []) || [], oldS = load(st.skipped, []) || [], times = load(st.changed, {}) || {};
    for (var n = 1; n <= OTHER.episodes.length; n++) {
      var was = oldW.indexOf(n) !== -1 ? "w" : oldS.indexOf(n) !== -1 ? "s" : "";
      var is = p.watched.indexOf(n) !== -1 ? "w" : p.skipped.indexOf(n) !== -1 ? "s" : "";
      if (was === is) continue;
      var t = p.changedAt[n];
      times[n] = typeof t === "number" && t > (times[n] || 0) && t <= now ? t : now; // newer than the shared list's copy
    }
    save(st.watched, p.watched.slice().sort(function (a, b) { return a - b; }));
    save(st.skipped, p.skipped.filter(function (n) { return p.watched.indexOf(n) === -1; }).sort(function (a, b) { return a - b; }));
    save(st.changed, times);
    save(st.ratings, p.ratings);
    save(st.favorites, p.favorites.slice().sort(function (a, b) { return a - b; }));
    if (p.notes) save(st.notes, p.notes);
    otherLogCache = null;
  }
  function applyRestore() {
    var all = pendingRestore;
    if (!all) return;
    if (all.other) restoreOtherShow(all.other);
    var r = all.cur || { watched: sorted(watched), skipped: sorted(skipped), favorites: sorted(favorites), ratings: ratings, notes: null, changedAt: {} };
    r.badges = all.badges; r.name = all.name;
    var changed = [];
    for (var n = 1; n <= TOTAL; n++) {
      var st = r.watched.indexOf(n) !== -1 ? "watched" : r.skipped.indexOf(n) !== -1 ? "skipped" : "none";
      if (stateOf(n) !== st) { setState(n, st); changed.push(n); }
    }
    // keep the backup's dates (the watch calendar uses them) unless this device changed the episode since
    if (changed.length) recordChanges(changed, function (n) {
      var t = r.changedAt[n];
      return typeof t === "number" && t > (changedAt[n] || 0) && t <= Date.now() ? t : 0;
    });
    ratings = Object.assign({}, r.ratings);
    favorites = new Set(r.favorites);
    if (r.notes) { notes = r.notes; save(STORAGE.notes, notes); }
    // badges stay earned: keep the earliest date of each
    Object.keys(r.badges).forEach(function (id) {
      var t = r.badges[id];
      if (typeof t === "number" && t <= Date.now() && /^[a-z0-9-]{2,24}$/.test(id) && !(profile.badges[id] <= t)) profile.badges[id] = t; // both shows' badges
    });
    // cards stay collected (earliest date), quiz scores keep the best, and a headband fills in if you have none
    Object.keys(all.cards).forEach(function (id) {
      var t = all.cards[id];
      if (typeof t === "number" && t <= Date.now() && /^[a-z0-9-]{2,24}$/.test(id) && !(profile.cards[id] <= t)) profile.cards[id] = t;
    });
    Object.keys(all.quiz).forEach(function (id) {
      var v = all.quiz[id];
      if (Number.isInteger(v) && v >= 0 && v <= 3 && /^[a-z0-9-]{2,24}$/.test(id) && !(profile.quiz[id] >= v)) profile.quiz[id] = v;
    });
    if (!profile.headband && cleanHeadband(all.headband)) profile.headband = cleanHeadband(all.headband);
    saveProfile();
    if (!profile.name && r.name) { profile.name = r.name; saveProfile(); renderName(); }
    savePersonal();
    for (var i = 0; i < TOTAL; i++) syncRow(i);
    updateProgress();
    applyFilters();
    pendingRestore = null;
    closeDialog($("restore-sheet"));
    toast("Backup restored");
  }

  // ---------- Stars ----------
  function buildStars(el, label, onPick) {
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", label);
    for (var i = 1; i <= 5; i++) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "star";
      b.dataset.v = i;
      b.setAttribute("aria-label", i + " star" + (i > 1 ? "s" : ""));
      b.innerHTML = STAR_SVG;
      el.appendChild(b);
    }
    el.addEventListener("click", function (e) {
      var b = e.target.closest(".star");
      if (!b) return;
      onPick(Number(b.dataset.v));
      if (b.dataset.v === "5" && b.classList.contains("on")) { replay(el, "burst"); susanoo(el); } else el.classList.remove("burst");
    });
  }
  function renderStars(el, value) {
    Array.prototype.forEach.call(el.children, function (b) {
      var v = Number(b.dataset.v);
      b.classList.toggle("on", v <= value);
      b.setAttribute("aria-pressed", String(v === value));
    });
  }
  function starText(v) { return "★★★★★".slice(0, v) + "☆☆☆☆☆".slice(0, 5 - v); }
  /** Tapping the current rating again clears it. */
  function pickRating(n, v) { setRating(n, ratings[n] === v ? 0 : v); }

  /** Updates everything that shows one episode's rating/favorite. */
  function refreshPersonal(n) {
    if (rows.length === TOTAL) syncRow(n - 1);
    updateArcProgress();
    if ($("top-sheet").open) renderTop();
    if (epSheet.n === n) renderEpSheet();
    if (ratePrompt.n === n) renderRatePrompt();
    checkBadges();
  }

  // ---------- "How was it?" after Watched ----------
  var ratePrompt = { n: 0, timer: null };
  function showRatePrompt(n) {
    clearTimeout(ratePrompt.timer);
    ratePrompt.n = n;
    $("rate-prompt").hidden = !n;
    if (!n) return;
    renderRatePrompt();
    ratePrompt.timer = setTimeout(function () { showRatePrompt(0); }, 20000);
  }
  function renderRatePrompt() {
    var n = ratePrompt.n;
    if (!n) return;
    $("rate-text").textContent = "Rate Ep " + n;
    renderStars($("rate-stars"), ratings[n] || 0);
    $("rate-fav").setAttribute("aria-pressed", String(favorites.has(n)));
    // Watched together? One tap marks it for the others too
    var others = sync.roomId && !prefs.together ? partners() : [];
    var missing = others.filter(function (m) { return !(m.p[n] && m.p[n].state === "watched"); });
    var too = $("rate-too");
    too.hidden = !others.length;
    if (others.length) {
      too.disabled = !missing.length;
      too.textContent = missing.length ? "✓ " + (others.length > 1 ? "Everyone" : others[0].name) + " watched it too"
        : (others.length > 1 ? "Everyone" : others[0].name) + " has it too";
    }
  }
  function initRatePrompt() {
    buildStars($("rate-stars"), "Rate this episode", function (v) {
      var n = ratePrompt.n;
      if (!n) return;
      pickRating(n, v);
      clearTimeout(ratePrompt.timer);
      ratePrompt.timer = setTimeout(function () { showRatePrompt(0); }, 1500);
    });
    $("rate-fav").addEventListener("click", function () { if (ratePrompt.n) toggleFavorite(ratePrompt.n); });
    $("rate-close").addEventListener("click", function () { showRatePrompt(0); });
    $("rate-too").addEventListener("click", function () {
      var n = ratePrompt.n;
      if (!n) return;
      var entries = {};
      entries[n] = { w: true, s: false, t: stamp() };
      markForOthers(entries);
      renderRatePrompt();
      clearTimeout(ratePrompt.timer);
      ratePrompt.timer = setTimeout(function () { showRatePrompt(0); }, 8000);
    });
  }

  // ---------- Episode details ----------
  var epSheet = { n: 0 };
  function openEpSheet(n) {
    epSheet.n = n;
    epSheet.revealed = false;
    renderEpSheet();
    openDialog($("ep-sheet"));
  }
  function renderEpSheet() {
    var n = epSheet.n;
    if (!n) return;
    var ep = EPISODES[n - 1], kind = kindOf(ep);
    $("ep-sheet-title").textContent = "Episode " + n;
    $("ep-sheet-kind").textContent = kind === "filler" ? "Filler" : "Canon";
    $("ep-sheet-kind").dataset.kind = kind;
    $("ep-sheet-name").textContent = ep.title;
    var hideTitle = prefs.shield && !watched.has(n) && !epSheet.revealed;
    $("ep-sheet-name").classList.toggle("is-hidden-title", hideTitle);
    $("ep-sheet-reveal").hidden = !hideTitle;
    $("ep-sheet-desc").textContent = ep.desc || "";
    $("ep-sheet-desc").classList.toggle("is-hidden-title", hideTitle);
    $("ep-sheet-desc").setAttribute("aria-hidden", String(hideTitle));
    var why = mustWatch(n), seen = watched.has(n) || skipped.has(n);
    $("ep-sheet-must").hidden = !why;
    $("ep-sheet-must-why").textContent = !why ? "" : seen ? why : "Fans call this one a must-watch. Why? You'll see once you've watched it.";
    $("ep-sheet-arc").textContent = ep.arc;
    $("ep-sheet-arc").classList.toggle("is-hidden-title", hideTitle && !arcStarted(arcOf[n - 1]));
    $("ep-sheet-op").textContent = songText("op", n);
    $("ep-sheet-ed").textContent = songText("ed", n);
    $("ep-sheet-chapters").textContent = ep.chapters ? (ep.chapters.indexOf(",") === -1 ? "Chapter " : "Chapters ") + ep.chapters : "None (anime-only)";
    var when = watched.has(n) && changedAt[n];
    $("ep-sheet-date-row").hidden = !when;
    if (when) $("ep-sheet-date").textContent = formatDate(new Date(changedAt[n]));
    var state = stateOf(n);
    Array.prototype.forEach.call($("ep-sheet-state").children, function (b) {
      b.setAttribute("aria-checked", String(b.dataset.state === state));
    });
    syncSegment($("ep-sheet-state"));
    renderStars($("ep-sheet-stars"), ratings[n] || 0);
    var mine = notes[n] || {};
    Array.prototype.forEach.call($("ep-sheet-reactions").children, function (b) {
      b.setAttribute("aria-pressed", String(mine.e === b.dataset.e));
    });
    if (document.activeElement !== $("ep-sheet-note") || epSheet.noteFor !== n) $("ep-sheet-note").value = mine.x || "";
    epSheet.noteFor = n;
    $("ep-sheet-fav").setAttribute("aria-pressed", String(favorites.has(n)));
    $("ep-sheet-fav-label").textContent = favorites.has(n) ? "Favorite" : "Add to Favorites";

    var box = $("ep-sheet-partners");
    box.textContent = "";
    if (sync.roomId) partners().forEach(function (m) {
      var st = m.p[n] ? m.p[n].state : "none";
      var row = document.createElement("div");
      row.className = "row person-row";
      var text = document.createElement("span");
      text.className = "person-text";
      var name = document.createElement("span");
      name.className = "person-name";
      name.textContent = m.name;
      var sub = document.createElement("span");
      sub.className = "person-state";
      sub.textContent = st === "watched" ? "Watched " + formatDate(new Date(m.p[n].t)) : st === "skipped" ? "Skipped" : "Not watched yet";
      text.appendChild(name);
      text.appendChild(sub);
      var their = m.n[n];
      if (their) {
        var note = document.createElement("span");
        note.className = "person-note";
        if (their.e) {
          var em = document.createElement("span");
          em.className = "person-react";
          em.textContent = their.e;
          note.appendChild(em);
        }
        if (their.x) {
          var said = document.createElement("span");
          said.className = "person-said";
          said.textContent = their.x;
          // their note may give the episode away
          if (hideTitle) { said.classList.add("is-hidden-title"); said.setAttribute("aria-label", "Note hidden by the spoiler shield"); }
          note.appendChild(said);
        }
        text.appendChild(note);
      }
      row.appendChild(text);
      if (m.r[n] || m.f[n]) {
        var val = document.createElement("span");
        val.className = "partner-rating";
        val.textContent = (m.r[n] ? starText(m.r[n]) : "") + (m.f[n] ? "  ♥" : "");
        val.setAttribute("aria-label", (m.r[n] ? m.r[n] + " stars" : "No rating") + (m.f[n] ? ", favorite" : ""));
        row.appendChild(val);
      }
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "link-button person-toggle";
      btn.textContent = st === "watched" ? "Unmark" : "Mark watched";
      btn.setAttribute("aria-label", (st === "watched" ? "Unmark episode " + n + " for " : "Mark episode " + n + " watched for ") + m.name);
      btn.addEventListener("click", function () {
        var entries = {};
        entries[n] = { w: st !== "watched", s: false, t: stamp() };
        markForOthers(entries, m.id);
      });
      row.appendChild(btn);
      box.appendChild(row);
    });
    box.hidden = !box.children.length;
  }
  function initEpSheet() {
    buildStars($("ep-sheet-stars"), "Your rating", function (v) { pickRating(epSheet.n, v); });
    $("ep-sheet-fav").addEventListener("click", function () { toggleFavorite(epSheet.n); });
    $("ep-sheet-reveal").addEventListener("click", function () {
      epSheet.revealed = true;
      releaseJutsu($("ep-sheet"), $("ep-sheet-name"));
      renderEpSheet();
      $("ep-sheet-title").focus({ preventScroll: true }); // the button is gone; keep focus in the sheet
    });
    REACTIONS.forEach(function (r) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "reaction";
      b.dataset.e = r[0];
      b.textContent = r[0];
      b.title = r[1];
      b.setAttribute("aria-label", r[1]);
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () {
        var n = epSheet.n, on = !(notes[n] && notes[n].e === r[0]);
        setNote(n, { e: on ? r[0] : "" });
        renderEpSheet();
        if (on) { pop(b); floatEmoji(b, r[0]); }
      });
      $("ep-sheet-reactions").appendChild(b);
    });
    $("ep-sheet-note").addEventListener("input", function () { setNote(epSheet.n, { x: this.value }); });
    Array.prototype.forEach.call($("ep-sheet-state").children, function (b) {
      b.addEventListener("click", function () {
        var n = epSheet.n;
        if (stateOf(n) === b.dataset.state) return;
        withCelebration(function () {
          setState(n, b.dataset.state);
          recordChanges([n]);
          if (b.dataset.state === "watched") noteWatched(n);
          updateArcProgress();
        });
        syncRow(n - 1);
        updateProgress();
        applyFilters();
        renderEpSheet();
      });
    });
    $("partner-line").addEventListener("click", function () { openEpSheet(Number($("partner-line").dataset.n)); });
    setInterval(function () { renderPartner(); updateStreak(); }, 60000); // keep "2h ago" and the streak current
  }

  // ---------- Ratings & Favorites ----------
  function topItem(n, extra) {
    var ep = EPISODES[n - 1];
    var b = document.createElement("button");
    b.type = "button";
    b.className = "row row-button top-item";
    b.dataset.type = kindOf(ep);
    b.classList.toggle("unwatched", !watched.has(n));
    var num = document.createElement("span");
    num.className = "ep-number";
    num.textContent = n;
    var title = document.createElement("span");
    title.className = "row-label";
    title.textContent = ep.title;
    var val = document.createElement("span");
    val.className = "row-value top-value";
    val.textContent = extra;
    b.appendChild(num);
    b.appendChild(title);
    b.appendChild(val);
    b.addEventListener("click", function () { openEpSheet(n); });
    return b;
  }
  function renderTop() {
    var rated = Object.keys(ratings).map(Number).sort(function (a, b) { return ratings[b] - ratings[a] || a - b; });
    $("top-rated").textContent = "";
    rated.forEach(function (n) { $("top-rated").appendChild(topItem(n, "★ " + ratings[n])); });
    $("top-rated").hidden = !rated.length;
    $("top-rated-empty").hidden = !!rated.length;
    var favs = sorted(favorites);
    $("fav-list").textContent = "";
    favs.forEach(function (n) { $("fav-list").appendChild(topItem(n, "♥")); });
    $("fav-list").hidden = !favs.length;
    $("fav-empty").hidden = !!favs.length;
    var noted = [];
    for (var n = 1; n <= TOTAL; n++) if (reactionsFor(n).length || hasNoteText(n)) noted.push(n);
    $("note-list").textContent = "";
    noted.forEach(function (n) {
      $("note-list").appendChild(topItem(n, reactionsFor(n).slice(0, 3).join("") + (hasNoteText(n) ? " 💬" : "")));
    });
    $("note-list").hidden = !noted.length;
    $("note-empty").hidden = !!noted.length;
  }

  // ---------- Your name (asked on first launch) ----------
  var welcome = { queued: [] };
  function openWelcome(editing) {
    $("welcome-title").textContent = editing ? "Your Name" : "Welcome!";
    $("welcome-text").textContent = editing
      ? "This is the name the people you share your list with see."
      : "What's your first name? It's shown to the people you share your watch list with.";
    $("welcome-skip").textContent = editing ? "Cancel" : "Not Now";
    $("welcome-name").value = profile.name || "";
    openDialog($("welcome-sheet"), $("welcome-name"));
    drawLeaf($("welcome-sheet").querySelector(".welcome-mark"), 1600);
  }
  /** Runs fn once the startup animation is over and the welcome screen (if due) is answered. */
  function afterWelcome(fn) {
    if (welcome.pending || $("welcome-sheet").open) welcome.queued.push(fn); else whenSplashDone(fn);
  }
  function renderName() { $("menu-name-value").textContent = profile.name || "Add"; }
  function initWelcome() {
    $("welcome-form").addEventListener("submit", function (e) {
      e.preventDefault();
      profile.name = $("welcome-name").value.trim().slice(0, 30);
      profile.asked = true;
      saveProfile();
      renderName();
      renderSync();
      if (profile.name) toast("Hi, " + profile.name + "!");
      closeDialog($("welcome-sheet"));
    });
    $("welcome-skip").addEventListener("click", function () {
      if (!profile.asked) { profile.asked = true; saveProfile(); } // right away, not when the close animation ends
      closeDialog($("welcome-sheet"));
    });
    $("welcome-sheet").addEventListener("close", function () {
      if (!profile.asked) { profile.asked = true; saveProfile(); }
      var q = welcome.queued; welcome.queued = [];
      q.forEach(function (fn) { fn(); });
    });
    $("welcome-sheet").querySelector(".welcome-mark").innerHTML = document.querySelector(".app-mark").innerHTML;
    $("menu-name").addEventListener("click", function () { openWelcome(true); });
    $("sync-name").addEventListener("click", function () { openWelcome(true); });
    renderName();
    if (!profile.asked) {
      welcome.pending = true; // opens once the startup animation is over
      whenSplashDone(function () { welcome.pending = false; openWelcome(false); });
    }
  }

  // ---------- Mark several episodes at once ----------
  /** Opens a sheet (closing any other open sheet first, like iOS). */
  function openDialog(dlg, focusEl) {
    document.querySelectorAll("dialog.sheet").forEach(function (d) { if (d !== dlg) closeDialog(d); });
    if (!dlg.open) { if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", ""); }
    (focusEl || dlg.querySelector(".sheet-title")).focus();
  }
  function closeAllSheets() {
    document.querySelectorAll("dialog.sheet").forEach(closeDialog);
  }
  function closeDialog(dlg) {
    if (typeof dlg.close === "function" && dlg.open) dlg.close(); else dlg.removeAttribute("open");
  }

  function bulkRange() {
    var a = parseInt($("bulk-from").value, 10), b = parseInt($("bulk-to").value, 10);
    if (!(a >= 1 && a <= TOTAL && b >= 1 && b <= TOTAL)) return null;
    if (a > b) { var t = a; a = b; b = t; }
    var skipFiller = $("bulk-skip-filler").checked;
    var nums = [];
    for (var n = a; n <= b; n++) {
      if (skipFiller && kindOf(EPISODES[n - 1]) === "filler") continue;
      nums.push(n);
    }
    return { from: a, to: b, nums: nums };
  }
  function renderBulkSummary() {
    var r = bulkRange();
    $("bulk-watch").disabled = $("bulk-unwatch").disabled = !r || !r.nums.length;
    if (!r) { $("bulk-summary").textContent = "Enter episode numbers from 1 to " + TOTAL + "."; return; }
    var skipped = r.to - r.from + 1 - r.nums.length;
    $("bulk-summary").textContent = (r.from === r.to ? "Episode " + r.from : "Episodes " + r.from + "–" + r.to) + ": " +
      r.nums.length + " episode" + (r.nums.length === 1 ? "" : "s") +
      (skipped ? " (" + skipped + " filler skipped)" : "") + ".";
  }
  function refreshAfterBulk(nums) {
    nums.forEach(function (n) { syncRow(n - 1); });
    updateProgress();
    applyFilters();
  }
  function applyStates(nums, stateFor) {
    nums.forEach(function (n) { setState(n, stateFor(n)); });
    recordChanges(nums);
    refreshAfterBulk(nums);
  }
  function applyBulk(markWatched) {
    var r = bulkRange();
    if (!r) return;
    var target = markWatched ? "watched" : "none";
    var changed = r.nums.filter(function (n) { return stateOf(n) !== target; });
    closeDialog($("bulk-sheet"));
    if (!changed.length) {
      toast(markWatched ? "Those episodes were already watched" : "Those episodes weren't marked as watched");
      return;
    }
    var before = {};
    changed.forEach(function (n) { before[n] = stateOf(n); });
    var barBefore = Number($("progress-canon-bar").getAttribute("aria-valuenow")) || 0;
    applyStates(changed, function () { return target; });
    if (markWatched) { cloneWave(changed); clonesOnBar(barBefore); }
    toast((markWatched ? "Marked " : "Unmarked ") + changed.length + " episode" + (changed.length === 1 ? "" : "s"),
      "Undo", function () { applyStates(changed, function (n) { return before[n]; }); });
  }
  function openBulk() {
    $("bulk-from").value = "1";
    $("bulk-to").value = "";
    $("bulk-skip-filler").checked = false;
    renderBulkSummary();
    openDialog($("bulk-sheet"), $("bulk-to"));
  }
  function initBulk() {

    ["bulk-from", "bulk-to"].forEach(function (id) { $(id).addEventListener("input", renderBulkSummary); });
    $("bulk-skip-filler").addEventListener("change", renderBulkSummary);
    $("bulk-form").addEventListener("submit", function (e) { e.preventDefault(); applyBulk(true); });
    $("bulk-unwatch").addEventListener("click", function () { applyBulk(false); });
    $("bulk-close").addEventListener("click", function () { closeDialog($("bulk-sheet")); });
  }

  // ---------- Skip-filler guide ----------
  function renderGuide() {
    var watch = [], skip = [];
    EPISODES.forEach(function (e) {
      (kindOf(e) === "canon" ? watch : skip).push(e.number);
    });
    var watchRanges = toRanges(watch);
    var skipRanges = toRanges(skip);

    $("guide-watch-count").textContent = watch.length;
    $("guide-skip-count").textContent = skip.length;
    var saved = skip.length * MINUTES_PER_EPISODE; // compact so it fits its box: "~34h 30m"
    $("guide-time-saved").textContent = saved >= 50 * 60 ? "~" + Math.round(saved / 60) + "h" // Shippūden: whole hours, so it fits
      : "~" + Math.floor(saved / 60) + "h" + (saved % 60 ? " " + (saved % 60) + "m" : "");
    $("guide-watch-time").textContent =
      "Watching " + watch.length + " of " + TOTAL + " episodes takes about " +
      formatDuration(watch.length * MINUTES_PER_EPISODE) + " instead of " +
      formatDuration(TOTAL * MINUTES_PER_EPISODE) + ".";

    for (var i = 0; i < TOTAL; i++) {
      mapCells.guide[i].classList.toggle("is-on", kindOf(EPISODES[i]) === "canon");
    }
    fillRanges($("guide-watch-ranges"), watchRanges);
    fillRanges($("guide-skip-ranges"), skipRanges);
    $("guide-watch-text").textContent = watchRanges.map(rangeLabel).join(", ");
    $("guide-skip-text").textContent = skipRanges.map(rangeLabel).join(", ");
  }

  function fillRanges(ul, ranges) {
    ul.textContent = "";
    ranges.forEach(function (r) {
      var li = document.createElement("li");
      li.textContent = rangeLabel(r);
      var small = document.createElement("small");
      var n = r[1] - r[0] + 1;
      small.textContent = "(" + n + ")";
      li.appendChild(small);
      ul.appendChild(li);
    });
  }

  // ---------- Menu and sheets ----------
  /** A light tap of the phone's vibration motor (Android; iPhones don't allow it from a web page). */
  function buzz(pattern) {
    if (!navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) { /* not allowed right now */ }
  }
  /** Phones: drag a bottom sheet down to close it, like iOS. It follows your finger, closes if
   *  you pull far or flick, and springs back otherwise. Only from the top of the sheet's scroll. */
  function initSheetDrag(dlg) {
    var t = null; // the drag in progress
    dlg.addEventListener("touchstart", function (e) {
      t = null;
      if (window.innerWidth > 520 || e.touches.length !== 1 || dlg.scrollTop > 0) return;
      if (e.target.closest("input, textarea, select, .reactions, .stars")) return;
      t = { x: e.touches[0].clientX, y: e.touches[0].clientY, lastY: e.touches[0].clientY, lastT: e.timeStamp, v: 0, dy: 0, on: false };
    }, { passive: true });
    dlg.addEventListener("touchmove", function (e) {
      if (!t) return;
      var x = e.touches[0].clientX, y = e.touches[0].clientY, d = y - t.y;
      if (!t.on) {
        if (Math.abs(x - t.x) > Math.abs(d) || d < 0 || dlg.scrollTop > 0) { t = d < 8 && Math.abs(x - t.x) < 8 ? t : null; return; }
        if (d < 8) return;
        t.on = true;
        dlg.classList.add("dragging");
      }
      e.preventDefault(); // the sheet moves instead of the page
      t.dy = d - 8;
      var dt = Math.max(1, e.timeStamp - t.lastT);
      t.v = 0.7 * ((y - t.lastY) / dt) + 0.3 * t.v;
      t.lastY = y;
      t.lastT = e.timeStamp;
      dlg.style.transform = "translateY(" + t.dy + "px)";
    }, { passive: false });
    function end() {
      var drag = t;
      t = null;
      if (!drag || !drag.on) return;
      dlg.classList.remove("dragging");
      var shut = drag.dy > Math.min(160, dlg.offsetHeight * 0.32) || (drag.v > 0.5 && drag.dy > 30);
      if (shut) closeDialog(dlg); // slides the rest of the way down from where your finger left it
      dlg.style.transform = "";
    }
    dlg.addEventListener("touchend", end);
    dlg.addEventListener("touchcancel", end);
  }
  function initSheets() {
    document.querySelectorAll("dialog.sheet").forEach(function (dlg) {
      dlg.addEventListener("click", function (e) { if (e.target === dlg) closeDialog(dlg); }); // backdrop
      dlg.querySelectorAll("[data-close]").forEach(function (b) {
        b.addEventListener("click", function () { closeDialog(dlg); });
      });
      initSheetDrag(dlg);
    });
    $("menu-open").addEventListener("click", function () {
      showResetConfirm(false, true);
      openDialog($("menu-sheet"));
    });
    $("menu-bulk").addEventListener("click", openBulk);
    $("menu-guide").addEventListener("click", function () { openDialog($("guide-sheet")); });
    $("menu-top").addEventListener("click", function () { renderTop(); openDialog($("top-sheet")); });
    $("menu-wrapped").addEventListener("click", function () {
      resetCounts(["wrapped-count", "wrapped-hours", "wrapped-days"]);
      renderWrapped();
      openDialog($("wrapped-sheet"));
      tsukuyomi();
    });
    $("wrapped-share").addEventListener("click", shareWrapped);
    $("menu-export").addEventListener("click", function () { closeDialog($("menu-sheet")); exportBackup(); });
    $("menu-import").addEventListener("click", function () { $("restore-file").click(); });
    $("restore-file").addEventListener("change", function () {
      var f = $("restore-file").files[0];
      if (f) readBackup(f);
      $("restore-file").value = "";
    });
    $("restore-yes").addEventListener("click", applyRestore);
    $("celebrate-ok").addEventListener("click", function () { closeDialog($("celebrate-sheet")); });
    $("celebrate-quiz").addEventListener("click", function () { openQuiz(celebrateCard); });
    $("menu-cards").addEventListener("click", openCards);
    $("menu-headband").addEventListener("click", openHeadband);
    $("rank-headband").addEventListener("click", openHeadband);
    $("hb-villages").addEventListener("click", function (e) { var b = e.target.closest("[data-v]"); if (b) setHeadband({ v: b.dataset.v }); });
    $("hb-colors").addEventListener("click", function (e) { var b = e.target.closest("[data-c]"); if (b) setHeadband({ c: b.dataset.c }); });
    $("hb-rogue").addEventListener("change", function () { setHeadband({ r: $("hb-rogue").checked }); });
    $("card-grid").addEventListener("click", function (e) {
      var b = e.target.closest(".card-quiz");
      if (b) openQuiz(CARDS.filter(function (c) { return c.id === b.dataset.card; })[0]);
    });
    $("quiz-next").addEventListener("click", quizNext);
    $("quiz-again").addEventListener("click", function () { openQuiz(quiz.card); });
    $("quiz-done").addEventListener("click", function () { if (CARDS.length) openCards(); else closeDialog($("quiz-sheet")); });
    $("startup-animation").checked = prefs.splash !== false;
    $("startup-animation").addEventListener("change", function () {
      prefs.splash = $("startup-animation").checked;
      savePrefs();
    });
    $("spoiler-shield").checked = !!prefs.shield;
    $("spoiler-shield").addEventListener("change", function () {
      prefs.shield = $("spoiler-shield").checked;
      savePrefs();
      shieldWave(prefs.shield);
      applyShield();
    });
    $("menu-sheet").addEventListener("close", shieldWaveOnClose);
    $("menu-sync").addEventListener("click", openSyncSheet);
    $("sync-chip").addEventListener("click", openSyncSheet);
    $("invite-banner").addEventListener("click", openSyncSheet);
  }
  function openSyncSheet() { openDialog($("sync-sheet")); }

  // ---------- Shared list (Firebase) ----------
  // The sync code itself lives in sync.js and is loaded only when a shared list is in use.
  var ROOM_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L
  var ROOM_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{16}$/;
  var sync = {
    roomId: null,       // current shared list code (no dashes)
    controller: null,   // { push, stop } from sync.js once connected
    module: null,       // sync.js module
    connecting: false,
    leaveArmed: false,
    inviteRoom: null    // room code from an invite link, awaiting confirmation
  };

  function syncAvailable() {
    return typeof FIREBASE_CONFIG !== "undefined" && FIREBASE_CONFIG && location.protocol !== "file:";
  }

  function newRoomCode() {
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    var out = "";
    for (var i = 0; i < 16; i++) out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
    return out;
  }
  function cleanCode(s) {
    s = String(s || "");
    var link = s.match(/join=([0-9A-Za-z-]+)/); // a whole invite link was pasted
    if (link) s = link[1];
    return s.toUpperCase().replace(/[^0-9A-Z]/g, "");
  }
  function prettyCode(c) { return c.replace(/(.{4})(?=.)/g, "$1-"); }
  function inviteLink(code) {
    return location.href.split("#")[0].split("?")[0] + "#join=" + code;
  }

  /** Every episode this device has a value for, as { n: {w, t} }. */
  function allEntries() {
    var out = {};
    for (var n = 1; n <= TOTAL; n++) {
      var t = changedAt[n] || 0;
      if (t || watched.has(n) || skipped.has(n)) out[n] = entryOf(n, t);
    }
    return out;
  }

  /**
   * Merges your saved progress from the shared list into this device. mine is null the first
   * time you're on this list with this version: then the older single shared list (legacy)
   * is carried over, and all your progress is uploaded.
   */
  function applyRemote(mine, legacy) {
    if (mine === null) {
      if (legacy && Object.keys(legacy).length) mergeEntries(legacy);
      return allEntries();
    }
    var toPush = mergeEntries(mine);
    // Changes made while offline (even if the app was closed) also go to the others when
    // you watch together
    if (prefs.together && Object.keys(toPush).length) markForOthers(toPush);
    return toPush;
  }

  /** For each episode the most recent change wins. Returns entries where this device is newer. */
  function mergeEntries(remote) {
    var changed = [];
    var toPush = {};
    for (var n = 1; n <= TOTAL; n++) {
      var r = remote[n];
      var valid = r && typeof r.w === "boolean" && typeof r.t === "number";
      var lw = watched.has(n), ls = skipped.has(n);
      var lt = changedAt[n] || 0;
      if (!valid) {
        if (lt || lw || ls) toPush[n] = entryOf(n, lt);
        continue;
      }
      var rs = r.s === true && !r.w; // older versions had no "s"
      if (r.t > lt || (r.t === lt && r.w && !lw)) {
        if (r.w !== lw || rs !== ls) {
          setState(n, r.w ? "watched" : rs ? "skipped" : "none");
          changed.push(n);
        }
        changedAt[n] = r.t;
        lastStamp = Math.max(lastStamp, r.t);
      } else if (lt > r.t || (lt === r.t && lw && !r.w)) {
        toPush[n] = entryOf(n, lt);
      }
    }
    saveWatched();
    if (changed.length) {
      changed.forEach(function (n) { syncRow(n - 1); });
      updateProgress();
      applyFilters();
    }
    return toPush;
  }

  // ---------- People on the shared list ----------
  var members = {};          // everyone else: id -> { name, r: {n: stars}, f: {n: true}, last: {n, at} }
  var membersBlocked = false; // the database refused our details (security rules need updating)

  function memberPayload() {
    var r = {}, f = {};
    Object.keys(ratings).forEach(function (n) { r[n] = ratings[n]; });
    favorites.forEach(function (n) { f[n] = true; });
    var mine = { r: r, f: f, n: JSON.parse(JSON.stringify(notes)) };
    if (profile[LAST] && profile[LAST].n) mine.last = { n: profile[LAST].n, at: profile[LAST].at };
    var out = { name: (profile.name || "").trim().slice(0, 30) || "Someone", b: badgeCount() };
    if (profile.headband) out.hb = hbCode(myHeadband()); // your headband, next to your name for everyone
    if (CUR.detailsKey) out[CUR.detailsKey] = mine; // Shippūden's details sit in their own field
    else Object.assign(out, mine);
    return out;
  }
  function pushMember() {
    if (sync.controller && sync.controller.pushMember) sync.controller.pushMember(profile.id, memberPayload());
  }
  /** Someone's progress on a shared list: { n: { state, t } }. */
  var membersSeen = false; // the first snapshot only fills in who's there
  function cleanProgress(p, total) {
    var out = {};
    if (p && typeof p === "object") Object.keys(p).forEach(function (k) {
      var n = Number(k), e = p[k];
      if (!(n >= 1 && n <= total) || !e || typeof e.w !== "boolean" || typeof e.t !== "number") return;
      out[n] = { state: e.w ? "watched" : e.s === true ? "skipped" : "none", t: e.t };
    });
    return out;
  }
  function applyMembers(all) {
    var next = {};
    Object.keys(all || {}).forEach(function (id) {
      var m = all[id];
      if (id === profile.id || !m || typeof m !== "object") return;
      var clean = { name: typeof m.name === "string" && m.name.trim() ? m.name.trim().slice(0, 30) : "Someone", r: {}, f: {}, last: null };
      var d = CUR.detailsKey ? (m[CUR.detailsKey] && typeof m[CUR.detailsKey] === "object" ? m[CUR.detailsKey] : {}) : m; // this show's details
      if (d.r && typeof d.r === "object") Object.keys(d.r).forEach(function (k) {
        var n = Number(k), v = d.r[k];
        if (n >= 1 && n <= TOTAL && Number.isInteger(v) && v >= 1 && v <= 5) clean.r[n] = v;
      });
      if (d.f && typeof d.f === "object") Object.keys(d.f).forEach(function (k) {
        var n = Number(k);
        if (n >= 1 && n <= TOTAL && d.f[k] === true) clean.f[n] = true;
      });
      if (d.last && Number.isInteger(d.last.n) && d.last.n >= 1 && d.last.n <= TOTAL && typeof d.last.at === "number") {
        clean.last = { n: d.last.n, at: d.last.at };
      }
      clean.n = cleanNotes(d.n);
      clean.b = Number.isInteger(m.b) && m.b >= 0 && m.b <= 100 ? m.b : null;
      clean.hb = parseHb(m.hb);
      clean.p = cleanProgress(m[CUR.progressKey], TOTAL);
      clean.op = OTHER ? cleanProgress(m[OTHER.progressKey], OTHER.episodes.length) : {}; // their other show (for streaks)
      clean.id = id;
      next[id] = clean;
    });
    if (membersSeen) Object.keys(next).forEach(function (id) { // someone just watched something: a toad brings the news
      var now = next[id].last, was = members[id] && members[id].last;
      if (now && (!was || now.at > was.at) && Date.now() - now.at < 120000) toadMessage(next[id].name + " watched Ep " + now.n);
    });
    membersSeen = true;
    members = next;
    membersBlocked = false;
    renderPartner();
    renderAllWho();
    if (rows.length === TOTAL) for (var i = 0; i < TOTAL; i++) syncRow(i); // their reactions
    updateStreak();
    renderRace();
    renderDeckMode();
    checkBadges();
    if ($("top-sheet").open) renderTop();
    if ($("calendar-sheet").open) renderCalendar();
    if ($("rank-sheet").open) renderRankSheet();
    renderDeck();
    if (epSheet.n) renderEpSheet();
    if (ratePrompt.n) renderRatePrompt();
  }

  /** Reactions on an episode: yours first, then the others' (no repeats). */
  function reactionsFor(n) {
    var out = [];
    if (notes[n] && notes[n].e) out.push(notes[n].e);
    if (sync.roomId) partners().forEach(function (m) {
      var e = m.n[n] && m.n[n].e;
      if (e && out.indexOf(e) === -1) out.push(e);
    });
    return out;
  }
  function hasNoteText(n) {
    return !!(notes[n] && notes[n].x) || (!!sync.roomId && partners().some(function (m) { return m.n[n] && m.n[n].x; }));
  }

  /** Who else watched an episode (names). */
  function othersWho(n, state) {
    return partners().filter(function (m) { return m.p[n] && m.p[n].state === (state || "watched"); });
  }
  /** Marks episodes for everyone else on the list too (you watched together). */
  var othersQueue = {}; // marks waiting for the connection to finish
  function markForOthers(entries, onlyId) {
    if (!sync.controller) {
      if (!onlyId) Object.keys(entries).forEach(function (k) { othersQueue[k] = entries[k]; });
      return;
    }
    partners().forEach(function (m) {
      if (onlyId && m.id !== onlyId) return;
      sync.controller.pushFor(m.id, entries);
      Object.keys(entries).forEach(function (k) { // show it right away
        var e = entries[k];
        m.p[k] = { state: e.w ? "watched" : e.s ? "skipped" : "none", t: e.t };
      });
    });
    renderAllWho();
    if (epSheet.n) renderEpSheet();
  }
  function renderAllWho() {
    if (rows.length === TOTAL) for (var i = 0; i < TOTAL; i++) renderWho(i);
  }
  /** Small initials on a row for the others who watched it. */
  function renderWho(i) {
    var n = i + 1, el = rows[i].who, who = sync.roomId ? othersWho(n) : [];
    el.textContent = "";
    who.slice(0, 3).forEach(function (m) {
      var b = document.createElement("span");
      b.className = "who-dot";
      b.textContent = (m.name || "?").charAt(0).toUpperCase();
      el.appendChild(b);
    });
    el.title = who.length ? "Watched by " + who.map(function (m) { return m.name; }).join(", ") : "";
    el.setAttribute("aria-label", el.title);
    el.hidden = !who.length;
  }
  function memberError() { membersBlocked = true; renderSync(); }
  function partners() { return Object.keys(members).map(function (id) { return members[id]; }); }
  /** "Sara", "Sara and Ben", "Sara, Ben and Al" */
  function nameList(list) {
    var names = list.map(function (m) { return m.name; });
    return names.length < 3 ? names.join(" and ") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  /** "Sara watched Ep 45 · 2h ago" under your progress, while sharing. */
  function renderPartner() {
    var line = $("partner-line");
    var latest = sync.roomId && partners().filter(function (m) { return m.last; })
      .sort(function (a, b) { return b.last.at - a.last.at; })[0];
    line.hidden = !latest;
    if (!latest) return;
    line.dataset.n = latest.last.n;
    var said = latest.n[latest.last.n];
    $("partner-text").textContent = latest.name + " watched Ep " + latest.last.n +
      (said ? " " + (said.e || "") + (said.x ? (said.e ? " " : "") + "💬" : "") : "") + " · " + timeAgo(latest.last.at);
  }

  var STATUS_TEXT = {
    connecting: "Connecting…",
    synced: "Synced",
    saving: "Saving…",
    offline: "Offline · will sync later",
    error: "Problem"
  };
  var CHIP_TEXT = { connecting: "Connecting…", synced: "Shared", saving: "Saving…", offline: "Offline", error: "Sync problem" };
  function setSyncStatus(state, message) {
    var el = $("sync-status");
    el.dataset.state = state;
    el.textContent = STATUS_TEXT[state] || state;
    $("sync-chip").dataset.state = state;
    $("sync-chip").textContent = CHIP_TEXT[state] || state;
    $("menu-sync-status").textContent = STATUS_TEXT[state] === "Offline · will sync later" ? "Offline" : (STATUS_TEXT[state] || "On");
    showSyncMessage(state === "error" ? message : "");
  }
  function showSyncMessage(msg, isInfo) {
    var el = $("sync-message");
    el.textContent = msg || "";
    el.hidden = !msg;
    el.classList.toggle("is-info", !!isInfo);
  }

  function renderSync() {
    var available = syncAvailable();
    $("sync-unavailable").hidden = available;
    if (!available) {
      $("sync-unavailable-text").textContent = location.protocol === "file:"
        ? "Sharing works on the hosted site (for example GitHub Pages), not when you open the file directly."
        : "Sharing isn't set up on this copy of the site yet. See “Shared progress (Firebase)” in the README.";
    }
    var inRoom = available && !!sync.roomId;
    var inviting = available && !!sync.inviteRoom;
    $("sync-invite-prompt").hidden = !inviting;
    $("sync-setup").hidden = !available || inRoom || inviting;
    $("sync-connected").hidden = !inRoom || inviting;
    $("sync-status").hidden = !inRoom;
    $("sync-chip").hidden = !inRoom;
    $("invite-banner").hidden = !inviting;
    if (!inRoom) $("menu-sync-status").textContent = !available ? "Not set up" : inviting ? "Invited" : "Off";
    if (inRoom) $("sync-code-display").textContent = prettyCode(sync.roomId);
    $("sync-you").textContent = profile.name ? "You appear as " + profile.name + "." : "Add your name so the others know it's you.";
    var others = partners();
    $("sync-together-label").textContent = others.length === 1 ? "I always watch with " + others[0].name : "We always watch together";
    $("sync-members-note").hidden = !(inRoom && membersBlocked);
    if (inviting) {
      $("sync-invite-text").textContent = (sync.roomId ? "Switch to the shared list " : "Join the shared list ") +
        prettyCode(sync.inviteRoom) + "? Your progress on this device will be merged into it.";
    }
    $("sync-leave").textContent = sync.leaveArmed ? "Tap again to leave" : "Leave";
    $("sync-leave").classList.toggle("armed", sync.leaveArmed);
    updateProgress(); // reset wording depends on whether a list is shared
  }

  function loadSyncModule() {
    if (sync.module) return Promise.resolve(sync.module);
    return import("./sync.js").then(function (m) { sync.module = m; return m; });
  }

  function errorText(err) {
    if (sync.module) return sync.module.describeError(err);
    return navigator.onLine
      ? "Couldn't load the sync code. Check your connection and try again."
      : "You're offline. Connect to the internet and try again.";
  }

  /** mode: "create" | "join" | "resume" */
  function startSync(roomId, mode) {
    if (sync.connecting) return Promise.resolve(false);
    sync.connecting = true;
    showSyncMessage("");
    if (mode !== "resume") setBusy(true);
    var lastStatus = ["connecting"];
    var connected = false;
    return loadSyncModule().then(function (m) {
      return m.connect({
        config: FIREBASE_CONFIG,
        roomId: roomId,
        memberId: profile.id,
        mode: mode,
        progressKey: CUR.progressKey,
        api: {
          allEntries: allEntries,
          applyRemote: applyRemote,
          applyMembers: function (all) { if (sync.roomId === roomId || !connected) applyMembers(all); },
          memberError: memberError,
          status: function (s, msg) {
            lastStatus = [s, msg];
            if (connected && sync.roomId === roomId) setSyncStatus(s, msg);
          }
        }
      });
    }).then(function (controller) {
      // Only drop the previous list once the new one is connected
      if (sync.controller) sync.controller.stop();
      sync.controller = controller;
      sync.roomId = roomId;
      connected = true;
      save(STORAGE.room, roomId);
      renderSync();
      pushMember();
      if (Object.keys(othersQueue).length) { var q = othersQueue; othersQueue = {}; markForOthers(q); }
      setSyncStatus(lastStatus[0], lastStatus[1]);
      if (mode === "create") toast("Shared list created. Tap Invite to share it.");
      if (mode === "join") toast("Joined the shared list");
      return true;
    }).catch(function (err) {
      if (mode === "resume") {
        // Couldn't connect at startup (usually offline): keep the list and retry later.
        setSyncStatus(navigator.onLine ? "error" : "offline", errorText(err));
      } else {
        showSyncMessage(errorText(err));
      }
      return false;
    }).then(function (ok) {
      sync.connecting = false;
      setBusy(false);
      return ok;
    });
  }

  function setBusy(busy) {
    ["sync-create", "sync-join-submit", "sync-invite-accept"].forEach(function (id) { $(id).disabled = busy; });
  }

  function leaveRoom() {
    if (sync.controller) sync.controller.stop();
    sync.controller = null;
    sync.roomId = null;
    sync.leaveArmed = false;
    members = {};
    membersBlocked = false;
    othersQueue = {};
    renderPartner();
    renderAllWho();
    for (var i = 0; i < TOTAL; i++) syncRow(i); // their reactions go
    save(STORAGE.room, null);
    renderSync();
    toast("Left the shared list. Your progress stays on this device.");
  }

  // ---------- Share this app ----------
  var APP_URL = "https://evanavery-svg.github.io/narutofiller/";
  /** The app's address: wherever it's being served from, or the public site when opened as a file. */
  function appLink() {
    if (!/^https?:$/.test(location.protocol)) return APP_URL;
    return location.origin + location.pathname.replace(/index\.html$/, "");
  }
  function shareApp() {
    var url = appLink();
    var text = "Which Naruto episodes are filler? This app tracks canon vs filler and what you've watched.";
    if (navigator.share) {
      navigator.share({ title: "Naruto Filler Guide", text: text, url: url }).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () { toast("Link copied: " + url); },
        function () { window.prompt("Copy this link:", url); }
      );
    } else {
      window.prompt("Copy this link:", url);
    }
  }

  function shareInvite() {
    var url = inviteLink(sync.roomId);
    var text = "Join my Naruto watch list. Code: " + prettyCode(sync.roomId);
    if (navigator.share) {
      navigator.share({ title: "Naruto Filler Guide", text: text, url: url }).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () { toast("Invite link copied"); },
        function () { window.prompt("Copy this invite link:", url); }
      );
    } else {
      window.prompt("Copy this invite link:", url);
    }
  }

  /** Handles "#join=CODE" invite links. */
  function readInviteFromUrl() {
    var m = location.hash.match(/join=([0-9A-Za-z-]+)/);
    if (!m) return;
    // In an in-app browser (Instagram etc.) keep the link, so "Open in Safari" still carries the invite
    if (!platform.inApp) history.replaceState(null, "", location.href.split("#")[0]);
    var code = cleanCode(m[1]);
    if (!ROOM_RE.test(code)) { toast("That invite link isn't valid"); return; }
    if (code === sync.roomId) { toast("You're already on this shared list"); return; }
    sync.inviteRoom = code;
    if (!syncAvailable()) return;
    afterWelcome(function () {
      if (platform.mobile && !isInstalled()) openInstallSheet(code);
      else openSyncSheet();
    });
  }

  function acceptInvite(code) {
    return startSync(code, "join").then(function (ok) {
      if (ok && sync.inviteRoom === code) { sync.inviteRoom = null; renderSync(); }
      return ok;
    });
  }

  function initSync() {
    var saved = load(STORAGE.room, null);
    if (typeof saved === "string" && ROOM_RE.test(saved)) sync.roomId = saved;

    $("sync-create").addEventListener("click", function () {
      startSync(newRoomCode(), "create");
    });
    $("sync-join-toggle").addEventListener("click", function () {
      var form = $("sync-join-form");
      form.hidden = !form.hidden;
      if (!form.hidden) $("sync-code").focus();
    });
    $("sync-join-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var code = cleanCode($("sync-code").value);
      if (!ROOM_RE.test(code)) { showSyncMessage("Codes are 16 letters and numbers, like ABCD-EFGH-JKMN-PQRS."); return; }
      startSync(code, "join").then(function (ok) {
        if (ok) { $("sync-code").value = ""; $("sync-join-form").hidden = true; }
      });
    });
    $("sync-invite").addEventListener("click", shareInvite);
    $("sync-together").checked = !!prefs.together;
    $("sync-together").addEventListener("change", function () {
      prefs.together = $("sync-together").checked;
      savePrefs();
      updateProgress();
      toast(prefs.together ? "What you mark now counts for everyone on the list" : "What you mark now counts just for you");
    });
    $("sync-leave").addEventListener("click", function () {
      if (sync.leaveArmed) { leaveRoom(); return; }
      sync.leaveArmed = true;
      renderSync();
      setTimeout(function () { if (sync.leaveArmed) { sync.leaveArmed = false; renderSync(); } }, 4000);
    });
    $("sync-invite-accept").addEventListener("click", function () { acceptInvite(sync.inviteRoom); });
    $("sync-invite-decline").addEventListener("click", function () {
      sync.inviteRoom = null;
      showSyncMessage("");
      renderSync();
    });

    readInviteFromUrl();
    window.addEventListener("hashchange", function () { readInviteFromUrl(); renderSync(); });
    renderSync();

    if (syncAvailable() && sync.roomId) startSync(sync.roomId, "resume");

    // Retry after an offline start once the connection is back
    function retry() {
      if (syncAvailable() && sync.roomId && !sync.controller && !sync.connecting) startSync(sync.roomId, "resume");
    }
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") retry();
    });
  }

  // ---------- Wire up ----------
  // ---------- Naruto / Shippūden ----------
  /** Saves the choice and reloads into the other show (each show builds its own list). */
  function switchShow(id) {
    if (id === SHOW || !SHOWS[id]) return;
    var dir = id === "shippuden" ? "right" : "left"; // Shippūden is the right-hand tab
    try { window.localStorage.setItem(SHOW_KEY, id); } catch (e) { toast("Couldn't switch: storage is off"); return; }
    try { window.sessionStorage.setItem("naruto-filler:switched", dir); } catch (e) { /* no slide-in then */ }
    saveWatched(); // already saved; just to be sure nothing is lost
    buzz(8);
    Array.prototype.forEach.call($("show-switch").children, function (b) { b.setAttribute("aria-checked", String(b.dataset.series === id)); });
    syncSegment($("show-switch")); // the thumb slides over while this show fades out
    var root = document.documentElement;
    root.setAttribute("data-show", id); // the accent changes right away
    root.classList.add("show-leaving", "to-" + dir);
    summonPuff();
    setTimeout(function () { window.location.reload(); }, reduceMotion() ? 0 : 230);
  }
  function initShowSwitch() {
    var wrap = $("show-switch");
    if (!SHOWS.shippuden) { wrap.hidden = true; return; }
    var ids = Object.keys(SHOWS);
    Array.prototype.forEach.call(wrap.children, function (b) {
      var on = b.dataset.series === SHOW;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
      b.setAttribute("aria-label", SHOWS[b.dataset.series].name + ", " + SHOWS[b.dataset.series].episodes.length + " episodes");
      b.addEventListener("click", function () { switchShow(b.dataset.series); });
      b.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        switchShow(ids[(ids.indexOf(SHOW) + 1) % ids.length]);
      });
    });
    syncSegment(wrap);
    if (document.documentElement.classList.contains("show-arrive")) whenSplashDone(function () {
      if (!(SHIPPUDEN && timeSkip())) summonPuff(); // the first trip to Shippūden gets the time-skip card
    });
    $("menu-wrapped-label").textContent = "Your " + CUR.short + " Wrapped";
    $("wrapped-title").textContent = CUR.short + " Wrapped";
    $("bulk-from").max = $("bulk-to").max = TOTAL;
    $("reset-button").textContent = "Reset " + CUR.short + " Progress";
    if (SHIPPUDEN) document.title = "Shippūden · Naruto Filler Guide";
  }

  function init() {
    initSplash();
    initShowSwitch();
    initToTop();
    initBirthday();
    buildFilters();
    buildList();
    buildMap($("guide-map"), mapCells.guide);
    initBulk();
    for (var i = 0; i < TOTAL; i++) syncRow(i);

    var search = $("search");
    search.addEventListener("input", function () {
      query = normalize(search.value.trim());
      scheduleFilters();
      byakuganSearch(!!query);
    });
    search.addEventListener("blur", function () { if (!query) byakuganSearch(false); });
    search.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && search.value) { search.value = ""; query = ""; applyFilters(); }
    });

    var hide = $("hide-watched");
    hide.checked = !!prefs.hideWatched;
    hide.addEventListener("change", function () {
      prefs.hideWatched = hide.checked; savePrefs(); applyFilters();
    });

    var skipNext = $("skip-filler-next");
    skipNext.checked = !!prefs.skipFillerNext;
    skipNext.addEventListener("change", function () {
      prefs.skipFillerNext = skipNext.checked; savePrefs(); updateProgress();
    });

    initDeck();
    $("reset-button").addEventListener("click", function () { showResetConfirm(true); });
    $("reset-cancel").addEventListener("click", function () { showResetConfirm(false); });
    $("reset-yes").addEventListener("click", doReset);

    // Keep tabs in sync if progress changes in another tab/window
    window.addEventListener("storage", function (e) {
      if (OTHER && (e.key === showStorage(OTHER).watched || e.key === showStorage(OTHER).changed)) { // the other show, in another tab
        otherLogCache = null;
        updateStreak();
        return;
      }
      if (e.key === STORAGE.notes) {
        notes = cleanNotes(load(STORAGE.notes, {}));
        for (var k = 0; k < TOTAL; k++) syncRow(k);
        if (epSheet.n) renderEpSheet();
        return;
      }
      if (e.key === STORAGE.ratings || e.key === STORAGE.favorites) { // rated in another tab
        var r = load(STORAGE.ratings, {}) || {};
        ratings = {};
        Object.keys(r).forEach(function (k) { var n = Number(k); if (n >= 1 && n <= TOTAL && r[k] >= 1 && r[k] <= 5) ratings[n] = r[k]; });
        favorites = loadNumbers(STORAGE.favorites);
        for (var j = 0; j < TOTAL; j++) syncRow(j);
        updateArcProgress();
        return;
      }
      if (e.key !== STORAGE.watched && e.key !== STORAGE.skipped) return;
      watched = loadNumbers(STORAGE.watched);
      skipped = loadNumbers(STORAGE.skipped);
      var c = load(STORAGE.changed, {}) || {};
      Object.keys(c).forEach(function (k) { changedAt[k] = c[k]; lastStamp = Math.max(lastStamp, c[k]); });
      for (var i = 0; i < TOTAL; i++) syncRow(i);
      updateProgress();
      applyFilters();
    });

    initSheets();
    if (!prefs.arcOpen || typeof prefs.arcOpen !== "object") prefs.arcOpen = {};
    applyFilters();
    updateProgress();
    renderGuide();
    initRatePrompt();
    initEpSheet();
    initCalendar();
    initExtras();
    initThemes();
    initShare();
    applyShield();
    initInstall();
    initWelcome();
    initSync();

    if (location.protocol === "file:") $("file-note").hidden = false;
    document.documentElement.classList.remove("js-loading"); // reveal the built page
    whenSplashDone(function () {
      document.documentElement.classList.add("ready", "entering"); // entrance animations
      setTimeout(function () { document.documentElement.classList.remove("entering"); }, 1200);
      initLogo();
    });
    registerServiceWorker();
  }

  // ---------- Get the app (install instructions) ----------
  var ua = navigator.userAgent || "";
  var platform = {
    ios: /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
    android: /Android/i.test(ua),
    inApp: /FBAN|FBAV|Instagram|Snapchat|Line\/|TikTok|musical_ly|GSA\//.test(ua), // can't install from these
    iosOtherBrowser: /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua),
    chromium: /Chrome\/|Chromium|Edg\//.test(ua),
    macSafari: /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)
  };
  platform.mobile = platform.ios || platform.android;
  var installPrompt = null; // Chrome/Edge/Android's own install dialog, when offered

  function isInstalled() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  }
  function canOfferInstall() {
    if (location.protocol === "file:" || isInstalled()) return false;
    return platform.mobile || !!installPrompt || platform.macSafari || platform.chromium;
  }
  function updateGetApp() { $("menu-get-app").hidden = !canOfferInstall(); }

  var ICON = {
    share: '<svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M7 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1"/></svg>',
    add: '<svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
    install: '<svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 7v6m0 0-2.5-2.5M12 13l2.5-2.5M8 20h8"/></svg>'
  };

  var sheet = { code: null, joined: false };

  function addStep(html, extra) {
    var li = document.createElement("li");
    li.innerHTML = html; // fixed strings only (no user data)
    if (extra) li.appendChild(extra);
    $("install-steps").appendChild(li);
    return li;
  }

  function renderInstallSheet() {
    var code = sheet.code;
    var invited = !!code && syncAvailable();
    $("install-steps").textContent = "";
    $("install-invite").hidden = !invited;
    if (invited) $("install-code").textContent = prettyCode(code);
    $("install-native").hidden = true;
    var note = "";

    $("install-sub").textContent = invited
      ? "Add it to your home screen so your shared list is one tap away."
      : "Add it to your home screen. It opens full-screen and works offline.";

    if (platform.ios && platform.inApp) {
      addStep("This app's built-in browser can't install apps. Tap the <strong>•••</strong> or share menu and choose <strong>Open in Safari</strong> (or <strong>Open in browser</strong>).");
      addStep("Safari opens the same page and shows these steps again.");
    } else if (platform.ios) {
      addStep(platform.iosOtherBrowser
        ? "Tap the <strong>Share</strong> button " + ICON.share + " next to the address bar."
        : "Tap the <strong>Share</strong> button " + ICON.share + " at the bottom of Safari (at the top on iPad).");
      addStep("Scroll down and tap <strong>Add to Home Screen</strong> " + ICON.add + ".");
      addStep("Tap <strong>Add</strong>.");
      if (invited) {
        addStep("Open <strong>Naruto Filler</strong> from your home screen, tap <strong>Join with a Code</strong> and paste your code.");
        note = "Your iPhone keeps home-screen apps separate from Safari, so you join the list inside the app. Copy the code first.";
      } else {
        addStep("Open <strong>Naruto Filler</strong> from your home screen.");
      }
    } else if (platform.android) {
      if (invited) {
        var join = document.createElement("button");
        join.type = "button";
        join.className = "button-tinted small step-btn";
        join.textContent = sheet.joined ? "Joined ✓" : "Join the list";
        join.disabled = sheet.joined;
        join.addEventListener("click", function () {
          join.disabled = true;
          join.textContent = "Joining…";
          acceptInvite(code).then(function (ok) {
            sheet.joined = ok;
            join.disabled = ok;
            join.textContent = ok ? "Joined ✓" : "Try again";
          });
        });
        addStep("Join the shared list: ", join);
      }
      if (installPrompt) {
        addStep("Tap <strong>Install app</strong> below, then <strong>Install</strong>.");
        $("install-native").hidden = false;
      } else {
        addStep("Open the browser menu (<strong>⋮</strong> at the top right) and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>. In Samsung Internet: <strong>≡ → Add page to → Home screen</strong>.");
      }
      addStep("Open <strong>Naruto Filler</strong> from your home screen.");
    } else if (installPrompt) {
      addStep("Click <strong>Install app</strong> below.");
      $("install-native").hidden = false;
    } else if (platform.macSafari) {
      addStep("In the menu bar, choose <strong>File → Add to Dock</strong>.");
    } else {
      addStep("Click the install icon " + ICON.install + " at the right end of the address bar, or open the <strong>⋮</strong> menu and choose <strong>Cast, save and share → Install page as app</strong>.");
    }
    $("install-note").textContent = note;
    $("install-note").hidden = !note;
  }

  function openInstallSheet(code) {
    sheet.code = code || null;
    sheet.joined = false;
    renderInstallSheet();
    openDialog($("install-sheet"), $("install-title"));
  }
  function closeInstallSheet() { closeDialog($("install-sheet")); }

  function initInstall() {
    $("install-sheet").querySelector(".sheet-mark").innerHTML = document.querySelector(".app-mark").innerHTML;
    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault(); // we offer our own button instead of the browser's banner
      installPrompt = e;
      updateGetApp();
      if ($("install-sheet").open) renderInstallSheet();
    });
    window.addEventListener("appinstalled", function () {
      installPrompt = null;
      closeInstallSheet();
      updateGetApp();
      toast("Installed! Open Naruto Filler from your home screen.");
    });
    $("menu-share-app").addEventListener("click", shareApp);
    $("menu-get-app").addEventListener("click", function () {
      if (installPrompt && !platform.mobile) { $("install-native").click(); return; }
      openInstallSheet(sync.inviteRoom);
    });
    $("install-native").addEventListener("click", function () {
      if (!installPrompt) return;
      var p = installPrompt;
      p.prompt();
      p.userChoice.then(function () {
        installPrompt = null;
        updateGetApp();
        if ($("install-sheet").open) renderInstallSheet();
      });
    });
    $("install-copy").addEventListener("click", function () {
      var text = prettyCode(sheet.code || "");
      var btn = $("install-copy");
      function done() { btn.textContent = "Copied!"; setTimeout(function () { btn.textContent = "Copy Code"; }, 2000); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { toast("Press and hold the code to copy it"); });
      } else {
        toast("Press and hold the code to copy it");
      }
    });
    $("install-close").addEventListener("click", closeInstallSheet);
    $("install-later").addEventListener("click", closeInstallSheet);
    $("install-sheet").addEventListener("click", function (e) {
      if (e.target === $("install-sheet")) closeInstallSheet(); // tap on the backdrop
    });
    updateGetApp();
  }

  // ---------- Service worker: always up to date ----------
  // The service worker loads the newest files on every open (when online). When the app
  // comes back from the background, it also checks for changes and reloads if there are any.
  var UPDATED_FLAG = "naruto-filler:just-updated";

  function registerServiceWorker() {
    try {
      if (sessionStorage.getItem(UPDATED_FLAG)) {
        sessionStorage.removeItem(UPDATED_FLAG);
        toast("Updated to the latest version");
      }
    } catch (e) { /* ignore */ }

    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;

    var lastCheck = Date.now();
    function checkForUpdates(reg) {
      reg.update().catch(function () {});
      var ctrl = navigator.serviceWorker.controller;
      if (!ctrl || !navigator.onLine || Date.now() - lastCheck < 30000) return;
      lastCheck = Date.now();
      var channel = new MessageChannel();
      channel.port1.onmessage = function (e) {
        if (!e.data || !e.data.changed) return;
        try { sessionStorage.setItem(UPDATED_FLAG, "1"); } catch (err) { /* ignore */ }
        location.reload();
      };
      ctrl.postMessage({ type: "CHECK_UPDATES" }, [channel.port2]);
    }

    window.addEventListener("load", function () {
      // updateViaCache "none": always fetch service-worker.js itself fresh
      navigator.serviceWorker.register("./service-worker.js", { scope: "./", updateViaCache: "none" }).then(function (reg) {
        document.addEventListener("visibilitychange", function () {
          if (document.visibilityState === "visible") checkForUpdates(reg);
        });
      }).catch(function (err) {
        console.warn("Service worker registration failed:", err);
      });
    });
  }

  init();
})(EPISODES, SONGS,
  typeof SHIPPUDEN_EPISODES !== "undefined" ? SHIPPUDEN_EPISODES : null,
  typeof SHIPPUDEN_SONGS !== "undefined" ? SHIPPUDEN_SONGS : null,
  typeof EXTRAS !== "undefined" ? EXTRAS : null);
