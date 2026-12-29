// Focus Training: every Bible reference is tappable. Tapping one opens the whole chapter (BSB, or KJV) with the
// referenced verses marked and the rest slightly grey, and "Open in Logos" at the bottom. Both Bibles ship with the
// app (bible/bsb.json, bible/kjv.json), so this works offline once they've been opened.
"use strict";

(() => {
  // [name, Logos abbreviation, other names…]. Numbered books list their names without the number; see NUMBERED.
  const BOOKS = [
    ["Genesis", "Ge", "Gen", "Ge", "Gn"], ["Exodus", "Ex", "Exod", "Exo", "Ex"], ["Leviticus", "Le", "Lev", "Lv"],
    ["Numbers", "Nu", "Num", "Nm", "Nu"], ["Deuteronomy", "Dt", "Deut", "Deu", "Dt"], ["Joshua", "Jos", "Josh", "Jos"],
    ["Judges", "Jdg", "Judg", "Jdg", "Jg"], ["Ruth", "Ru", "Ru", "Rth"], ["Samuel", "Sa", "Sam", "Sa", "Sm"], ["Samuel", "Sa", "Sam", "Sa", "Sm"],
    ["Kings", "Ki", "Kgs", "Ki", "Kin"], ["Kings", "Ki", "Kgs", "Ki", "Kin"], ["Chronicles", "Ch", "Chr", "Chron", "Ch"], ["Chronicles", "Ch", "Chr", "Chron", "Ch"],
    ["Ezra", "Ezr", "Ezr"], ["Nehemiah", "Ne", "Neh", "Ne"], ["Esther", "Es", "Esth", "Est"], ["Job", "Job", "Jb"],
    ["Psalms", "Ps", "Psalm", "Ps", "Pss", "Psa"], ["Proverbs", "Pr", "Prov", "Pr", "Prv"], ["Ecclesiastes", "Ec", "Eccl", "Eccles", "Ecc", "Qoh"],
    ["Song of Songs", "So", "Song of Solomon", "Song", "Sg", "Cant"], ["Isaiah", "Is", "Isa", "Is"], ["Jeremiah", "Je", "Jer", "Je"],
    ["Lamentations", "La", "Lam", "La"], ["Ezekiel", "Eze", "Ezek", "Eze", "Ezk"], ["Daniel", "Da", "Dan", "Dn"], ["Hosea", "Ho", "Hos"],
    ["Joel", "Joe", "Jl"], ["Amos", "Am", "Am"], ["Obadiah", "Ob", "Obad", "Ob"], ["Jonah", "Jon", "Jon", "Jnh"], ["Micah", "Mic", "Mic", "Mi"],
    ["Nahum", "Na", "Nah", "Na"], ["Habakkuk", "Hab", "Hab", "Hb"], ["Zephaniah", "Zep", "Zeph", "Zep"], ["Haggai", "Hag", "Hag", "Hg"],
    ["Zechariah", "Zec", "Zech", "Zec"], ["Malachi", "Mal", "Mal"],
    ["Matthew", "Mt", "Matt", "Mt", "Mat"], ["Mark", "Mk", "Mk", "Mrk"], ["Luke", "Lk", "Lk", "Luk"], ["John", "Jn", "Jn", "Jhn", "Joh"],
    ["Acts", "Ac", "Ac"], ["Romans", "Ro", "Rom", "Ro", "Rm"], ["Corinthians", "Co", "Cor", "Co"], ["Corinthians", "Co", "Cor", "Co"],
    ["Galatians", "Ga", "Gal", "Ga"], ["Ephesians", "Eph", "Eph", "Ephes"], ["Philippians", "Php", "Phil", "Php", "Pp"], ["Colossians", "Col", "Col"],
    ["Thessalonians", "Th", "Thess", "Thes", "Th"], ["Thessalonians", "Th", "Thess", "Thes", "Th"], ["Timothy", "Ti", "Tim", "Ti"], ["Timothy", "Ti", "Tim", "Ti"],
    ["Titus", "Tt", "Tit"], ["Philemon", "Phm", "Phlm", "Philem", "Phm"], ["Hebrews", "Heb", "Heb"], ["James", "Jas", "Jas", "Jm"],
    ["Peter", "Pe", "Pet", "Pt", "Pe"], ["Peter", "Pe", "Pet", "Pt", "Pe"], ["John", "Jn", "Jn", "Jhn", "Joh"], ["John", "Jn", "Jn", "Jhn", "Joh"], ["John", "Jn", "Jn", "Jhn", "Joh"],
    ["Jude", "Jud", "Jud"], ["Revelation", "Re", "Rev", "Rv", "Revelations", "Apoc"]
  ];
  // Index of a numbered book → its number (1 Samuel = 1, 2 Samuel = 2…).
  const NUMBERED = { 8: 1, 9: 2, 10: 1, 11: 2, 12: 1, 13: 2, 45: 1, 46: 2, 51: 1, 52: 2, 53: 1, 54: 2, 59: 1, 60: 2, 61: 1, 62: 2, 63: 3 };
  const CHAPTERS = [50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150, 31, 12, 8, 66, 52, 5, 48, 12, 14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4,
                    28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5, 3, 5, 1, 1, 1, 22];
  const PREFIX = { 1: ["1", "I", "1st", "First"], 2: ["2", "II", "2nd", "Second"], 3: ["3", "III", "3rd", "Third"] };
  // Short names that are too easy to mistake for ordinary words without a verse (Is 5, Am 3, Song 2).
  const CHAPTER_ONLY_OK = new Set(["Ps", "Mt", "Mk", "Lk", "Jn"]);

  const names = new Map(); // alias → book index
  BOOKS.forEach((b, i) => {
    const own = [b[0], ...b.slice(2)];
    const n = NUMBERED[i];
    for (const a of own) {
      if (n) for (const p of PREFIX[n]) { names.set(p + " " + a, i); names.set(p + a, i); }
      else names.set(a, i);
    }
  });
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const alias = [...names.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
  const DASH = "[-–—]";
  const SPEC = `\\d{1,3}(?:\\s*:\\s*\\d{1,3}[a-c]?)?(?:\\s*${DASH}\\s*\\d{1,3}(?:\\s*:\\s*\\d{1,3})?[a-c]?)?(?:\\s*,\\s*\\d{1,3}[a-c]?(?:\\s*${DASH}\\s*\\d{1,3}[a-c]?)?(?!\\s*:))*`;
  const RE = new RegExp(`(^|[^A-Za-z0-9])(${alias})(\\.?\\s*)(${SPEC})(?![\\d:])`, "g");
  const MORE = new RegExp(`^(\\s*;\\s*)(${SPEC})(?![\\d:])`);
  const VV = new RegExp(`^(\\s*\\(?\\s*vv?\\.\\s*)(\\d{1,3}(?:\\s*${DASH}\\s*\\d{1,3})?)`);

  /** "3:16-18, 20" → parts [[c1, v1, c2, v2], …] (v 0 = from the start / to the end of the chapter), or null. */
  function parseSpec(book, spec, lastChapter) {
    const raw = spec.replace(/\s+/g, "").replace(/[–—]/g, "-").replace(/[a-c](?=$|[-,])/g, "");
    let [first, ...rest] = raw.split(",");
    const single = CHAPTERS[book] === 1;
    let m;
    const parts = [];
    if ((m = first.match(/^(\d+):(\d+)(?:-(\d+)(?::(\d+))?)?$/))) {
      const c = +m[1], v = +m[2];
      if (m[4]) parts.push([c, v, +m[3], +m[4]]);
      else parts.push([c, v, c, m[3] ? +m[3] : v]);
    } else if ((m = first.match(/^(\d+)(?:-(\d+))?$/))) {
      if (lastChapter) { parts.push([lastChapter, +m[1], lastChapter, m[2] ? +m[2] : +m[1]]); }
      else if (single) parts.push([1, +m[1], 1, m[2] ? +m[2] : +m[1]]);
      else { parts.push([+m[1], 0, m[2] ? +m[2] : +m[1], 0]); rest = []; }
    } else return null;
    const chap = parts[0][2];
    for (const r of rest) {
      const x = r.match(/^(\d+)(?:-(\d+))?$/);
      if (x) parts.push([chap, +x[1], chap, x[2] ? +x[2] : +x[1]]);
    }
    for (const p of parts) if (p[0] < 1 || p[2] > CHAPTERS[book] || p[2] < p[0] || (p[0] === p[2] && p[1] && p[3] && p[3] < p[1])) return null;
    return { parts, usedRest: rest.length > 0 };
  }

  /** Finds the references in a piece of text: [{ start, end, book, parts }]. */
  function find(text) {
    const out = [];
    RE.lastIndex = 0;
    let m;
    while ((m = RE.exec(text))) {
      const book = names.get(m[2]);
      let spec = m[4];
      const hasColon = /:/.test(spec.split(",")[0]);
      if (!hasColon && CHAPTERS[book] > 1 && m[2].length < 3 && !CHAPTER_ONLY_OK.has(m[2])) { RE.lastIndex = m.index + m[1].length + 1; continue; }
      if (!hasColon) spec = spec.split(",")[0].replace(/\s+$/, "");
      const parsed = parseSpec(book, spec);
      const start = m.index + m[1].length;
      if (!parsed) { RE.lastIndex = start + 1; continue; }
      let end = start + m[2].length + m[3].length + spec.length;
      out.push({ start, end, book, parts: parsed.parts });
      RE.lastIndex = end;
      // Rom 5:8; 8:1 and John 3:16 (v. 18) belong to the same book.
      for (;;) {
        const rest = text.slice(end);
        let x = rest.match(MORE);
        if (x && /:/.test(x[2])) {
          const p = parseSpec(book, x[2]);
          if (!p) break;
          out.push({ start: end + x[1].length, end: end + x[0].length, book, parts: p.parts });
          end += x[0].length; RE.lastIndex = end; continue;
        }
        x = rest.match(VV);
        if (x) {
          const last = out[out.length - 1].parts[0][2];
          const p = parseSpec(book, x[2], last);
          if (!p) break;
          out.push({ start: end + x[1].search(/v/), end: end + x[0].length, book, parts: p.parts });
          end += x[0].length; RE.lastIndex = end; continue;
        }
        break;
      }
    }
    return out;
  }

  const bookName = i => (NUMBERED[i] ? NUMBERED[i] + " " : "") + BOOKS[i][0];
  const logosBook = i => (NUMBERED[i] ? NUMBERED[i] : "") + BOOKS[i][1];

  /** "John 3:16–18, 20" */
  function label(ref) {
    const p = ref.parts;
    const one = ([c1, v1, c2, v2], withChapter) => {
      if (!v1) return c1 === c2 ? `${c1}` : `${c1}–${c2}`;
      if (c1 !== c2) return `${c1}:${v1}–${c2}:${v2}`;
      return (withChapter ? c1 + ":" : "") + (v1 === v2 ? `${v1}` : `${v1}–${v2}`);
    };
    const single = CHAPTERS[ref.book] === 1 && p[0][1];
    const name = ref.book === 18 && p.length === 1 && p[0][0] === p[0][2] ? "Psalm" : bookName(ref.book);
    return name + " " + (single ? one(p[0], false) : one(p[0], true)) + p.slice(1).map(x => ", " + one(x, x[0] !== p[0][2])).join("");
  }

  /** A Logos link (ref.ly opens Logos, or the Logos app on a phone): Jn3.16-18, Ge1-2. */
  function logosUrl(ref) {
    const [c1, v1, c2, v2] = ref.parts[0];
    let s = logosBook(ref.book) + c1;
    if (v1) s += "." + v1 + (c1 !== c2 ? `-${c2}.${v2}` : v2 !== v1 ? `-${v2}` : "");
    else if (c2 !== c1) s += `-${c2}`;
    return "https://ref.ly/" + s;
  }

  // ---------- The Bibles (loaded the first time you open a reference) ----------

  const TRANSLATIONS = { bsb: "BSB", kjv: "KJV" };
  const loaded = {};
  function bible(t) {
    if (!loaded[t]) loaded[t] = fetch(`bible/${t}.json?v=1`).then(r => { if (!r.ok) throw new Error("not found"); return r.json(); })
      .catch(e => { delete loaded[t]; throw e; });
    return loaded[t];
  }
  const pick = () => { try { const v = localStorage.getItem("focus-bible"); return TRANSLATIONS[v] ? v : "bsb"; } catch { return "bsb"; } };
  const keep = t => { try { localStorage.setItem("focus-bible", t); } catch { /* private mode */ } };

  // ---------- The popup ----------

  let pop = null, skipPop = false;
  const h = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const marked = (ref, c, v) => ref.parts.some(([c1, v1, c2, v2]) => {
    if (!v1) return c >= c1 && c <= c2;
    const a = c * 1000 + v, s = c1 * 1000 + v1, e = c2 * 1000 + v2;
    return a >= s && a <= e;
  });

  function close() {
    if (!pop) return;
    const p = pop; pop = null;
    document.removeEventListener("keydown", onKey, true);
    p.remove();
    if (history.state && history.state.bibleRef) { skipPop = true; history.back(); }
  }
  function onKey(e) { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }

  async function open(ref) {
    if (pop) close();
    const el = document.createElement("div");
    el.className = "bref-pop";
    el.innerHTML = `<div class="bref-dim"></div>
      <div class="bref-card" role="dialog" aria-label="${h(label(ref))}">
        <div class="bref-grab"></div>
        <div class="bref-head"><b>${h(label(ref))}</b>
          <div class="bref-tr">${Object.entries(TRANSLATIONS).map(([k, n]) => `<button type="button" data-t="${k}">${n}</button>`).join("")}</div>
          <button type="button" class="bref-x" aria-label="Close">✕</button></div>
        <div class="bref-text"><p class="bref-note">Loading…</p></div>
        <div class="bref-foot"><span class="bref-which"></span>
          <a class="bref-logos" href="${h(logosUrl(ref))}" target="_blank" rel="noopener"><i></i>Open in Logos</a></div>
      </div>`;
    document.body.append(el);
    pop = el;
    document.addEventListener("keydown", onKey, true);
    history.pushState({ bibleRef: 1 }, "");
    el.querySelector(".bref-dim").onclick = close;
    el.querySelector(".bref-x").onclick = close;
    // Swipe the card down to close (phone).
    let y0 = null;
    const head = el.querySelector(".bref-head"), grab = el.querySelector(".bref-grab");
    [head, grab].forEach(x => {
      x.addEventListener("touchstart", e => { y0 = e.touches[0].clientY; }, { passive: true });
      x.addEventListener("touchend", e => { if (y0 !== null && e.changedTouches[0].clientY - y0 > 60) close(); y0 = null; }, { passive: true });
    });
    el.querySelectorAll(".bref-tr button").forEach(b => b.onclick = () => { keep(b.dataset.t); paint(); });

    async function paint() {
      const t = pick();
      el.querySelectorAll(".bref-tr button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.t === t)));
      const box = el.querySelector(".bref-text");
      let data;
      try { data = await bible(t); }
      catch { box.innerHTML = `<p class="bref-note">This Bible couldn't load. Check the internet and try again (after the first time, it works offline).</p>`; return; }
      if (pop !== el) return;
      const c1 = Math.min(...ref.parts.map(p => p[0])), c2 = Math.min(Math.max(...ref.parts.map(p => p[2])), c1 + 4);
      const whole = ref.parts.every(p => !p[1]);
      let html = "";
      for (let c = c1; c <= c2; c++) {
        const verses = data[ref.book][c - 1] || [];
        if (c2 > c1 || CHAPTERS[ref.book] > 1) html += `<h3>${h(bookName(ref.book))} ${c}</h3>`;
        html += "<p>" + verses.map((v, i) => {
          if (!v) return "";
          const on = whole || marked(ref, c, i + 1);
          return `<span class="${on && !whole ? "bref-on" : on ? "" : "bref-off"}" data-v="${c}:${i + 1}"><sup>${i + 1}</sup>${h(v)} </span>`;
        }).join("") + "</p>";
      }
      if (c2 < Math.max(...ref.parts.map(p => p[2]))) html += `<p class="bref-note">The rest of this passage is in Logos.</p>`;
      box.innerHTML = html;
      el.querySelector(".bref-which").textContent = `${bookName(ref.book)} ${c1 === c2 ? c1 : c1 + "–" + c2} · ${TRANSLATIONS[t]}`;
      const first = box.querySelector(".bref-on");
      if (first) box.scrollTop = Math.max(0, first.offsetTop - box.offsetTop - 40);
      else box.scrollTop = 0;
    }
    paint();
  }
  // The phone's Back button closes the popup. This runs before Training's own Back handling (capture), and keeps
  // closing the popup from also closing the lesson or round underneath.
  // Older phone browsers run Training's handler first, so it also asks takePop() and steps aside when this was ours.
  function takePop() {
    if (skipPop) { skipPop = false; return true; }
    if (pop) { const p = pop; pop = null; document.removeEventListener("keydown", onKey, true); p.remove(); return true; }
    return false;
  }
  window.addEventListener("popstate", e => { if (takePop()) e.stopImmediatePropagation(); }, true);

  // ---------- Making references tappable in Training ----------

  const AREAS = ".tr, .trp, .trr, .trs, .tr-fnpop";
  const SKIP = "button, a, input, textarea, select, [contenteditable], .bref, .bref-pop, script, style, .tr-opt, .tr-choice";
  function linkIn(node) {
    if (!node || !node.isConnected) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
      acceptNode: t => {
        const p = t.parentElement;
        if (!p || !t.data || t.data.length < 3 || !/\d/.test(t.data)) return NodeFilter.FILTER_REJECT;
        if (p.closest(SKIP) || !p.closest(AREAS)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const t of texts) {
      const refs = find(t.data);
      if (!refs.length) continue;
      // One inline wrapper, so a text sitting straight in a flex or grid box stays one piece.
      const frag = document.createElement("span");
      frag.className = "bref-wrap";
      let at = 0;
      for (const r of refs) {
        if (r.start > at) frag.append(t.data.slice(at, r.start));
        const s = document.createElement("span");
        s.className = "bref";
        s.textContent = t.data.slice(r.start, r.end);
        s.dataset.ref = JSON.stringify([r.book, r.parts]);
        frag.append(s);
        at = r.end;
      }
      if (at < t.data.length) frag.append(t.data.slice(at));
      t.replaceWith(frag);
    }
  }
  let queued = new Set(), timer = 0;
  const flush = () => { timer = 0; const q = queued; queued = new Set(); q.forEach(linkIn); };
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === "characterData") { if (m.target.parentElement) queued.add(m.target.parentElement); continue; }
      m.addedNodes.forEach(n => {
        if (n.nodeType === 3) { if (n.parentElement) queued.add(n.parentElement); }
        else if (n.nodeType === 1 && !n.classList.contains("bref-wrap") && !n.classList.contains("bref-pop")) queued.add(n);
      });
    }
    if (queued.size && !timer) timer = setTimeout(flush, 30);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  // Tapping a reference opens it (before the reader's own tap handling turns the page).
  document.addEventListener("click", e => {
    const s = e.target.closest && e.target.closest(".bref");
    if (!s) return;
    e.preventDefault(); e.stopPropagation();
    try { const [book, parts] = JSON.parse(s.dataset.ref); open({ book, parts }); } catch { /* bad data */ }
  }, true);

  window.Scripture = { find, label, logosUrl, open, takePop };
})();
