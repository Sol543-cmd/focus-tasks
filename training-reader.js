// Focus Training on your phone: reading the book. The page-turning comes from Flint's reader
// (book pages laid out as columns, tap the sides or swipe to turn, Kindle-style themes, e-ink mode).
"use strict";

(() => {
  const T = window.T;
  const FONTS = {
    literata: ["Literata", '"Literata Variable", Georgia, serif', 1],
    sourceserif: ["Source Serif", '"Source Serif 4 Variable", Georgia, serif', 1],
    atkinson: ["Atkinson Hyperlegible", '"Atkinson Hyperlegible", system-ui, sans-serif', 1],
    georgia: ["Georgia", 'Georgia, "Times New Roman", serif', 1],
    system: ["System sans", 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', 1],
  };
  const SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 29, 32];
  const SPACING = { tight: 1.42, normal: 1.65, loose: 1.95 };
  const MARGINS = { narrow: 16, normal: 28, wide: 48 };
  const THEMES = ["auto", "white", "cream", "green", "dark", "black"];
  const DEFAULTS = { font: "literata", size: 4, spacing: "normal", margin: "normal", theme: "auto", layout: "pages", eink: "auto" };
  const P = (() => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("focus-train-read") || "{}") }; } catch { return { ...DEFAULTS }; } })();
  const save = () => { try { localStorage.setItem("focus-train-read", JSON.stringify(P)); } catch { /* private mode */ } };
  const EINK_GUESS = /boox|onyx|e-?ink|kobo|tolino|bigme|hisense|pocketbook|meebook|likebook/i.test(navigator.userAgent)
    || matchMedia("(update: slow)").matches || matchMedia("(monochrome)").matches;
  const isEink = () => P.eink === "on" || (P.eink === "auto" && EINK_GUESS);
  const fsPx = () => Math.round(SIZES[P.size] * (FONTS[P.font] || FONTS.literata)[2]);
  // The app's Text size works by zooming the whole page. Older phone and e-reader browsers lay out zoomed book columns
  // wrongly (lines cut at the bottom of a page, sentences skipped on the next), so the reader switches the zoom off
  // while it's open and makes the book's own text bigger by the same amount instead.
  const appScale = () => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-scale")); return v > 0 ? v : 1; };
  const textPx = () => Math.round(fsPx() * appScale());
  const HL = { yellow: "hl-y", green: "hl-g", blue: "hl-b" };

  const R = { el: null, page: 0, total: 1, step: 0, opts: null, chrome: false };
  T.reader = { prefs: P, savePrefs: save, isEink, THEMES, FONTS, SIZES };

  // ---------- The book as HTML ----------

  function runsHtml(p) {
    return (p.Runs || []).map(r => {
      let t = T.esc(r.Text || "");
      if (r.Italic) t = `<i>${t}</i>`;
      if (r.Bold) t = `<b>${t}</b>`;
      if (r.Super) t = `<sup>${t}</sup>`;
      return t;
    }).join("");
  }
  function chartHtml(c) {
    const head = "<tr><th></th>" + (c.SeriesNames || []).map(n => `<th>${T.esc(n)}</th>`).join("") + "</tr>";
    const rows = (c.Categories || []).map((cat, i) => `<tr><th>${T.esc(cat)}</th>` + (c.SeriesValues || []).map(s => `<td>${T.esc(s[i] ?? "")}</td>`).join("") + "</tr>").join("");
    return `<div class="tr-tablewrap"><table class="tr-chart"><caption>${T.esc(c.Title || "Chart")}</caption>${head}${rows}</table></div>`;
  }
  /** Paragraphs from..to of a book, ready to read (each block knows its paragraph number). */
  T.bookHtml = (courseId, from, to) => {
    const book = T.B(courseId).book;
    const out = [];
    let i = Math.max(0, from);
    to = Math.min(to, book.length);
    while (i < to) {
      const p = book[i];
      if (p.InTable) {
        const id = p.TableId, rows = {};
        const start = i, cols = new Set();
        while (i < to && book[i].InTable && book[i].TableId === id) { const q = book[i]; cols.add(q.Col); ((rows[q.Row] ||= {})[q.Col] ||= []).push(`<span data-para="${i}">${runsHtml(q)}</span>`); i++; }
        // A one-column "table" is the book's boxed sidebar (a box drawn round some text). It becomes a box of ordinary
        // paragraphs that continues across pages. As a table it could only sit whole on one page, so everything past the
        // first page of it was cut off and the next page jumped to the text after it.
        if (cols.size <= 1) {
          const inner = [];
          for (let j = start; j < i; j++) inner.push(blockHtml(book[j], j));
          out.push(`<div class="tr-box" data-para="${start}">${inner.join("")}</div>`);
          continue;
        }
        const body = Object.keys(rows).sort((a, b) => a - b).map(r => "<tr>" + Object.keys(rows[r]).sort((a, b) => a - b).map(c => `<td>${rows[r][c].join("<br>")}</td>`).join("") + "</tr>").join("");
        out.push(`<div class="tr-tablewrap" data-para="${start}"><table>${body}</table></div>`);
        continue;
      }
      if (p.Sidebar) {
        const start = i, parts = [];
        while (i < to && book[i].Sidebar && !book[i].InTable) { parts.push(blockHtml(book[i], i)); i++; }
        out.push(`<aside class="tr-side" data-para="${start}">${parts.join("")}</aside>`);
        continue;
      }
      out.push(blockHtml(p, i));
      i++;
    }
    return out.join("");
  };
  function blockHtml(p, i) {
    if (p.Image) return `<figure data-para="${i}"><img alt="" data-img="${T.esc(p.Image)}"><figcaption class="tr-missing">Picture: it downloads the next time you sync on Wi-Fi.</figcaption></figure>`;
    if (p.Chart) return `<div data-para="${i}">${chartHtml(p.Chart)}</div>`;
    const text = runsHtml(p);
    if (!text.trim()) return "";
    if (p.Heading > 0) { const h = Math.min(4, p.Heading + 1); return `<h${h} data-para="${i}">${text}</h${h}>`; }
    if (p.Caption) return `<p class="tr-cap" data-para="${i}">${text}</p>`;
    if (p.ListMark) return `<p class="tr-li" style="--lvl:${p.ListLevel || 0}" data-para="${i}"><span class="tr-mark">${T.esc(p.ListMark)}</span>${text}</p>`;
    return `<p data-para="${i}">${text}</p>`;
  }
  /** Puts pictures (kept on this device) into the page. */
  T.fillImages = async (root, courseId) => {
    for (const img of root.querySelectorAll("img[data-img]")) {
      const url = await T.mediaUrl(courseId, img.dataset.img);
      if (url) { img.src = url; img.nextElementSibling?.remove(); }
      else img.remove();
    }
  };
  /** Marks your highlights in the text. */
  T.markHighlights = (root, courseId) => {
    for (const h of T.highlights(courseId)) {
      const host = root.querySelector(`[data-para="${h.para}"]`);
      if (!host || !h.quote) continue;
      wrapText(host, h.quote, h);
    }
  };
  /** The text nodes of a paragraph, each with where it starts in the paragraph's text. */
  function textNodes(host) {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    const nodes = []; let len = 0;
    while (walker.nextNode()) { nodes.push([walker.currentNode, len]); len += walker.currentNode.nodeValue.length; }
    return { nodes, text: nodes.map(([n]) => n.nodeValue).join("") };
  }
  /** Finds a quote in a paragraph, ignoring differences in spaces and line breaks: [start, end] in its text, or null. */
  function findQuote(text, quote) {
    const want = quote.replace(/\s+/g, " ").trim();
    if (!want) return null;
    // The paragraph's text with runs of white space squeezed to one space, remembering where each character came from.
    let squeezed = "", map = [], space = false;
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) { if (!space && squeezed.length) { squeezed += " "; map.push(i); } space = true; continue; }
      space = false; squeezed += text[i]; map.push(i);
    }
    const at = squeezed.indexOf(want);
    if (at < 0) return null;
    return [map[at], map[at + want.length - 1] + 1];
  }
  /** Wraps characters start..end of a paragraph in highlight marks (one per text node it crosses). */
  function wrapOffsets(host, start, end, h) {
    const { nodes } = textNodes(host);
    for (const [node, off] of nodes) {
      const len = node.nodeValue.length;
      const a = Math.max(start, off), b = Math.min(end, off + len);
      if (a >= b) continue;
      let piece = node;
      if (a - off > 0) piece = piece.splitText(a - off);
      if (b - a < piece.nodeValue.length) piece.splitText(b - a);
      if (!piece.nodeValue.trim()) continue;
      const mark = document.createElement("mark");
      mark.className = HL[h.color] || HL.yellow; mark.dataset.hl = h.id;
      piece.parentNode.insertBefore(mark, piece);
      mark.append(piece);
    }
  }
  function wrapText(host, quote, h) {
    const found = findQuote(textNodes(host).text, quote);
    if (found) wrapOffsets(host, found[0], found[1], h);
  }

  // ---------- The reader ----------

  /**
   * Opens the book for reading.
   * opts: { courseId, from, to, title, chapter, goTo (a paragraph), doneLabel, onDone, onClose }
   */
  T.openReader = opts => {
    closeReader();
    R.opts = opts;
    const el = document.createElement("div");
    el.className = "trr"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", opts.title || "Book");
    el.innerHTML = `
      <div class="trr-top">
        <button class="trr-ic" data-act="close" aria-label="Close">✕</button>
        <div class="trr-title">${T.esc(opts.title || "")}</div>
        <button class="trr-ic" data-act="aa" aria-label="Text and page">Aa</button>
      </div>
      <div class="trr-frame"><div class="trr-clip"><div class="trr-cols tr-prose">${T.bookHtml(opts.courseId, opts.from, opts.to)}<div class="trr-end"></div></div></div></div>
      <div class="trr-foot"><span class="trr-prog"></span>${opts.onDone ? `<button class="tr-btn primary trr-done">${T.esc(opts.doneLabel || "Done reading")}</button>` : ""}</div>
      <div class="trr-hlbar" hidden role="toolbar" aria-label="Highlight"></div>
      <div class="trr-aa" hidden></div>`;
    document.body.append(el);
    R.el = el;
    document.documentElement.classList.add("tr-reading");
    applyPrefs();
    const cols = el.querySelector(".trr-cols");
    T.markHighlights(cols, opts.courseId);
    T.fillImages(cols, opts.courseId).then(() => relayout());
    bind();
    requestAnimationFrame(() => {
      layout();
      if (opts.goTo != null) showPara(opts.goTo); else goPage(0, false);
    });
    // Lay the pages out again when the book's font finishes loading or the bottom bar changes size.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (R.el === el) relayout(); });
    if (window.ResizeObserver) {
      let last = 0;
      R.ro = new ResizeObserver(() => { const h = el.querySelector(".trr-foot").offsetHeight + el.querySelector(".trr-top").offsetHeight; if (h !== last) { const first = !last; last = h; if (!first && R.el === el) relayout(); } });
      R.ro.observe(el.querySelector(".trr-foot")); R.ro.observe(el.querySelector(".trr-top"));
    }
  };
  function closeReader() {
    if (!R.el) return;
    if (R.ro) { R.ro.disconnect(); R.ro = null; }
    R.el.remove(); R.el = null;
    document.documentElement.classList.remove("tr-reading");
    window.removeEventListener("resize", relayout);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("selectionchange", onSelection);
  }
  T.closeReader = () => { const o = R.opts; closeReader(); o && o.onClose && o.onClose(); };
  /** Closing from the reader's own ✕ (or Done): through the phone's Back history when the page keeps one. */
  const requestClose = () => { const o = R.opts; if (o && o.requestClose) o.requestClose(); else T.closeReader(); };
  const q = sel => R.el.querySelector(sel);

  function applyPrefs() {
    if (!R.el) return;
    const f = FONTS[P.font] || FONTS.literata;
    const s = R.el.style;
    s.setProperty("--read", f[1]);
    s.setProperty("--fs", textPx() + "px");
    s.setProperty("--lh", SPACING[P.spacing]);
    s.setProperty("--m", MARGINS[P.margin] + "px");
    R.el.dataset.rtheme = isEink() && P.theme === "auto" ? "white" : P.theme;
    R.el.dataset.layout = P.layout;
    document.documentElement.classList.toggle("eink", isEink());
  }

  function layout() {
    const fr = q(".trr-frame"), clip = q(".trr-clip"), cols = q(".trr-cols");
    if (P.layout === "scroll") { cols.removeAttribute("style"); clip.removeAttribute("style"); R.total = 1; R.flow = false; R.pages = null; updateProgress(); return; }
    fr.scrollTop = 0;
    // The page sits exactly between the top bar and the bottom bar as they really are (the Done button can make the
    // bottom bar taller), so no line hides behind them.
    fr.style.top = q(".trr-top").offsetHeight + "px";
    fr.style.bottom = q(".trr-foot").offsetHeight + "px";
    const W = fr.clientWidth, H = Math.floor(fr.clientHeight), m = MARGINS[P.margin];
    const two = W >= 880 && W / H > 1.15;
    const gap = two ? Math.round(Math.max(48, m * 1.6)) : Math.max(40, m);
    const maxCol = textPx() * 34;
    const cw = Math.floor(two ? Math.min((W - 2 * m - gap) / 2, maxCol) : Math.min(W - 2 * m, maxCol));
    const box = two ? 2 * cw + gap : cw;
    R.flow = !two;
    if (R.flow) { flowLayout(fr, clip, cols, W, H, cw); return; }
    R.pages = null;
    cols.style.transition = "";
    Object.assign(clip.style, { position: "absolute", top: "0", bottom: "0", height: "", left: `${Math.floor((W - box) / 2)}px`, width: `${box}px`, overflow: "hidden" });
    Object.assign(cols.style, { width: `${box}px`, height: `${H}px`, columnWidth: `${cw}px`, columnGap: `${gap}px` });
    cols.style.setProperty("--pageH", `${H}px`); // pictures never taller than a page
    R.step = box + gap;
    R.total = Math.max(1, Math.ceil((cols.scrollWidth + gap) / R.step - 0.02));
  }
  /**
   * One page at a time (phones, the Boox, any window that isn't wide): the text runs down in one ordinary column, and
   * Focus works out where each page ends by measuring the lines themselves, ending each page after the last line that
   * fits whole. The browser's own page columns are only used for two pages side by side: some e-reader browsers place
   * lines in those columns wrongly, which cut off the last sentences at the bottom of every page.
   */
  function flowLayout(fr, clip, cols, W, H, cw) {
    Object.assign(cols.style, { width: `${cw}px`, height: "auto", columnWidth: "", columnGap: "", transform: "none", transition: "none" });
    cols.style.setProperty("--pageH", `${H}px`);
    Object.assign(clip.style, { position: "absolute", top: "0", bottom: "", height: `${H}px`, left: `${Math.floor((W - cw) / 2)}px`, width: `${cw}px`, overflow: "hidden" });
    // Every line of text (and every picture or table row), top to bottom, measured from the top of the text.
    const base = cols.getBoundingClientRect().top, raw = [];
    const rg = document.createRange(), walk = document.createTreeWalker(cols, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      if (!walk.currentNode.data.trim()) continue;
      rg.selectNodeContents(walk.currentNode);
      for (const r of rg.getClientRects()) if (r.height > 0) raw.push([r.top - base, r.bottom - base]);
    }
    cols.querySelectorAll("img, svg, hr").forEach(e => { const r = e.getBoundingClientRect(); if (r.height > 0) raw.push([r.top - base, r.bottom - base]); });
    raw.sort((a, b) => a[0] - b[0]);
    const lines = [];
    for (const l of raw) {
      const last = lines[lines.length - 1];
      if (last && l[0] < last[1] - 1) last[1] = Math.max(last[1], l[1]); // the same line (a footnote mark, bold words)
      else lines.push([l[0], l[1]]);
    }
    const pages = [];
    // A big heading's letters can reach a few pixels above its line: start the first page above them.
    let start = lines.length ? Math.min(0, Math.floor(lines[0][0])) : 0, i = 0;
    while (i < lines.length && pages.length < 5000) {
      const limit = start + H;
      let j = i;
      while (j < lines.length && lines[j][1] <= limit + 0.5) j++;
      if (j === i) {
        // Something taller than a page (rare): show it a page at a time.
        pages.push({ start, h: H });
        start += H;
        while (i < lines.length && lines[i][1] <= start + 0.5) i++;
        if (i < lines.length && lines[i][0] > start) start = lines[i][0];
        continue;
      }
      if (j >= lines.length) { pages.push({ start, h: Math.min(H, Math.ceil(lines[j - 1][1] - start) + 2) }); break; }
      const next = lines[j][0];
      pages.push({ start, h: Math.min(H, Math.floor(next - start)) });
      start = next; i = j;
    }
    if (!pages.length) pages.push({ start: 0, h: H });
    R.pages = pages;
    R.step = 0;
    R.total = pages.length;
  }
  function relayout() {
    if (!R.el) return;
    const frac = R.total > 1 ? R.page / (R.total - 1) : 0;
    layout();
    goPage(Math.round(frac * (R.total - 1)), false);
  }
  function goPage(p, animate = true) {
    if (P.layout === "scroll") { updateProgress(); return; }
    R.page = Math.max(0, Math.min(R.total - 1, p));
    const cols = q(".trr-cols");
    if (R.flow && R.pages) {
      // One page: move the text up to where this page starts, and show only its whole lines.
      const pg = R.pages[R.page];
      cols.style.transform = `translateY(${-pg.start}px)`;
      q(".trr-clip").style.height = `${pg.h}px`;
      updateProgress();
      return;
    }
    const anim = animate && !isEink();
    if (!anim) cols.style.transition = "none";
    cols.style.transform = `translateX(${-R.page * R.step}px)`;
    if (!anim) { void cols.offsetWidth; cols.style.transition = ""; }
    updateProgress();
  }
  function turn(d) {
    hideBar();
    if (P.layout !== "pages") { const fr = q(".trr-frame"); fr.scrollBy({ top: d * fr.clientHeight * 0.9, behavior: isEink() ? "auto" : "smooth" }); return; }
    goPage(R.page + d);
    setChrome(false);
  }
  /** Turns to the page with a paragraph on it (and flashes it). */
  function showPara(i) {
    const cols = q(".trr-cols");
    let el = cols.querySelector(`[data-para="${i}"]`);
    if (!el) { const all = [...cols.querySelectorAll("[data-para]")]; el = all.filter(x => +x.dataset.para <= i).pop() || all[0]; }
    if (!el) return goPage(0, false);
    if (P.layout === "scroll") el.scrollIntoView({ block: "center" });
    else {
      if (R.flow && R.pages) {
        const y = el.getBoundingClientRect().top - cols.getBoundingClientRect().top;
        let pg = 0;
        R.pages.forEach((p, k) => { if (p.start <= y + 2) pg = k; });
        goPage(pg, false);
      } else {
        const x = el.getBoundingClientRect().left - cols.getBoundingClientRect().left;
        goPage(Math.floor((x + 2) / R.step), false);
      }
    }
    el.classList.add("tr-flash");
    setTimeout(() => el.classList.remove("tr-flash"), 2400);
  }
  function updateProgress() {
    if (!R.el) return;
    const fr = q(".trr-frame");
    let atEnd;
    if (P.layout === "scroll") {
      const h = fr.scrollHeight - fr.clientHeight;
      const frac = h > 0 ? fr.scrollTop / h : 1;
      q(".trr-prog").textContent = `${Math.round(frac * 100)}%`;
      atEnd = frac > 0.97;
    } else {
      q(".trr-prog").textContent = `Page ${R.page + 1} of ${R.total}`;
      atEnd = R.page >= R.total - 1;
    }
    const done = q(".trr-done");
    if (done) done.classList.toggle("ready", atEnd);
  }
  function setChrome(on) { R.chrome = on; R.el.classList.toggle("chrome", on); }

  function bind() {
    const fr = q(".trr-frame");
    let sx = 0, sy = 0, swiped = 0;
    fr.addEventListener("touchstart", e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    fr.addEventListener("touchend", e => {
      if (!getSelection().isCollapsed || P.layout !== "pages") return;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) { swiped = Date.now(); turn(dx < 0 ? 1 : -1); }
    }, { passive: true });
    fr.addEventListener("click", e => {
      if (Date.now() - swiped < 400 || !getSelection().isCollapsed) return;
      if (Date.now() - barShownAt < 450) return; // the tap that ended a selection
      const mark = e.target.closest("mark[data-hl]");
      if (mark) { showMarkBar(mark); return; }
      if (!q(".trr-hlbar").hidden) { hideBar(); return; }
      if (!q(".trr-aa").hidden) { q(".trr-aa").hidden = true; return; }
      const x = (e.clientX - fr.getBoundingClientRect().left) / fr.clientWidth;
      if (P.layout === "pages" && x < 0.28) turn(-1);
      else if (P.layout === "pages" && x > 0.72) turn(1);
      else setChrome(!R.chrome);
    });
    fr.addEventListener("scroll", () => { if (P.layout === "scroll") updateProgress(); }, { passive: true });
    R.el.querySelector("[data-act=close]").onclick = () => requestClose();
    R.el.querySelector("[data-act=aa]").onclick = () => toggleAa();
    const done = q(".trr-done");
    if (done) done.onclick = () => { const o = R.opts; requestClose(); o.onDone(); };
    // Tapping the bar mustn't clear the selection before the color is picked.
    q(".trr-hlbar").addEventListener("pointerdown", e => e.preventDefault());
    q(".trr-hlbar").addEventListener("mousedown", e => e.preventDefault());
    window.addEventListener("resize", relayout);
    // In page view nothing may scroll inside the page (selecting toward an edge used to nudge it, shifting the text).
    for (const box of [q(".trr-clip"), fr]) {
      box.addEventListener("scroll", () => { if (P.layout !== "scroll" && (box.scrollTop || box.scrollLeft)) { box.scrollTop = 0; box.scrollLeft = 0; } });
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("selectionchange", onSelection);
  }
  function onKey(e) {
    if (!R.el || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) { e.preventDefault(); turn(1); }
    else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); turn(-1); }
    else if (e.key === "Escape") requestClose();
  }

  // ---------- Highlights (select text, pick a color) ----------

  // The highlight bar sits along the bottom of the reader (Android's and Boox's own Copy/Share menu appears by the
  // selection, so a bar there was hidden behind it). It follows the selection while you drag its handles.
  let selTimer = null, pending = null, barShownAt = 0;
  function onSelection() {
    clearTimeout(selTimer);
    selTimer = setTimeout(readSelection, 120);
  }
  /** The range cut down to the text on the page on screen (whole range returned as is when it's already within it). */
  function keepToPage(range) {
    if (P.layout === "scroll") return range;
    const clip = q(".trr-clip"), cols = q(".trr-cols");
    if (!clip || !cols) return range;
    const c = clip.getBoundingClientRect();
    const charRect = (node, k) => {
      const r = document.createRange();
      for (let i = k; i < Math.min(node.length, k + 4); i++) {
        r.setStart(node, i); r.setEnd(node, i + 1);
        const b = r.getBoundingClientRect();
        if (b.height > 0) return b;
      }
      return null;
    };
    // Page order: earlier pages are above (one page) or to the left (two pages side by side).
    const afterStart = b => !b || (R.flow ? b.top >= c.top - 1 : b.left >= c.left - 1);
    const beforeEnd = b => !b || (R.flow ? b.bottom <= c.bottom + 1 : b.right <= c.right + 1);
    const nodes = [];
    const w = document.createTreeWalker(cols, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (w.currentNode.length) nodes.push(w.currentNode);
    if (!nodes.length) return range;
    const startPos = () => {
      for (const n of nodes) {
        if (!afterStart(charRect(n, n.length - 1))) continue;
        let lo = 0, hi = n.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (afterStart(charRect(n, mid))) hi = mid; else lo = mid + 1; }
        return [n, lo];
      }
      return null;
    };
    const endPos = () => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (!beforeEnd(charRect(n, 0))) continue;
        let lo = 0, hi = n.length - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beforeEnd(charRect(n, mid))) lo = mid; else hi = mid - 1; }
        return [n, lo + 1];
      }
      return null;
    };
    const first = startPos(), last = endPos();
    if (!first || !last) return range;
    let out = range;
    const pageStart = document.createRange(); pageStart.setStart(first[0], first[1]);
    const pageEnd = document.createRange(); pageEnd.setStart(last[0], last[1]);
    if (range.compareBoundaryPoints(Range.START_TO_START, pageStart) < 0) { out = out.cloneRange(); out.setStart(first[0], first[1]); }
    if (range.compareBoundaryPoints(Range.END_TO_START, pageEnd) > 0) { if (out === range) out = out.cloneRange(); out.setEnd(last[0], last[1]); }
    return out;
  }
  function readSelection() {
    if (!R.el || R.opts.chapter == null) return;
    const sel = getSelection();
    const bar = q(".trr-hlbar");
    if (sel.isCollapsed || !sel.rangeCount) { if (pending) { pending = null; hideBar(); } return; }
    let range = sel.getRangeAt(0);
    const cols = q(".trr-cols");
    if (!cols.contains(range.commonAncestorContainer)) return;
    // Keep the selection to the page you can see. Dragging a selection handle toward the top or bottom bar used to reach
    // text hidden above or below the page, so the selection jumped back and highlighted earlier sections.
    const kept = keepToPage(range);
    if (kept !== range) {
      range = kept;
      try { sel.removeAllRanges(); sel.addRange(kept); } catch { /* the browser keeps its own */ }
      if (range.collapsed) return;
    }
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const host = startEl && startEl.closest("[data-para]");
    if (!host || !cols.contains(host)) return;
    // Only the part inside the paragraph where the selection starts (a highlight belongs to one paragraph).
    const r = range.cloneRange();
    if (!host.contains(r.endContainer)) r.setEnd(host, host.childNodes.length);
    const { nodes } = textNodes(host);
    const offsetOf = (container, offset) => {
      for (const [node, off] of nodes) if (node === container) return off + offset;
      // The edge is an element: count the text before it.
      const pre = document.createRange(); pre.setStart(host, 0); pre.setEnd(container, offset);
      return pre.toString().length;
    };
    const start = offsetOf(r.startContainer, r.startOffset), end = offsetOf(r.endContainer, r.endOffset);
    const quote = r.toString().replace(/\s+/g, " ").trim();
    if (quote.length < 2 || end <= start) return;
    pending = { host, start, end, quote };
    if (bar.hidden || bar.dataset.mode !== "new") {
      bar.dataset.mode = "new";
      bar.innerHTML = `<span class="trr-hl-label">Highlight</span>
        <button data-c="yellow" class="sw hl-y" aria-label="Yellow"></button><button data-c="green" class="sw hl-g" aria-label="Green"></button><button data-c="blue" class="sw hl-b" aria-label="Blue"></button>
        <button data-x class="trr-hl-x" aria-label="Cancel">✕</button>`;
      bar.onclick = e => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.x != null) { getSelection().removeAllRanges(); pending = null; hideBar(); return; }
        if (b.dataset.c && pending) addHighlight(pending, b.dataset.c);
      };
      bar.hidden = false;
      barShownAt = Date.now();
    }
  }
  function addHighlight(p, color) {
    const id = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
    T.add({ Kind: "highlight", Question: id, Chapter: R.opts.chapter, Para: +p.host.dataset.para, Quote: p.quote.slice(0, 600), Color: color }, R.opts.courseId);
    pending = null;
    getSelection().removeAllRanges();
    wrapOffsets(p.host, p.start, p.end, { id, color });
    hideBar();
  }
  function showMarkBar(mark) {
    const bar = q(".trr-hlbar");
    bar.dataset.mode = "mark";
    bar.innerHTML = `<span class="trr-hl-label">“${T.esc(mark.textContent.slice(0, 40))}${mark.textContent.length > 40 ? "…" : ""}”</span>
      <button data-rm class="tr-btn">Remove highlight</button><button data-x class="trr-hl-x" aria-label="Close">✕</button>`;
    bar.onclick = e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.rm != null) {
        T.add({ Kind: "unhighlight", Question: mark.dataset.hl }, R.opts.courseId);
        R.el.querySelectorAll(`mark[data-hl="${CSS.escape(mark.dataset.hl)}"]`).forEach(m => { const parent = m.parentNode; m.replaceWith(...m.childNodes); parent.normalize(); });
      }
      hideBar();
    };
    bar.hidden = false;
    barShownAt = Date.now();
  }
  function hideBar() { if (R.el) { const bar = q(".trr-hlbar"); bar.hidden = true; bar.dataset.mode = ""; } }

  // ---------- Text and page settings ----------

  function toggleAa() {
    const aa = q(".trr-aa");
    if (!aa.hidden) { aa.hidden = true; return; }
    aa.hidden = false;
    paintAa();
  }
  function seg(key, list, label) {
    return `<div class="trr-row"><span>${label}</span><div class="tr-seg">${list.map(([v, t]) => `<button data-k="${key}" data-v="${v}" aria-pressed="${String(P[key]) === String(v)}">${t}</button>`).join("")}</div></div>`;
  }
  function paintAa() {
    const aa = q(".trr-aa");
    aa.innerHTML = `
      <div class="trr-row"><span>Size</span><div class="tr-seg"><button data-size="-1" aria-label="Smaller">A−</button><b>${fsPx()}</b><button data-size="1" aria-label="Bigger">A+</button></div></div>
      ${seg("font", Object.entries(FONTS).map(([k, f]) => [k, f[0]]), "Font")}
      ${seg("theme", THEMES.map(t => [t, t[0].toUpperCase() + t.slice(1)]), "Page")}
      ${seg("spacing", [["tight", "Tight"], ["normal", "Normal"], ["loose", "Loose"]], "Lines")}
      ${seg("margin", [["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"]], "Margins")}
      ${seg("layout", [["pages", "Pages"], ["scroll", "Scroll"]], "Turn")}
      ${seg("eink", [["auto", "Auto"], ["on", "On"], ["off", "Off"]], "E-ink")}`;
    aa.onclick = e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.size) P.size = Math.max(0, Math.min(SIZES.length - 1, P.size + +b.dataset.size));
      else if (b.dataset.k) P[b.dataset.k] = b.dataset.v;
      save(); applyPrefs(); paintAa(); relayout();
    };
  }
})();
