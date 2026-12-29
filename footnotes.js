// Footnotes in the Training reader: the little raised number in the text, and a small popup with the note when you tap it.
//
// The book your computer prepares (book.json) has no footnotes in it. So this page takes them from the book's own Word
// file: you choose the file once (the book's page, "Add footnotes"), and the notes are saved beside the book in OneDrive
// (training/<book>/footnotes.json), so your other devices get them when they sync. The book's text isn't changed: the
// numbers are drawn by the page and aren't part of the words, so highlights and Show in the book still line up.
//
// Notes typed as ordinary text (a book converted from a PDF, with a raised number at the start of each note) are
// matched to their numbers here, without the Word file.
"use strict";

(() => {
  // ---------- Reading a Word file ----------

  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";

  /** The parts of a .docx (a zip file) by name; each is unpacked when asked for. */
  async function openZip(file) {
    const buf = await file.arrayBuffer(), v = new DataView(buf);
    let e = buf.byteLength - 22;
    const stop = Math.max(0, e - 65535);
    while (e >= stop && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < stop || e < 0) throw new Error("This isn't a Word (.docx) file.");
    const count = v.getUint16(e + 10, true), parts = new Map();
    let p = v.getUint32(e + 16, true);
    for (let k = 0; k < count && v.getUint32(p, true) === 0x02014b50; k++) {
      const nameLen = v.getUint16(p + 28, true);
      parts.set(new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen)), { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return async name => {
      const it = parts.get(name);
      if (!it) return null;
      const from = it.at + 30 + v.getUint16(it.at + 26, true) + v.getUint16(it.at + 28, true);
      const bytes = new Uint8Array(buf, from, it.size);
      let text;
      if (it.how === 0) text = new TextDecoder().decode(bytes);
      else {
        let un;
        try { un = new DecompressionStream("deflate-raw"); }
        catch { throw new Error("This browser is too old to open Word files. Do this once in Chrome or Edge on your computer."); }
        text = await new Response(new Blob([bytes]).stream().pipeThrough(un)).text();
      }
      const doc = new DOMParser().parseFromString(text, "application/xml");
      if (doc.getElementsByTagName("parsererror").length) throw new Error("Part of this Word file couldn't be read.");
      return doc;
    };
  }
  const val = (el, name = "val") => (el ? el.getAttributeNS(W, name) : null);
  const kid = (el, name) => { for (let c = el && el.firstElementChild; c; c = c.nextElementSibling) if (c.localName === name && c.namespaceURI === W) return c; return null; };
  const on = el => !!el && !["0", "false", "off"].includes(val(el) || "");
  /** A paragraph's own runs (not those of a text box inside it, nor Word's second copy of a text box). */
  function ownRuns(p) {
    const out = [];
    (function walk(el) {
      for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
        if (c.localName === "Fallback" && c.namespaceURI === MC) continue;
        if (c.namespaceURI === W && c.localName === "p") continue;
        if (c.namespaceURI === W && c.localName === "r") out.push(c);
        walk(c);
      }
    })(p);
    return out;
  }
  const inFallback = el => { for (let a = el.parentElement; a; a = a.parentElement) if (a.localName === "Fallback" && a.namespaceURI === MC) return true; return false; };
  /** A run's text exactly as Focus reads it into the book. */
  const piece = c => c.namespaceURI !== W ? "" : c.localName === "t" ? c.textContent : c.localName === "tab" ? "\t" : c.localName === "br" || c.localName === "cr" ? "\n" : c.localName === "noBreakHyphen" ? "\u2011" : "";

  const roman = n => { let s = ""; for (const [v, r] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]) while (n >= v) { s += r; n -= v; } return s; };
  const letters = n => String.fromCharCode(97 + (n - 1) % 26).repeat(Math.floor((n - 1) / 26) + 1);
  const symbols = n => ["*", "†", "‡", "§"][(n - 1) % 4].repeat(Math.floor((n - 1) / 4) + 1);
  const show = (n, fmt) => fmt === "lowerRoman" ? roman(n) : fmt === "upperRoman" ? roman(n).toUpperCase() : fmt === "lowerLetter" ? letters(n) : fmt === "upperLetter" ? letters(n).toUpperCase() : fmt === "chicago" ? symbols(n) : String(n);

  /** The notes themselves, by id: paragraphs of runs [text, "i"/"b"/"s" letters]. */
  function readNotes(doc, tag) {
    const out = new Map();
    if (!doc) return out;
    for (const n of doc.getElementsByTagNameNS(W, tag)) {
      if (/separator|continuationNotice/i.test(val(n, "type") || "")) continue;
      const paras = [];
      for (const p of n.getElementsByTagNameNS(W, "p")) {
        if (inFallback(p)) continue;
        const runs = [];
        for (const r of ownRuns(p)) {
          let text = "";
          for (let c = r.firstElementChild; c; c = c.nextElementSibling) text += piece(c);
          if (!text) continue;
          const pr = kid(r, "rPr");
          const f = (on(kid(pr, "i")) ? "i" : "") + (on(kid(pr, "b")) ? "b" : "") + (val(kid(pr, "vertAlign")) === "superscript" ? "s" : "");
          const last = runs[runs.length - 1];
          if (last && last[1] === f) last[0] += text; else runs.push([text, f]);
        }
        if (runs.length) runs[0][0] = runs[0][0].replace(/^[\s.]+/, "");
        if (runs.map(r => r[0]).join("").trim()) paras.push(runs);
      }
      out.set(val(n, "id"), paras);
    }
    return out;
  }

  /** Every footnote and endnote in a Word file, in order: { text (its paragraph), at, n, paras }. */
  async function readDocx(file) {
    const part = await openZip(file);
    const doc = await part("word/document.xml");
    if (!doc) throw new Error("This isn't a Word (.docx) file.");
    const settings = await part("word/settings.xml");
    const kinds = {};
    for (const [kind, format] of [["footnote", "decimal"], ["endnote", "lowerRoman"]]) {
      const base = settings && settings.getElementsByTagNameNS(W, kind + "Pr")[0];
      kinds[kind] = { notes: readNotes(await part(`word/${kind}s.xml`), kind), base, format, n: 0 };
    }
    // Each section can have its own numbering (starting again at 1 for each chapter, for example).
    const paras = [...doc.getElementsByTagNameNS(W, "p")].filter(p => !inFallback(p));
    const lastSect = kid(doc.getElementsByTagNameNS(W, "body")[0], "sectPr");
    const sectOf = new Array(paras.length);
    for (let i = paras.length - 1, s = lastSect; i >= 0; i--) { const own = kid(kid(paras[i], "pPr"), "sectPr"); if (own) s = own; sectOf[i] = s; }
    const found = [];
    let sect = sectOf[0];
    paras.forEach((p, i) => {
      if (sectOf[i] !== sect) {
        sect = sectOf[i];
        for (const kind in kinds) {
          const k = kinds[kind], rule = kid(kid(sect, kind + "Pr"), "numRestart") || kid(k.base, "numRestart");
          if (val(rule) === "eachSect") k.n = 0;
        }
      }
      let text = ""; const here = [];
      for (const r of ownRuns(p)) {
        for (let c = r.firstElementChild; c; c = c.nextElementSibling) {
          text += piece(c);
          const kind = c.namespaceURI === W && /^(foot|end)noteReference$/.test(c.localName) ? c.localName.replace("Reference", "") : null;
          if (!kind) continue;
          const k = kinds[kind], paras = k.notes.get(val(c, "id"));
          if (!paras) continue;
          const own = val(c, "customMarkFollows");
          let n = "*";
          if (!own || own === "0" || own === "false") {
            const set = kid(sect, kind + "Pr"), start = +(val(kid(set, "numStart") || kid(k.base, "numStart")) || 1);
            k.n++;
            n = show(k.n + start - 1, val(kid(set, "numFmt") || kid(k.base, "numFmt")) || k.format);
          }
          if (paras.length) here.push({ at: text.length, n, paras });
        }
      }
      here.forEach(h => found.push({ ...h, text }));
    });
    return found;
  }

  // ---------- Lining the notes up with the book ----------

  const BEFORE = 40;
  const plain = s => T.normalize(s).replace(/[^\p{L}\p{N}]/gu, "");
  /** Finds each note's paragraph in the book: [{ para, at, before, n, paras }]. */
  function place(found, book) {
    const texts = book.map(T.paraText), exact = new Map(), loose = new Map();
    const add = (m, k, i) => { if (k) { if (m.has(k)) m.get(k).push(i); else m.set(k, [i]); } };
    texts.forEach((t, i) => { add(exact, t, i); add(loose, plain(t), i); });
    const out = []; let last = 0;
    for (const f of found) {
      const hits = exact.get(f.text) || loose.get(plain(f.text));
      if (!hits) continue;
      const para = hits.find(i => i >= last) ?? hits[hits.length - 1];
      last = para;
      let at = f.at;
      if (texts[para] !== f.text) {
        // Slightly different spacing or quotes: count the same number of letters in.
        const want = plain(f.text.slice(0, f.at)).length;
        let lo = 0, hi = texts[para].length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (plain(texts[para].slice(0, mid)).length < want) lo = mid + 1; else hi = mid; }
        at = lo;
        while (at < texts[para].length && /[.,;:!?"'\u2019\u201d)\]]/.test(texts[para][at])) at++;
      }
      out.push({ para, at, before: texts[para].slice(Math.max(0, at - BEFORE), at), n: f.n, paras: f.paras });
    }
    return out;
  }

  /** Takes the footnotes out of a book's Word file and saves them beside the book. */
  async function addFrom(courseId, file) {
    const entry = T.books[courseId];
    if (!entry || !entry.book.length) throw new Error("This book hasn't downloaded here yet. Sync first.");
    const found = await readDocx(file);
    if (!found.length) return { found: 0, placed: 0 };
    const notes = place(found, entry.book);
    if (notes.length < found.length * 0.5) throw new Error(`Only ${notes.length} of this file's ${found.length} footnotes fit this book's text, so nothing was added. Is it the same Word file you gave Focus for this book?`);
    let shared = true;
    try { await T.saveNotes(courseId, { format: 1, file: file.name, notes }); }
    catch (e) { console.warn("Footnotes:", e.message); shared = false; }
    return { found: found.length, placed: notes.length, shared };
  }

  // ---------- Which marks each paragraph has ----------

  const cache = new WeakMap(); // the book's paragraphs → { from: notes, marks }
  /** A course's marks: paragraph → [{ at, to (typed marks: where the number in the text ends), n, paras }]. */
  function marksOf(courseId) {
    const entry = T.books[courseId], book = T.B(courseId).book;
    const saved = entry && entry.notes, had = cache.get(book);
    if (had && had.from === saved) return had.marks;
    const marks = new Map();
    const add = (i, m) => { if (marks.has(i)) marks.get(i).push(m); else marks.set(i, [m]); };
    const texts = new Map(), textOf = i => { if (!texts.has(i)) texts.set(i, book[i] ? T.paraText(book[i]) : ""); return texts.get(i); };
    for (const s of (saved && saved.notes) || []) {
      // The book may have been imported again since, with paragraphs moved: check the words before the mark.
      const fits = i => i >= 0 && i < book.length && textOf(i).slice(Math.max(0, s.at - s.before.length), s.at) === s.before;
      let i = fits(s.para) ? s.para : -1;
      for (let d = 1; i < 0 && d < 300; d++) i = fits(s.para - d) ? s.para - d : fits(s.para + d) ? s.para + d : -1;
      if (i >= 0) add(i, { at: s.at, n: s.n, paras: s.paras });
    }
    typedMarks(book, add);
    marks.forEach(list => list.sort((a, b) => a.at - b.at));
    cache.set(book, { from: saved, marks });
    return marks;
  }
  /** Notes typed as text: a raised number in a paragraph, and later a paragraph that starts with that number. */
  function typedMarks(book, add) {
    const refs = new Map(), notes = new Map();
    const put = (m, k, v) => { if (m.has(k)) m.get(k).push(v); else m.set(k, [v]); };
    let inNotes = false;
    book.forEach((p, i) => {
      const runs = p.Runs || [];
      if (p.Heading > 0) inNotes = /^\s*(end|foot)?\s*notes\b/i.test(T.paraText(p));
      let at = 0, first = true;
      for (const r of runs) {
        const t = r.Text || "", m = r.Super && /^\s*(\d{1,3}|[*†‡§]+)[\s.,;]*$/.exec(t);
        if (m && first) put(notes, m[1], { i, cut: at + t.length });
        else if (m) put(refs, m[1], { i, at: at + t.indexOf(m[1]), to: at + t.indexOf(m[1]) + m[1].length });
        if (t.trim()) first = false;
        at += t.length;
      }
      if (inNotes && !p.Heading) {
        const m = /^\s*(\d{1,3})[.)]?\s+(?=\S)/.exec(T.paraText(p)), mark = /^(\d{1,3})[.)]?$/.exec(p.ListMark || "");
        if (mark) put(notes, mark[1], { i, cut: 0 }); else if (m && !(runs[0] || {}).Super) put(notes, m[1], { i, cut: m[0].length });
      }
    });
    refs.forEach((list, n) => {
      const all = notes.get(n) || [];
      list.forEach((ref, k) => {
        const next = list[k + 1];
        const hit = all.find(x => x.i > ref.i && (!next || x.i <= next.i)) || (all.length === list.length && all[k].i > ref.i ? all[k] : null);
        if (hit) add(ref.i, { at: ref.at, to: ref.to, n, paras: [cutRuns(book[hit.i].Runs, hit.cut)] });
      });
    });
  }
  function cutRuns(runs, cut) {
    const out = [];
    for (const r of runs || []) {
      const t = r.Text || "";
      if (cut >= t.length) { cut -= t.length; continue; }
      out.push([out.length ? t.slice(cut) : t.slice(cut).trimStart(), (r.Italic ? "i" : "") + (r.Bold ? "b" : "") + (r.Super ? "s" : "")]); cut = 0;
    }
    return out;
  }

  // ---------- In the text ----------

  /** A paragraph's runs as HTML, with its marks. wrap(text, run) gives a piece its italics and so on. */
  function runsWithMarks(courseId, i, runs, wrap) {
    const list = courseId == null ? null : marksOf(courseId).get(i);
    if (!list) return runs.map(r => wrap(r.Text || "", r)).join("");
    let html = "", at = 0, k = 0;
    const attrs = j => `class="tr-fn" role="button" tabindex="0" data-c="${T.esc(courseId)}" data-fn="${i}|${j}" aria-label="Footnote ${T.esc(list[j].n)}"`;
    for (const r of runs) {
      const t = r.Text || "", end = at + t.length;
      let from = at;
      while (k < list.length && list[k].at <= end) {
        const m = list[k];
        if (m.to != null) {
          // The number is already in the text: make it tappable.
          if (m.at >= end || m.to > end) { if (m.at >= end) break; k++; continue; }
          if (m.at > from) html += wrap(t.slice(from - at, m.at - at), r);
          html += `<span ${attrs(k)}>${wrap(t.slice(m.at - at, m.to - at), r)}</span>`;
          from = m.to;
        } else {
          if (m.at > from) html += wrap(t.slice(from - at, m.at - at), r);
          html += `<span ${attrs(k)} data-n="${T.esc(m.n)}"></span>`; // drawn by the style sheet, so it isn't part of the words
          from = Math.max(from, m.at);
        }
        k++;
      }
      if (from < end) html += wrap(t.slice(from - at), r);
      at = end;
    }
    return html;
  }

  // ---------- The popup ----------

  let pop = null;
  function open(mark) {
    const [i, j] = mark.dataset.fn.split("|").map(Number);
    const m = (marksOf(mark.dataset.c).get(i) || [])[j];
    if (!m || pop) return;
    const fmt = ([t, f]) => { let h = T.esc(t).replace(/\n/g, "<br>"); if (f.includes("i")) h = `<i>${h}</i>`; if (f.includes("b")) h = `<b>${h}</b>`; if (f.includes("s")) h = `<sup>${h}</sup>`; return h; };
    const el = pop = document.createElement("div");
    el.className = "tr-fnpop";
    const theme = mark.closest(".trr");
    el.innerHTML = `<div class="tr-fncard" role="dialog" aria-label="Footnote ${T.esc(m.n)}" tabindex="-1"><b class="tr-fnno">${T.esc(m.n)}</b><div>${m.paras.map(p => `<p>${p.map(fmt).join("")}</p>`).join("")}</div></div>`;
    (theme || document.body).append(el);
    // Next to its number: below it when there's room, else above.
    const card = el.firstElementChild, r = mark.getBoundingClientRect(), W0 = el.clientWidth, H0 = el.clientHeight;
    const w = card.offsetWidth, below = H0 - r.bottom - 24, above = r.top - 24;
    const down = below >= card.scrollHeight || below >= above;
    card.style.maxHeight = Math.max(90, Math.min(down ? below : above, H0 * 0.6)) + "px";
    card.style.left = Math.max(12, Math.min(W0 - w - 12, r.left + r.width / 2 - w / 2)) + "px";
    if (down) card.style.top = r.bottom + 10 + "px"; else card.style.bottom = H0 - r.top + 10 + "px";
    mark.classList.add("on");
    const key = e => { if (e.key === "Escape" || e.key.startsWith("Arrow") || e.key.startsWith("Page") || e.key === " ") { if (document.querySelector(".bref-pop")) return; e.preventDefault(); e.stopImmediatePropagation(); T.back(); } };
    document.addEventListener("keydown", key, true);
    // The phone's Back button closes it too.
    T.openLayer(() => { document.removeEventListener("keydown", key, true); mark.classList.remove("on"); el.remove(); pop = null; });
    let closing = false;
    el.addEventListener("click", e => { e.stopPropagation(); if (e.target === el && !closing) { closing = true; T.back(); } });
    card.focus({ preventScroll: true });
  }
  // Before the reader's own tap handling, which would turn the page.
  document.addEventListener("click", e => {
    const mark = e.target.closest && e.target.closest(".tr-fn");
    if (!mark) return;
    e.preventDefault(); e.stopPropagation();
    open(mark);
  }, true);

  T.footnotes = { addFrom, runsWithMarks, marksOf, readDocx };
})();
