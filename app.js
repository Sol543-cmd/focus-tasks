// Focus Tasks: the app (screens, signing in, reading and saving the task files).
"use strict";
// Settings live in config.js.
const CLIENT_ID = String((window.FOCUS_CONFIG || {}).clientId || "PASTE");
const FOLDER = String((window.FOCUS_CONFIG || {}).folder || "Focus");

// Hardening: the page may only ever touch these three files, in the Focus folder, and nothing else.
const ALLOWED_FILES = new Set(["task-bin.json", "resolved-tasks.json", "projects.json", "task-removed.json",
                               "personal-tasks.json", "personal-finished.json", "personal-projects.json", "personal-removed.json"]);
/** Your own order for each tab (long-press and drag), shared by your phone, Boox and the web. Only this app uses it. */
const ORDER_FILE = "web-task-order.json";
ALLOWED_FILES.add(ORDER_FILE);
/** Two pages: your tasks, and (swipe) your personal tasks, each with its own three files. */
const FILESETS = {
  main: ["task-bin.json", "resolved-tasks.json", "projects.json", "task-removed.json"],
  personal: ["personal-tasks.json", "personal-finished.json", "personal-projects.json", "personal-removed.json"]
};
/** Where Focus opens (⋯ → Opens to): a tab, and for Tasks or Personal a view. "last" = where you left off. */
const OPEN_TABS = [["main", "Tasks"], ["personal", "Personal"], ["training", "Training"], ["calendar", "Calendar"], ["last", "Last used"]];
const OPEN_VIEWS = [["all", "All"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["upcoming", "Upcoming"], ["undated", "Undated"], ["byproject", "Projects"], ["done", "Done"]];
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
function openingTab() {
  const t = lsGet("focus-open-tab", "personal");
  if (t === "last") { const l = lsGet("focus-last-tab", "personal"); return OPEN_TABS.some(x => x[0] === l && l !== "last") ? l : "personal"; }
  return OPEN_TABS.some(x => x[0] === t) ? t : "personal";
}
let tab = openingTab();
let mode = tab === "main" ? "main" : tab === "personal" ? "personal" : (lsGet("focus-last-side", "personal") === "main" ? "main" : "personal");
const files = () => FILESETS[mode];
// Read only: the calendar Focus shares, and day plans (for the calendar view).
const READ_ONLY = name => name === "calendar-share.json" || /^plans\/\d{4}-\d{2}-\d{2}\.json$/.test(name);
function fileUrl(name, writing) {
  if (!ALLOWED_FILES.has(name) && (writing || !READ_ONLY(name))) throw new Error("Blocked: this page only works with Focus's task files.");
  if (!/^[A-Za-z0-9 _-]{1,64}$/.test(FOLDER)) throw new Error("Blocked: the folder name in config.js isn't allowed.");
  return GRAPH + encodeURIComponent(FOLDER) + "/" + name.split("/").map(encodeURIComponent).join("/") + ":/content";
}

const SCOPES = ["Files.ReadWrite"];
const GRAPH = "https://graph.microsoft.com/v1.0/me/drive/root:/";
const $ = id => document.getElementById(id);

let client, account;
let bin = [], resolved = [], projects = [];
/** What a page opens on: All, unless you chose Today in the ⋯ menu ("personal" or "main"). */
const validView = v => OPEN_VIEWS.some(x => x[0] === v);
function openingView(m) {
  const v = lsGet("focus-open-" + m, "all");
  if (lsGet("focus-open-tab", "personal") === "last") { const l = lsGet("focus-last-view-" + m, v); return validView(l) ? l : "all"; }
  return validView(v) ? v : "all";
}
let view = openingView(mode), chip = "all", search = "", busy = false;
let filtersOpen = false;

const today = () => startOfDay(new Date());
function setStatus(text, isError) { $("status").textContent = text || ""; $("status").classList.toggle("error", !!isError); }
function toast(text) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = text; document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

// ---------- Signing in ----------

async function start() {
  if (CLIENT_ID.startsWith("PASTE")) { setStatus("This page isn't set up yet: add your client ID (see SETUP.md).", true); return; }
  // Signed in before: show your last copy right away, and sync behind it.
  const known = localStorage.getItem("focus-known") === "1" && cacheGet(files()[0]) != null;
  if (known) { showSignedIn(true); showState(); setStatus("Syncing…"); }
  if (window.NativeAuth) {
    // The Android app: its own long-lasting Microsoft sign-in (native.js).
    await NativeAuth.init(err => {
      if (err) { setStatus("Sign-in problem: " + err.message, true); return; }
      const was = !!account; account = NativeAuth.account();
      lsSet("focus-known", "1");
      if (needsSignIn) { needsSignIn = false; showReconnect(false); }
      showSignedIn(true);
      if (!was) window.dispatchEvent(new Event("focus-signed-in"));
      reload();
    });
    account = NativeAuth.account();
    try { if (account) localStorage.setItem("focus-known", "1"); else localStorage.removeItem("focus-known"); } catch { /* private mode */ }
    showSignedIn(!!account);
    if (account) { window.dispatchEvent(new Event("focus-signed-in")); reload(); }
    return;
  }
  client = new window.msal.PublicClientApplication({
    auth: { clientId: CLIENT_ID, authority: "https://login.microsoftonline.com/common", redirectUri: location.origin + location.pathname },
    // Remembered on this phone, so you stay signed in between visits. Sign out with ⎋ to forget it.
    cache: { cacheLocation: "localStorage" }
  });
  try { const r = await client.handleRedirectPromise(); account = (r && r.account) || client.getAllAccounts()[0]; }
  catch (e) { setStatus("Sign-in problem: " + e.message, true); }
  if (!account && known) account = client.getAllAccounts()[0];
  try { if (account) localStorage.setItem("focus-known", "1"); else localStorage.removeItem("focus-known"); } catch { /* private mode */ }
  showSignedIn(!!account);
  if (account) { window.dispatchEvent(new Event("focus-signed-in")); reload(); }
}
function showSignedIn(on) {
  $("boot").classList.add("hidden"); // the app has started
  $("signedOut").classList.toggle("hidden", on);
  $("app").classList.toggle("hidden", !on);
  $("addbar").classList.toggle("hidden", !on);
  ["menuBtn", "projectsBtn", "bnav"].forEach(id => $(id).classList.toggle("hidden", !on));
  if (on) setTab(tab, true);
}
let needsSignIn = false;
async function token() {
  try {
    const t = window.NativeAuth ? await NativeAuth.getToken() : (await client.acquireTokenSilent({ scopes: SCOPES, account })).accessToken;
    if (needsSignIn) { needsSignIn = false; showReconnect(false); }
    return t;
  } catch (e) {
    const code = String((e && (e.errorCode || e.name)) || "") + " " + String((e && e.message) || "");
    if ((e && e.code === "signin") || /interaction|login_required|consent_required|no_tokens|no_account|monitor_window_timeout|invalid_grant|block_token/i.test(code)) {
      // Microsoft wants a quick check. Don't jump away: keep showing your copy and offer a one-tap Reconnect.
      needsSignIn = true; showReconnect(true);
      const err = new Error("Tap Reconnect to sync with OneDrive. Your changes are kept on this phone."); err.code = "signin"; throw err;
    }
    throw e;
  }
}
function showReconnect(on) { const r = $("reconnect"); if (r) r.classList.toggle("hidden", !on); }
function reconnect() {
  setStatus("Reconnecting…");
  if (window.NativeAuth) { NativeAuth.signIn(account && account.username).catch(e => setStatus(e.message, true)); return; }
  client.acquireTokenRedirect({ scopes: SCOPES, account, loginHint: account && account.username });
}

// ---------- Kept on this phone: opens instantly, saves instantly, syncs in the background ----------

const cacheKey = name => "focus-file:" + name;
function cacheGet(name) { try { const t = localStorage.getItem(cacheKey(name)); return t == null ? null : JSON.parse(t); } catch { return null; } }
function cachePut(name, data) { try { localStorage.setItem(cacheKey(name), JSON.stringify(data)); } catch { /* full or private: still works online */ } if (window.Reminders) Reminders.changed(); }
const arr = x => (Array.isArray(x) ? x : []);
/** Changes made here that haven't reached OneDrive yet (kept even if you close the app). */
let pending = (() => { try { return JSON.parse(localStorage.getItem("focus-pending") || "[]"); } catch { return []; } })();
function savePending() { try { localStorage.setItem("focus-pending", JSON.stringify(pending)); } catch { /* private mode */ } if (window.Reminders) Reminders.changed(); }
function diffList(before, after) {
  const old = new Map(before.map(x => [x.Id, JSON.stringify(x)]));
  const ids = new Set(after.map(x => x.Id));
  return { up: after.filter(x => old.get(x.Id) !== JSON.stringify(x)), rm: before.filter(x => !ids.has(x.Id)).map(x => x.Id) };
}
function applyDiff(list, d) {
  const rm = new Set(d.rm);
  const out = list.filter(x => !rm.has(x.Id));
  for (const x of d.up) { const i = out.findIndex(y => y.Id === x.Id); if (i >= 0) out[i] = x; else out.push(x); }
  return out;
}
/** A page's lists: the last copy from OneDrive, with your waiting changes on top. */
function localState(m) {
  const [bf, rf, pf] = FILESETS[m];
  const b0 = cacheGet(bf);
  if (b0 == null) return null;
  let b = arr(b0), r = arr(cacheGet(rf)), p = arr(cacheGet(pf));
  for (const op of pending.filter(o => o.mode === m)) { b = applyDiff(b, op.bin); r = applyDiff(r, op.resolved); p = applyDiff(p, op.projects); }
  return [b, r, p];
}
function showState() {
  const st = localState(mode);
  if (!st) return false;
  [bin, resolved, projects] = st;
  render();
  return true;
}
let flushing = null, flushTimer = null;
function scheduleFlush(ms = 300) { clearTimeout(flushTimer); flushTimer = setTimeout(() => flush().catch(syncError), ms); }
/** Sends waiting changes, each applied to the newest copy of the files so edits from your computers aren't lost. */
function flush() {
  let sent = false;
  return flushing || (flushing = doFlush().then(() => { sent = true; }).finally(() => {
    flushing = null;
    // Changed something while the last ones were being sent: send it right after. Otherwise try again shortly (offline, or OneDrive busy).
    if (pending.length && !needsSignIn) scheduleFlush(sent && account ? 300 : 20000);
  }));
}
async function doFlush() {
  if (!account || !pending.length) return;
  for (const m of ["main", "personal"]) {
    const ops = pending.filter(o => o.mode === m);
    if (!ops.length) continue;
    const [bf, rf, pf, xf] = FILESETS[m];
    const [b, r, p, x] = await Promise.all([bf, rf, pf, xf].map(n => readFile(n)));
    const lists = { bin: arr(b), resolved: arr(r), projects: arr(p) }, removed = arr(x);
    const gone = new Set(removed.map(e => e.Id)), newGone = [], touched = {};
    for (const op of ops) {
      for (const k of ["bin", "resolved", "projects"]) {
        const d = op[k];
        if (!d.up.length && !d.rm.length) continue;
        touched[k] = true;
        // A task deleted or finished on a computer stays gone, even if it was edited here.
        lists[k] = applyDiff(lists[k], { up: k === "bin" ? d.up.filter(t => !gone.has(t.Id)) : d.up, rm: d.rm });
        if (k === "bin") for (const id of d.rm) if (!gone.has(id)) { gone.add(id); newGone.push({ Id: id, At: op.at }); }
      }
    }
    // Tasks finished or deleted here go in the removal record, so your computers know they're really gone.
    if (newGone.length) await writeFile(xf, removed.concat(newGone));
    if (touched.bin) await writeFile(bf, lists.bin);
    if (touched.resolved) await writeFile(rf, lists.resolved);
    if (touched.projects) await writeFile(pf, lists.projects);
    pending = pending.filter(o => !ops.includes(o));
    savePending();
    if (m === mode) showState();
  }
  setStatus("Synced, " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
}
function syncError(e) {
  if (e && e.code === "signin") setStatus(e.message);
  else if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed/i.test((e && e.message) || "")) setStatus(pending.length ? `Offline: ${pending.length} change${pending.length === 1 ? "" : "s"} saved here, syncing when you're back online.` : "Offline: showing your last copy.");
  else setStatus(e.message, true);
}

// ---------- The Focus files in OneDrive ----------

async function readFile(name) {
  const res = await fetch(fileUrl(name), { headers: { Authorization: "Bearer " + await token() }, cache: "no-store" });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Couldn't read ${name} (${res.status})`);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error(`${name} is busy syncing; trying again shortly.`); }
  data = Array.isArray(data) ? data : (data && typeof data === "object" ? data : []);
  cachePut(name, data);
  return data;
}
async function writeFile(name, data) {
  const res = await fetch(fileUrl(name, true), {
    method: "PUT", headers: { Authorization: "Bearer " + await token(), "Content-Type": "application/json" },
    body: JSON.stringify(data, null, 2)
  });
  if (!res.ok) throw new Error(`Couldn't save ${name} (${res.status})`);
  cachePut(name, data);
}
async function reload() {
  showState();
  if (!account) return;
  try {
    setStatus("Syncing…");
    if (pending.length) await flush();
    const wanted = mode;
    await Promise.all([...files().slice(0, 3).map(readFile), syncOrder().catch(e => { if (e && e.code === "signin") throw e; console.warn("Task order:", e.message); }),
      window.Reminders ? Reminders.sync().catch(e => { if (e && e.code === "signin") throw e; console.warn("Reminder times:", e.message); }) : null]);
    if (wanted !== mode) return; // you switched pages while it loaded
    showState();
    setStatus("Up to date, " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
  } catch (e) { syncError(e); }
}
/** A change shows at once and is kept on this phone; it reaches OneDrive in the background,
 *  applied to the newest copy of the files so edits from your computers aren't lost. */
function change(fn, message) {
  const clone = x => JSON.parse(JSON.stringify(arr(x)));
  const b = clone(bin), r = clone(resolved), p = clone(projects);
  const before = new Map(b.map(t => [t.Id, JSON.stringify(t)]));
  fn(b, r, p);
  // Every task added or changed here gets the time of the change (in the same form as your computers use),
  // so your computers always know it's newer than any old copy, and never mistake it for one.
  const stamp = new Date().toISOString();
  for (const t of b) {
    if (!t.CreatedAt) t.CreatedAt = iso(new Date());
    if (before.get(t.Id) !== JSON.stringify(t)) t.Modified = stamp;
  }
  const op = { mode, at: stamp, bin: diffList(arr(bin), b), resolved: diffList(arr(resolved), r), projects: diffList(arr(projects), p) };
  if (!["bin", "resolved", "projects"].some(k => op[k].up.length || op[k].rm.length)) return;
  pending.push(op); savePending();
  bin = b; resolved = r; projects = p;
  render();
  if (message) toast(message);
  setStatus(account ? "Saved · syncing…" : "Saved on this phone.");
  scheduleFlush(250);
}

// ---------- Your own order ----------

/** Tomorrow in Personal; in Tasks, Monday on a Friday (as on your computer). */
const skipsWeekend = () => mode === "main" && new Date().getDay() === 5;
const nextDay = () => addDays(today(), skipsWeekend() ? 3 : 1);
const nextDayName = () => (skipsWeekend() ? "Monday" : "Tomorrow");
function isNextDay(t) { const n = nextDay(); return t.PlannedFor === ymd(n) || sameDay(dueOf(t), n) || sameDay(parseDate(t.SnoozedUntil), n); }
const inView = (v, tasks) => (v === "today" ? tasks.filter(isToday) : v === "tomorrow" ? tasks.filter(isNextDay) : v === "undated" ? tasks.filter(isUndated) : tasks);

/** { main: { today: { ids, names, at } … }, personal: { … } }. names: a repeating task's text, since each time around it's a new task. */
let orders = (() => { try { return JSON.parse(localStorage.getItem("focus-order") || "{}") || {}; } catch { return {}; } })();
const orderOf = key => { const o = (orders[mode] || {})[key]; return o && Array.isArray(o.ids) && o.ids.length ? o : null; };
/** Tasks in your order for a tab, with any you haven't placed after them in Focus's usual order (keep: they're already sorted). */
function inOrder(tasks, key, keep) {
  const usual = keep ? tasks : sortTasks(tasks, today()), o = orderOf(key);
  if (!o) return usual;
  const at = new Map(o.ids.map((id, i) => [id, i])), live = new Set(bin.map(t => t.Id)), byName = new Map();
  o.ids.forEach((id, i) => { const n = (o.names || {})[id]; if (n && !live.has(id) && !byName.has(n)) byName.set(n, i); });
  const pos = t => at.get(t.Id) ?? (t.Repeat ? byName.get(t.Text) : undefined) ?? Infinity;
  return usual.map((t, i) => [t, pos(t), i]).sort((a, b) => (a[1] === b[1] ? a[2] - b[2] : a[1] - b[1])).map(x => x[0]);
}
/** Saves the order you dragged a tab into. shown: the ids on screen, top to bottom. */
function setOrder(key, shown) {
  const d = today(), old = orderOf(key) || { ids: [], names: {} }, ids = shown.slice(), have = new Set(ids);
  /** Puts back what isn't on screen, each after the one it used to follow. */
  const weave = base => base.forEach((id, i) => {
    if (have.has(id)) return;
    let k = i - 1; while (k >= 0 && !have.has(base[k])) k--;
    ids.splice(k < 0 ? 0 : ids.indexOf(base[k]) + 1, 0, id); have.add(id);
  });
  // Tasks of this tab that a search or filter is hiding (or, in one project's page, the other projects' tasks).
  const open = bin.filter(t => key === "upcoming" || key === "tomorrow" || !isSnoozed(t, d));
  if (key === "projects") {
    const of = t => projects.findIndex(p => p.Id === t.Project);
    weave([...projects.map((p, n) => n), -1].flatMap(n => inOrder(open.filter(t => of(t) === n), key)).map(t => t.Id));
  } else if (key !== "upcoming") weave(inOrder(inView(key, open), key).map(t => t.Id));
  // Tasks placed before that aren't in the tab today, like a repeating one that's done until tomorrow.
  const live = new Map(bin.map(t => [t.Id, t])), names = {}, again = new Set(bin.filter(t => t.Repeat).map(t => t.Text));
  const oldName = id => (old.names || {})[id], shownNames = new Set(ids.map(id => (live.get(id) || {}).Text));
  weave(old.ids.filter(id => have.has(id) || live.has(id) || (again.has(oldName(id)) && !shownNames.has(oldName(id)))));
  for (const id of ids) { const t = live.get(id); if (t ? t.Repeat : (old.names || {})[id]) names[id] = t ? t.Text : old.names[id]; }
  putOrder(key, { ids: ids.slice(0, 1000), names, at: new Date().toISOString() });
}
function putOrder(key, value) {
  (orders[mode] ||= {})[key] = value;
  keepOrders(); lsSet("focus-order-new", "1");
  clearTimeout(orderTimer);
  orderTimer = setTimeout(() => { if (account) syncOrder().catch(syncError); }, 900);
}
let orderTimer = 0;
const keepOrders = () => lsSet("focus-order", JSON.stringify(orders));
/** Each tab's newest order wins, whichever device it was dragged on. */
let ordering = null;
function syncOrder() {
  if (ordering) return ordering;
  return ordering = (async () => {
    const theirs = await readFile(ORDER_FILE);
    const mine = lsGet("focus-order-new", "") === "1";
    let send = false, got = false;
    for (const m of ["main", "personal"]) {
      const a = orders[m] || {}, b = (theirs && theirs[m]) || {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const x = a[key], y = b[key];
        if (y && Array.isArray(y.ids) && (!x || String(y.at) > String(x.at))) { (orders[m] ||= {})[key] = y; got = true; }
        else if (x && (!y || String(x.at) > String(y.at))) send = true;
      }
    }
    if (got) { keepOrders(); render(); }
    if (send && mine) {
      const sent = JSON.stringify(orders);
      await writeFile(ORDER_FILE, { format: 1, main: orders.main || {}, personal: orders.personal || {} });
      if (JSON.stringify(orders) === sent) lsSet("focus-order-new", "");
    }
  })().finally(() => { ordering = null; if (lsGet("focus-order-new", "") === "1" && account && navigator.onLine) { clearTimeout(orderTimer); orderTimer = setTimeout(() => syncOrder().catch(() => {}), 15000); } });
}
const orderKey = () => (view === "byproject" || view.startsWith("project:") ? "projects" : view);
/** Under a list you've put in your own order: a way back to the usual one. */
function orderNote(list) {
  if (!orderOf(orderKey())) return;
  const p = document.createElement("p"); p.className = "ordernote";
  p.innerHTML = `In your order. <button type="button" class="link">Use Focus's order</button>`;
  p.querySelector("button").onclick = () => {
    const key = orderKey(), before = orderOf(key);
    putOrder(key, { ids: [], names: {}, at: new Date().toISOString() });
    render();
    undoToast("Back to Focus's order", () => { putOrder(key, { ...before, at: new Date().toISOString() }); render(); });
  };
  list.append(p);
}
function undoToast(text, undo) {
  document.querySelectorAll(".toast").forEach(t => t.remove());
  const t = document.createElement("div"); t.className = "toast undo"; t.setAttribute("role", "status");
  t.innerHTML = `<span>${esc(text)}</span><button type="button">Undo</button>`;
  t.querySelector("button").onclick = () => { t.remove(); undo(); };
  document.body.append(t);
  setTimeout(() => t.remove(), 6000);
}

/** Long-press a task, then drag it where you want it (with a mouse: press and hold, then drag). */
let taskDrag = null, holding = null;
(function dragging() {
  const HOLD = 380, list = $("list");
  let timer = 0, start = null;
  const cancel = () => {
    clearTimeout(timer); start = null;
    const h = holding; holding = null;
    if (h && h.redraw) setTimeout(render, 60); // after the tap, if that's what it was
  };
  function begin(li, x, y) {
    if (view === "done" || taskDrag || !li.isConnected || !$("sheet").classList.contains("hidden")) return;
    const r = li.getBoundingClientRect(), zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-scale")) || 1;
    // With Text size changed, older browsers measure the finger and the page on different scales: find which fits.
    const k = [1, 1 / zoom, zoom].find(f => y * f >= r.top - 2 && y * f <= r.bottom + 2) || 1;
    li.style.transform = "translateY(100px)";
    const px = (li.getBoundingClientRect().top - r.top) / 100 || 1; // what one of our pixels comes to on that scale
    li.style.transform = "";
    taskDrag = { li, k, px, y, grab: y * k - r.top, ul: li.parentElement, from: ids(), home: li.parentElement.dataset.project };
    li.classList.add("dragging"); document.body.classList.add("sorting");
    try { navigator.vibrate && navigator.vibrate(15); } catch { /* not here */ }
    place(y); tick();
  }
  const ids = () => [...list.querySelectorAll("li.task")].map(l => l.dataset.id);
  /** Which lists it may go into: in Projects any project's; elsewhere (days, sections) its own. */
  const lists = () => (view === "byproject" ? [...list.querySelectorAll("ul")] : [taskDrag.ul]);
  function place(y) {
    const g = taskDrag, li = g.li; g.y = y;
    const top = y * g.k - g.grab;
    li.style.transform = "";
    const h = li.getBoundingClientRect().height, mid = top + h / 2;
    let uls = lists(), ul = uls[0];
    for (const u of uls) { const head = u.previousElementSibling; if (mid >= (head || u).getBoundingClientRect().top) ul = u; }
    const others = [...ul.children].filter(x => x !== li);
    const next = others.find(x => { const b = x.getBoundingClientRect(); return mid < b.top + b.height / 2; }) || null;
    if (li.parentElement !== ul || li.nextElementSibling !== next) ul.insertBefore(li, next);
    li.style.transform = `translateY(${(top - li.getBoundingClientRect().top) / g.px}px)`;
  }
  /** Near the top or bottom of the screen, the list scrolls along. */
  function tick() {
    if (!taskDrag) return;
    const y = taskDrag.y, H = window.innerHeight, up = 90 - y, down = y - (H - 130);
    const by = up > 0 ? -Math.min(14, 2 + up / 6) : down > 0 ? Math.min(14, 2 + down / 6) : 0;
    if (by) { const was = window.scrollY; window.scrollBy(0, by); if (window.scrollY !== was) place(y); }
    requestAnimationFrame(tick);
  }
  function drop(keep) {
    const g = taskDrag; if (!g) return;
    taskDrag = null;
    g.li.classList.remove("dragging"); g.li.style.transform = ""; document.body.classList.remove("sorting");
    const now = ids(), to = g.li.parentElement.dataset.project, id = g.li.dataset.id;
    const moved = view === "byproject" && to !== g.home;
    if (!keep || (!moved && now.join() === g.from.join())) { render(); return; }
    const key = orderKey(), before = orderOf(key);
    setOrder(key, now);
    if (!moved) { render(); return; }
    const t = bin.find(t => t.Id === id), was = t && [t.Project || "", t.Section || ""];
    if (!t) { render(); return; }
    const move = (project, section) => change(b => { const x = b.find(x => x.Id === id); if (x) { x.Project = project; x.Section = section; } });
    move(to, "");
    undoToast(to ? `Moved to ${projectById(to).Name}` : "Taken out of its project", () => {
      putOrder(key, { ...(before || { ids: [], names: {} }), at: new Date().toISOString() });
      move(...was);
    });
  }
  let justDropped = 0;
  const wait = (li, x, y) => { cancel(); start = { x, y }; holding = {}; timer = setTimeout(() => { begin(li, x, y); cancel(); }, HOLD); };
  list.addEventListener("touchstart", e => {
    if (taskDrag) { drop(false); return; } // a second finger: never mind
    const li = e.target.closest("li.task");
    if (li && li.dataset.id && e.touches.length === 1) wait(li, e.touches[0].clientX, e.touches[0].clientY); else cancel();
  }, { passive: true });
  list.addEventListener("touchmove", e => {
    const t = e.touches[0];
    if (taskDrag) { if (e.cancelable) e.preventDefault(); e.stopPropagation(); place(t.clientY); }
    else if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 9) cancel(); // you're scrolling
  }, { passive: false });
  const end = keep => e => {
    cancel();
    if (!taskDrag) return;
    if (e.cancelable) e.preventDefault(); // no tap: it would open the task
    justDropped = Date.now(); drop(keep);
  };
  list.addEventListener("touchend", end(true), { passive: false });
  list.addEventListener("touchcancel", end(false));
  // A mouse, on the computer.
  list.addEventListener("mousedown", e => {
    const li = e.target.closest("li.task");
    if (e.button || !li || !li.dataset.id || Date.now() - justDropped < 800) return;
    wait(li, e.clientX, e.clientY);
  });
  document.addEventListener("mousemove", e => {
    if (taskDrag) { e.preventDefault(); place(e.clientY); }
    else if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 9) cancel();
  });
  document.addEventListener("mouseup", () => { cancel(); if (taskDrag) { justDropped = Date.now(); drop(true); } });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && taskDrag) { justDropped = Date.now(); drop(false); } });
  list.addEventListener("click", e => { if (Date.now() - justDropped < 350) { e.preventDefault(); e.stopPropagation(); } }, true);
  list.addEventListener("contextmenu", e => { if (e.target.closest("li.task") && (taskDrag || start)) e.preventDefault(); });
  window.addEventListener("blur", () => { cancel(); drop(false); });
})();

// ---------- Lists ----------

function visible(t) {
  const d = today();
  if (search) {
    const q = search.toLowerCase();
    const hit = (t.Text || "").toLowerCase().includes(q) || (t.Notes || "").toLowerCase().includes(q) ||
      (t.Tags || []).some(x => x.toLowerCase().includes(q.replace(/^#/, ""))) ||
      (t.Subtasks || []).some(s => (s.Text || "").toLowerCase().includes(q));
    if (!hit) return false;
  }
  if (chip === "overdue" && !isOverdue(t, d)) return false;
  if (chip === "high" && t.Priority !== "High") return false;
  if (chip === "age7" && ageDays(t, d) < 7) return false;
  if (chip.startsWith("#") && !(t.Tags || []).some(x => x.toLowerCase() === chip.slice(1).toLowerCase())) return false;
  return true;
}
function projectById(id) { return projects.find(p => p.Id === id); }
function isToday(t) { const d = today(); return isPlannedToday(t, d) || isDueToday(t, d) || isOverdue(t, d); }

function render() {
  if (taskDrag) return; // don't redraw the list under your finger (letting go draws it)
  if (holding) { holding.redraw = true; return; }
  const d = today();
  if (!view.startsWith("project:")) lsSet("focus-last-view-" + mode, view);
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.view === view || (view.startsWith("project:") && b.dataset.view === "byproject"))));
  // Monday on a Friday (work only), like Focus on your computer.
  document.querySelector('#tabs [data-view="tomorrow"]').textContent = nextDayName();
  const openTab = document.querySelector('#tabs [aria-pressed="true"]'), bar = $("tabs");
  if (openTab && (openTab.offsetLeft - bar.offsetLeft < bar.scrollLeft || openTab.offsetLeft - bar.offsetLeft + openTab.offsetWidth > bar.scrollLeft + bar.clientWidth))
    bar.scrollLeft = openTab.offsetLeft - bar.offsetLeft - (bar.clientWidth - openTab.offsetWidth) / 2;
  renderChips();
  const list = $("list"); list.innerHTML = "";

  $("projectBar").classList.toggle("hidden", !view.startsWith("project:"));
  if (view === "done") return renderDone(list);
  const tasks = bin.filter(t => view === "upcoming" || view === "tomorrow" || !isSnoozed(t, d)).filter(visible);
  if (view === "upcoming") return renderUpcoming(list, tasks);
  if (view.startsWith("project:")) return renderProject(list, tasks, view.slice(8));
  if (view === "byproject") return renderByProject(list, tasks);
  const shown = inOrder(inView(view, tasks), view);
  if (!shown.length) {
    list.innerHTML = `<p class="empty">${view === "today"
      ? "Nothing set for today. Add a task below, or open one in All and choose Do it: Today."
      : view === "tomorrow" ? `Nothing set for ${nextDayName() === "Monday" ? "Monday" : "tomorrow"} yet.`
      : view === "undated" ? "Every task has a date. Nice."
      : "No tasks here."}</p>`;
    return;
  }
  const ul = document.createElement("ul"); shown.forEach(t => ul.append(row(t))); list.append(ul);
  orderNote(list);
}
/** One project's tasks on their own, grouped by section (like a Todoist project). */
function renderProject(list, tasks, id) {
  const d = today(), p = projectById(id);
  if (!p) { view = "all"; return render(); }
  $("projectTitle").innerHTML = `<span class="dot" style="background:${esc(p.Color)}"></span>${esc(p.Name)}`;
  const mine = inOrder(tasks.filter(t => t.Project === id), "projects");
  if (!mine.length) { list.innerHTML = `<p class="empty">No tasks in ${esc(p.Name)}. Add one below.</p>`; return; }
  const secs = p.Sections || [];
  const groups = [["", "No section"], ...secs.map(x => [x.Id, x.Name])];
  for (const [sid, name] of groups) {
    const items = mine.filter(t => sid === "" ? !secs.some(x => x.Id === t.Section) : t.Section === sid);
    if (!items.length) continue;
    if (secs.length) { const h = document.createElement("h2"); h.textContent = name; list.append(h); }
    const ul = document.createElement("ul"); items.forEach(t => ul.append(row(t))); list.append(ul);
  }
}
/** Every task, grouped under its project (in your project order), then tasks with no project. */
function renderByProject(list, tasks) {
  const groups = [...projects.map(p => [p, tasks.filter(t => t.Project === p.Id)]),
                  [null, tasks.filter(t => !t.Project || !projectById(t.Project))]].filter(g => g[1].length);
  if (!groups.length) { list.innerHTML = `<p class="empty">No tasks here.</p>`; return; }
  for (const [p, items] of groups) {
    const h = document.createElement("h2");
    if (p) {
      h.innerHTML = `<button type="button" class="projhead"><span class="dot" style="background:${esc(p.Color)}"></span>${esc(p.Name)}<span class="count">${items.length}</span></button>`;
      h.firstElementChild.onclick = () => { view = "project:" + p.Id; render(); window.scrollTo(0, 0); };
    } else h.textContent = "No project";
    list.append(h);
    const ul = document.createElement("ul"); ul.dataset.project = p ? p.Id : "";
    inOrder(items, "projects").forEach(t => ul.append(row(t))); list.append(ul);
  }
  orderNote(list);
}
function openProjects() {
  const counts = id => bin.filter(t => t.Project === id).length;
  const card = $("sheetCard");
  card.innerHTML = `<h3 style="margin:4px 0 10px">Projects</h3>` + (projects.length
    ? `<ul><li class="menurow" data-id="*"><b>All, by project</b><span class="count">${bin.length}</span></li>${projects.map(p => `<li class="menurow" data-id="${esc(p.Id)}"><span class="dot" style="background:${esc(p.Color)}"></span>${esc(p.Name)}<span class="count">${counts(p.Id)}</span></li>`).join("")}</ul>`
    : `<p class="empty">No projects yet. Type #Name when adding a task to create one.</p>`) +
    `<div class="sheetbar"><span></span><button type="button" id="pClose">Close</button></div>`;
  card.querySelectorAll(".menurow").forEach(li => li.onclick = () => { view = li.dataset.id === "*" ? "byproject" : "project:" + li.dataset.id; chip = "all"; closeSheet(); render(); });
  $("pClose").onclick = closeSheet;
  openSheet();
}
function renderChips() {
  const d = today(), chips = [["all", "All"], ["overdue", `Overdue (${bin.filter(t => isOverdue(t, d)).length})`],
    ["high", "High priority"], ["age7", "+ one week old"]];
  const tags = [...new Set(bin.flatMap(t => t.Tags || []).map(x => x.toLowerCase()))].sort();
  tags.forEach(x => chips.push(["#" + x, "#" + esc(x)]));
  if (!chips.some(c => c[0] === chip)) chip = "all";
  $("chips").classList.toggle("hidden", view === "done");
  document.body.classList.toggle("filters-open", filtersOpen);
  $("chips").innerHTML = chips.map(([k, l]) => `<button data-chip="${esc(k)}" aria-pressed="${k === chip}">${l}</button>`).join("");
  $("chips").querySelectorAll("button").forEach(b => b.onclick = () => { chip = b.dataset.chip; render(); });
}
function row(t) {
  const d = today(), li = document.createElement("li"); li.className = "task"; li.dataset.id = t.Id;
  const check = document.createElement("button");
  check.className = "check" + (t.Priority === "High" ? " high" : t.Priority === "Low" ? " low" : "");
  check.textContent = "✓"; check.setAttribute("aria-label", "Finish");
  check.onclick = () => { check.classList.add("done"); finish(t.Id); };
  const body = document.createElement("div"); body.className = "body";
  const det = details(t, d, projects);
  body.innerHTML = `<div class="title">${esc(t.Text)}</div>` + (det ? `<div class="details${isOverdue(t, d) ? " overdue" : ""}">${esc(det)}</div>` : "");
  body.onclick = () => openEditor(t.Id);
  li.append(check, body); return li;
}
function renderUpcoming(list, tasks) {
  const d = today(), groups = new Map();
  const dateOf = t => {
    if (isSnoozed(t, d)) return startOfDay(parseDate(t.SnoozedUntil));
    const p = parseYmd(t.PlannedFor); if (p && p > d) return p;
    return dueOf(t);
  };
  const add = (h, t) => { if (!groups.has(h)) groups.set(h, []); groups.get(h).push(t); };
  sortTasks(tasks, d).map(t => [t, dateOf(t)]).filter(x => x[1]).sort((a, b) => a[1] - b[1]).forEach(([t, when]) => {
    if (when < d) add("Overdue", t);
    else if (when < addDays(d, 14)) add(sameDay(when, d) ? "Today" : sameDay(when, addDays(d, 1)) ? "Tomorrow"
      : when.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" }), t);
    else add("Later", t);
  });
  if (!groups.size) { list.innerHTML = `<p class="empty">Nothing scheduled. Give tasks a due date or snooze them to see them here.</p>`; return; }
  const order = ["Overdue", ...[...groups.keys()].filter(k => k !== "Overdue" && k !== "Later"), "Later"];
  for (const k of order) if (groups.has(k)) {
    const h = document.createElement("h2"); h.textContent = k; list.append(h);
    const ul = document.createElement("ul"); inOrder(groups.get(k), "upcoming", true).forEach(t => ul.append(row(t))); list.append(ul);
  }
  orderNote(list);
}
function renderDone(list) {
  const d = today(), groups = new Map();
  resolved.filter(r => !search || (r.Text || "").toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (parseDate(b.ResolvedAt) || 0) - (parseDate(a.ResolvedAt) || 0)).slice(0, 300).forEach(r => {
      const day = startOfDay(parseDate(r.ResolvedAt) || 0);
      const h = sameDay(day, d) ? "Today" : sameDay(day, addDays(d, -1)) ? "Yesterday"
        : day.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
      if (!groups.has(h)) groups.set(h, []); groups.get(h).push(r);
    });
  if (!groups.size) { list.innerHTML = `<p class="empty">Nothing finished yet.</p>`; return; }
  for (const [h, items] of groups) {
    const head = document.createElement("h2"); head.textContent = h; list.append(head);
    const ul = document.createElement("ul");
    items.forEach(r => {
      const li = document.createElement("li"); li.className = "task";
      li.innerHTML = `<span class="check done">✓</span><div class="body"><div class="title" style="text-decoration:line-through;color:var(--muted)">${esc(r.Text)}</div></div>`;
      const back = document.createElement("button"); back.className = "link"; back.textContent = "Reopen";
      back.onclick = () => reopen(r.Id); li.append(back); ul.append(li);
    });
    list.append(ul);
  }
}

// ---------- Actions ----------

function add(input) {
  const d = today();
  const { task, created, notice } = applyInput({
    Id: newId(), Text: "", From: "Added on phone, " + d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
    Priority: "Normal", Tags: [], Subtasks: [], Notes: "", Repeat: "", Status: "", WaitingOn: "", Project: "", PlannedFor: "",
    Estimate: 0, Spent: 0, CreatedAt: iso(new Date())
  }, input, d, projects);
  if (!task.Text) return;
  if (view === "today" && !task.PlannedFor && !task.Due) task.PlannedFor = ymd(d); // added on Today: it's for today
  if (view === "tomorrow" && !task.PlannedFor && !task.Due) task.PlannedFor = ymd(nextDay()); // and on Tomorrow, for that day
  if (view.startsWith("project:") && !task.Project) task.Project = view.slice(8);
  change((b, r, p) => {
    b.push(task);
    if (created && !p.some(q => q.Id === created.Id)) { p.push(created); return { projects: true }; }
    return {};
  }, notice || (created ? `Added, in a new project: ${created.Name}` : task.RemindAt ? `Added for ${sayTime(parseDate(task.RemindAt))}` : "Added"));
}
/** "today 7:00 PM", "Tue 7:00 PM", "Jan 14, 7:00 PM" */
function sayTime(at) {
  const d = today(), time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay(at, d) ? "today " + time : at > d && at < addDays(d, 7) ? at.toLocaleDateString([], { weekday: "short" }) + " " + time
    : at.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + time;
}
function finish(id) {
  change((b, r) => {
    const i = b.findIndex(x => x.Id === id); if (i < 0) return {};
    const [t] = b.splice(i, 1);
    r.push({ Id: newId(), Text: t.Text, From: t.From || "", ResolvedAt: iso(new Date()), Spent: t.Spent || 0, Estimate: t.Estimate || 0, Project: t.Project || "" });
    const again = nextRepeat(t, today()); if (again) b.push(again);
    if (again && window.Reminders && Reminders.leadOf(t) !== null) Reminders.setLead(again, Reminders.leadOf(t)); // its own reminder time goes along
    return { resolved: true };
  }, "Done ✓");
}
function reopen(id) {
  change((b, r) => {
    const i = r.findIndex(x => x.Id === id); if (i < 0) return {};
    const [t] = r.splice(i, 1);
    b.push({ Id: newId(), Text: t.Text, From: "Reopened on phone", Priority: "Normal", Tags: [], Subtasks: [], Project: t.Project || "", CreatedAt: iso(new Date()) });
    return { resolved: true };
  }, "Back in your list");
}

// ---------- Editing a task ----------

/** A task's own early reminder, or the one set on each device. */
function leadOptions(t) {
  if (!window.Reminders) return '<option value="">Usual</option>';
  const own = Reminders.leadOf(t), usual = Reminders.has ? ` (${Reminders.settings().lead > 0 ? Reminders.leadName(Reminders.settings().lead) + " before" : "none"})` : "";
  const list = own !== null && !Reminders.CHOICES.some(c => c[0] === own) ? [...Reminders.CHOICES, [own, Reminders.leadName(own)]] : Reminders.CHOICES;
  return `<option value="">Usual${usual}</option>` + list.map(([m, n]) => `<option value="${m}" ${m === own ? "selected" : ""}>${m > 0 ? n + " before" : n}</option>`).join("");
}
function openEditor(id) {
  const t = bin.find(x => x.Id === id); if (!t) return;
  const d = today(), due = dueOf(t), remind = parseDate(t.RemindAt), snooze = parseDate(t.SnoozedUntil);
  const planned = t.PlannedFor || "", tdy = ymd(d), tmr = ymd(addDays(d, 1));
  const seg = (name, options, value) => `<div class="seg" data-seg="${name}">` +
    options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(value)}">${l}</button>`).join("") + "</div>";
  const steps = JSON.parse(JSON.stringify(t.Subtasks || []));
  const planChoice = planned === "" ? "" : planned === tdy || planned === tmr ? planned : "other";
  const card = $("sheetCard");
  card.innerHTML = `
    <label>Task</label><textarea id="eText" rows="2">${esc(t.Text)}</textarea>
    <label>Do it</label>${seg("plan", [["", "Any time"], [tdy, "Today"], [tmr, "Tomorrow"], ["other", "Pick a day"]], planChoice)}
    <input id="ePlanDay" type="date" class="${planChoice === "other" ? "" : "hidden"}" value="${esc(planChoice === "other" ? planned : "")}" style="margin-top:6px">
    <label>Priority</label>${seg("prio", [["High", "High"], ["Normal", "Normal"], ["Low", "Low"]], t.Priority || "Normal")}
      <label>Due date</label><input id="eDue" type="date" value="${due ? ymd(due) : ""}">
      <label>Time (notifies you)</label><input id="eRemind" type="datetime-local" value="${remind ? iso(remind).slice(0, 16) : ""}">
    <div id="eLeadBox" class="${remind ? "" : "hidden"}"><label>Early reminder</label><select id="eLead">${leadOptions(t)}</select></div>
    <label>Repeats</label><input id="eRepeat" value="${esc(t.Repeat || "")}" placeholder="every friday, weekdays, every month on the 15th">
    <div class="hint" id="eRepeatHint"></div>
    <label>Project</label><select id="eProject"><option value="">None</option>${projects.map(p =>
      `<option value="${esc(p.Id)}" ${p.Id === t.Project ? "selected" : ""}>${esc(p.Name)}</option>`).join("")}<option value="__new">+ New project...</option></select>
    <label>Section</label><select id="eSection"></select>
    <label>Tags</label><input id="eTags" value="${esc((t.Tags || []).join(", "))}" placeholder="client, admin">
    <label>Steps</label><ul class="steps" id="eSteps"></ul>
    <input id="eStepNew" placeholder="Add a step and press Enter" enterkeyhint="done">
    <label>Notes</label><textarea id="eNotes">${esc(t.Notes || "")}</textarea>
    <label>Estimate (focus sessions)</label>${seg("est", [[0, "Not sure"], [0.34, "Quick"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], t.Estimate || 0)}
    <label>Status</label>${seg("status", [["", "To do"], ["doing", "Doing"], ["waiting", "Waiting"]], t.Status || "")}
    <input id="eWaiting" class="${t.Status === "waiting" ? "" : "hidden"}" value="${esc(t.WaitingOn || "")}" placeholder="Waiting on whom?" style="margin-top:6px">
    <label>Snooze until (hidden from lists until then)</label><input id="eSnooze" type="date" value="${snooze && snooze > d ? ymd(snooze) : ""}">
    <div class="sheetbar">
      <button type="button" id="eDelete">Delete</button>
      <span><button type="button" id="eCancel">Cancel</button> <button type="button" class="primary" id="eSave">Save</button></span>
    </div>`;
  openSheet();

  card.querySelectorAll(".seg").forEach(s => s.querySelectorAll("button").forEach(b => b.onclick = () => {
    s.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", "false"));
    b.setAttribute("aria-pressed", "true");
    if (s.dataset.seg === "plan") $("ePlanDay").classList.toggle("hidden", b.dataset.v !== "other");
    if (s.dataset.seg === "status") $("eWaiting").classList.toggle("hidden", b.dataset.v !== "waiting");
  }));
  $("eRemind").oninput = () => $("eLeadBox").classList.toggle("hidden", !$("eRemind").value);
  // Moving the due date moves its time along, if they were on the same day.
  let dueWas = $("eDue").value;
  $("eDue").onchange = () => {
    const r = $("eRemind").value, to = $("eDue").value;
    if (to && dueWas && r.slice(0, 10) === dueWas) $("eRemind").value = to + r.slice(10);
    if (to) dueWas = to;
  };
  const segValue = name => { const b = card.querySelector(`[data-seg="${name}"] [aria-pressed="true"]`); return b ? b.dataset.v : ""; };
  const repeatHint = () => {
    const txt = $("eRepeat").value.trim(), rule = parseRepeat(txt, $("eDue").value ? parseYmd($("eDue").value) : d);
    $("eRepeatHint").textContent = !txt ? "Doesn't repeat" : rule ? describeRepeat(rule) : "Not understood yet";
  };
  $("eRepeat").oninput = repeatHint; repeatHint();
  const drawSteps = () => {
    $("eSteps").innerHTML = "";
    steps.forEach((s, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<input type="checkbox" ${s.Done ? "checked" : ""} style="width:auto"><span>${esc(s.Text)}</span><button type="button" class="icon">✕</button>`;
      li.querySelector("input").onchange = e => { s.Done = e.target.checked; };
      li.querySelector("button").onclick = () => { steps.splice(i, 1); drawSteps(); };
      $("eSteps").append(li);
    });
  };
  drawSteps();
  $("eStepNew").onkeydown = e => {
    if (e.key !== "Enter") return;
    e.preventDefault(); const v = e.target.value.trim();
    if (v) { steps.push({ Text: v, Done: false }); e.target.value = ""; drawSteps(); }
  };
  let newProject = null;
  $("eProject").onchange = e => {
    if (e.target.value !== "__new") return;
    const name = (prompt("New project name") || "").trim();
    if (!name) { e.target.value = t.Project || ""; return; }
    const pal = ["#DC4C3E", "#246FE0", "#058527", "#EB8909", "#884DFF", "#14AAF5", "#B8256F", "#6ACCBC"];
    newProject = { Id: newId(), Name: name, Color: pal[projects.length % pal.length], Aliases: [], Sections: [] };
    const opt = document.createElement("option"); opt.value = newProject.Id; opt.textContent = name;
    e.target.insertBefore(opt, e.target.lastElementChild); e.target.value = newProject.Id;
  };
  const fillSections = () => {
    const id = $("eProject").value;
    const p = projectById(id) || (newProject && newProject.Id === id ? newProject : null);
    const secs = (p && p.Sections) || [];
    $("eSection").innerHTML = `<option value="">None</option>` + secs.map(x => `<option value="${esc(x.Id)}" ${x.Id === t.Section ? "selected" : ""}>${esc(x.Name)}</option>`).join("");
    $("eSection").disabled = !secs.length;
  };
  fillSections();
  $("eProject").addEventListener("change", fillSections);
  const close = closeSheet;
  $("eCancel").onclick = close;
  $("eDelete").onclick = () => {
    if (!confirm("Delete this task?")) return;
    close(); change(b => { const i = b.findIndex(x => x.Id === id); if (i >= 0) b.splice(i, 1); }, "Deleted");
  };
  $("eSave").onclick = () => {
    const text = $("eText").value.trim(); if (!text) { toast("The task needs some text"); return; }
    const repeat = $("eRepeat").value.trim();
    if (repeat && !parseRepeat(repeat, d)) { toast("Couldn't read the repeat"); return; }
    let plan = segValue("plan"); if (plan === "other") plan = $("ePlanDay").value || "";
    const status = segValue("status");
    const edits = {
      Text: text, PlannedFor: plan, Priority: segValue("prio") || "Normal",
      Due: $("eDue").value ? iso(parseYmd($("eDue").value)) : null,
      RemindAt: $("eRemind").value ? $("eRemind").value + ":00" : null,
      Repeat: repeat, Project: $("eProject").value === "__new" ? "" : $("eProject").value,
      Section: $("eSection").disabled ? "" : $("eSection").value,
      Tags: $("eTags").value.split(",").map(x => x.trim().replace(/^#/, "")).filter(Boolean),
      Subtasks: steps, Notes: $("eNotes").value, Estimate: +segValue("est") || 0,
      Status: status, WaitingOn: status === "waiting" ? $("eWaiting").value.trim() : "",
      SnoozedUntil: $("eSnooze").value ? iso(parseYmd($("eSnooze").value)) : null
    };
    if (repeat && !edits.Due) edits.Due = iso(nextDate(parseRepeat(repeat, d), addDays(d, -1)));
    if (status === "waiting" && t.Status !== "waiting") edits.WaitingSince = iso(new Date());
    if (window.Reminders) Reminders.setLead({ ...t, ...edits }, $("eLead").value === "" ? null : +$("eLead").value);
    const projectToAdd = newProject && edits.Project === newProject.Id ? newProject : null;
    close();
    change((b, r, p) => {
      const x = b.find(y => y.Id === id); if (!x) return {};
      Object.assign(x, edits);
      if (projectToAdd && !p.some(q => q.Id === projectToAdd.Id)) { p.push(projectToAdd); return { projects: true }; }
      return {};
    }, "Saved");
  };
}

// ---------- Sheets ----------

function openSheet() { $("sheet").classList.remove("hidden"); }
function closeSheet() { $("sheet").classList.add("hidden"); }

// ---------- Calendar (kept small: tasks stay the main thing) ----------

const calShowPlan = () => localStorage.getItem("focus-cal-plan") !== "off";

/** Meetings (shared by Focus on your computer) and, if you like, that day's plan. */
// ---------- Google Calendar (Personal's calendar), two-way ----------
// Connects straight to Google (no outside code is loaded): you sign in on Google's page, Google sends you back with
// a pass that lasts about an hour, and the app reads and changes your events with it. When it runs out, Connect again.

const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const gClientId = () => (localStorage.getItem("focus-google-client") || (window.FOCUS_CONFIG && window.FOCUS_CONFIG.googleClientId) || "").trim();
const gCalendarId = () => (localStorage.getItem("focus-google-calendar") || "primary").trim() || "primary";
function gToken() {
  try { const t = JSON.parse(localStorage.getItem("focus-google-token") || "null"); return t && t.exp > Date.now() + 60000 ? t.token : null; }
  catch { return null; }
}
function gConnect() {
  if (window.NativeAuth) { toast("Google Calendar can't connect inside the app yet. Your work calendar still shows here."); return; }
  const id = gClientId();
  if (!id) { toast("Add your Google client ID first (⋯ menu, Google Calendar)."); return; }
  const back = location.origin + location.pathname;
  location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: id, redirect_uri: back, response_type: "token", scope: GOOGLE_SCOPE, include_granted_scopes: "true", state: "focus-google", prompt: ""
  }).toString().replace("&prompt=", "");
}
function gDisconnect() { localStorage.removeItem("focus-google-token"); toast("Google Calendar disconnected"); }
// Coming back from Google's sign-in page: keep the pass, and tidy the address.
(function readGoogleReturn() {
  if (!location.hash.includes("state=focus-google")) return;
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get("access_token")) localStorage.setItem("focus-google-token", JSON.stringify({ token: q.get("access_token"), exp: Date.now() + (Number(q.get("expires_in")) || 3600) * 1000 }));
  history.replaceState(null, "", location.pathname + location.search);
  sessionStorage.setItem("focus-open-calendar", "1"); // go straight back to the calendar
})();
async function gFetch(path, opts = {}) {
  const t = gToken();
  if (!t) throw Object.assign(new Error("Connect Google Calendar to see it here."), { needsConnect: true });
  const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(gCalendarId()) + path,
    { ...opts, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (r.status === 401) { localStorage.removeItem("focus-google-token"); throw Object.assign(new Error("Google's sign-in has run out. Connect again."), { needsConnect: true }); }
  if (!r.ok && r.status !== 204) throw new Error("Google Calendar: " + r.status + " " + ((await r.text()).slice(0, 120)));
  return r.status === 204 ? null : r.json();
}
/** Events from your Google calendar between two dates (repeating events come as separate days). */
async function gEvents(from, to) {
  const out = []; let page = "";
  do {
    const j = await gFetch("/events?" + new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250", ...(page ? { pageToken: page } : {}) }));
    for (const e of j.items || []) {
      if (e.status === "cancelled") continue;
      const allDay = !!(e.start && e.start.date);
      out.push({ id: e.id, title: e.summary || "(No title)", allDay, kind: "meeting",
                 start: allDay ? parseYmd(e.start.date) : new Date(e.start.dateTime), end: allDay ? parseYmd(e.end.date) : new Date(e.end.dateTime), raw: e });
    }
    page = j.nextPageToken || "";
  } while (page);
  return out;
}
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
function gBody(f) {
  if (f.allDay) return { summary: f.title, start: { date: f.date }, end: { date: ymd(addDays(parseYmd(f.date), 1)) } };
  return { summary: f.title, start: { dateTime: `${f.date}T${f.from}:00`, timeZone: zone() }, end: { dateTime: `${f.date}T${f.to}:00`, timeZone: zone() } };
}

// ---------- The calendar: Day and Month ----------

let calDay = null, calMonth = null;
/** The Calendar tab shows Work (shared by Focus on your computer) or Personal (Google). Remembered; starts on the side you came from. */
const calSide = () => { const v = lsGet("focus-cal-side", ""); return v === "main" || v === "personal" ? v : mode; };
const calKind = () => localStorage.getItem("focus-cal-kind") === "month" ? "month" : "day";
const timeText = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Your work calendar (shared by Focus on your computer), and optionally your plan, for one day. */
async function workDay(day) {
  const shared = await readFile("calendar-share.json");
  const items = (Array.isArray(shared) ? shared : [])
    .map(e => ({ title: e.Title || "Busy", start: parseDate(e.Start), end: parseDate(e.End), allDay: !!e.AllDay, busy: e.Busy !== false, kind: "meeting" }))
    .filter(e => e.start && e.end && e.start < addDays(day, 1) && e.end > day);
  if (calShowPlan()) {
    const plan = await readFile(`plans/${ymd(day)}.json`);
    if (plan && !Array.isArray(plan) && Array.isArray(plan.Blocks)) {
      const [h, m] = String(plan.DayStart || "06:45").split(":").map(Number);
      let t = new Date(day); t.setHours(h || 0, m || 0, 0, 0);
      for (const b of plan.Blocks) {
        const start = new Date(t), end = new Date(t.getTime() + (b.Minutes || 0) * 60000); t = end;
        if (b.Kind === "Meeting") continue; // meetings come from the calendar itself
        items.push({ title: b.Name || (b.Kind === "Focus" ? "Focus" : "Break"), start, end, kind: b.Kind === "Focus" ? "focus" : "break",
                     tasks: (b.Tasks || []).filter(x => x && x.Text).map(x => x.Text) });
      }
    }
  }
  return { items, note: Array.isArray(shared) && shared.length ? "Meetings come from Focus on your computer (updated every 15 minutes while it's on)."
                                                                : "No meetings shared yet. Focus on your computer shares your calendar once it's connected." };
}

function dayHtml(items, day, editable) {
  items.sort((a, b) => (a.allDay ? -1 : 0) - (b.allDay ? -1 : 0) || a.start - b.start || (a.kind === "meeting" ? -1 : 1));
  const now = new Date();
  let html = "", nowShown = !sameDay(day, now);
  items.forEach((it, i) => {
    if (!nowShown && !it.allDay && it.start > now) { html += `<div class="nowline"><span>Now ${timeText(now)}</span></div>`; nowShown = true; }
    html += `<div class="cal ${it.kind}${it.busy === false ? " free" : ""}${editable ? " evrow" : ""}" data-i="${i}"><div class="when">${it.allDay ? "All day" : `${timeText(it.start)}<br><small>${timeText(it.end)}</small>`}</div>` +
      `<div class="what">${esc(it.title)}${it.tasks && it.tasks.length ? `<small>${it.tasks.map((x, n) => `${n + 1}. ${esc(x)}`).join("<br>")}</small>` : ""}</div></div>`;
  });
  if (!nowShown) html += `<div class="nowline"><span>Now ${timeText(now)}</span></div>`;
  return html;
}

/** Opens the calendar: Day or Month (your choice is remembered). Personal shows your Google calendar; Tasks your work one. */
async function openCalendar(day, kind) {
  if (kind) localStorage.setItem("focus-cal-kind", kind);
  calDay = startOfDay(day || calDay || new Date());
  const personal = calSide() === "personal", month = calKind() === "month";
  if (month) calMonth = new Date(calDay.getFullYear(), calDay.getMonth(), 1);
  const card = $("calPage");
  const title = month ? calMonth.toLocaleDateString([], { month: "long", year: "numeric" })
                      : sameDay(calDay, today()) ? "Today" : calDay.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  card.innerHTML = `<div class="tabs"><button type="button" id="cWork" aria-pressed="${!personal}">Work</button><button type="button" id="cPers" aria-pressed="${personal}">Personal</button></div>
    <div class="seg" style="margin:8px 0 10px"><button type="button" id="cDay" aria-pressed="${!month}">Day</button><button type="button" id="cMonth" aria-pressed="${month}">Month</button></div>
    <div class="calhead"><button type="button" class="icon" id="cPrev" aria-label="Previous">‹</button><b>${esc(title)}</b><button type="button" class="icon" id="cNext" aria-label="Next">›</button></div>
    <div class="calbar"><button type="button" id="cToday">Today</button>
      ${personal ? (month ? "" : `<button type="button" id="cAdd">+ Event</button>`) : (month ? "" : `<label class="switch"><input type="checkbox" id="cPlan" ${calShowPlan() ? "checked" : ""}> Show my plan</label>`)}</div>
    <div id="cList" class="callist"><p class="empty">Loading...</p></div>
    <div class="hint" id="cNote"></div>`;
  $("cWork").onclick = () => { lsSet("focus-cal-side", "main"); openCalendar(calDay); };
  $("cPers").onclick = () => { lsSet("focus-cal-side", "personal"); openCalendar(calDay); };
  $("cDay").onclick = () => openCalendar(calDay, "day");
  $("cMonth").onclick = () => openCalendar(calDay, "month");
  $("cPrev").onclick = () => openCalendar(month ? new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1) : addDays(calDay, -1));
  $("cNext").onclick = () => openCalendar(month ? new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1) : addDays(calDay, 1));
  $("cToday").onclick = () => openCalendar(new Date());
  if ($("cPlan")) $("cPlan").onchange = e => { localStorage.setItem("focus-cal-plan", e.target.checked ? "on" : "off"); openCalendar(calDay); };
  if ($("cAdd")) $("cAdd").onclick = () => editEvent(null, calDay);
  const shown = calDay, shownKind = calKind(), shownSide = calSide();
  const still = () => shown === calDay && shownKind === calKind() && shownSide === calSide() && tab === "calendar";
  try {
    if (month) {
      // Six weeks from the Monday before the 1st, each day marked with dots for its events.
      const first = startOfWeek(calMonth), last = addDays(first, 42);
      let events = [];
      if (personal) events = await gEvents(first, last);
      else { const shared = await readFile("calendar-share.json"); events = (Array.isArray(shared) ? shared : []).map(e => ({ start: parseDate(e.Start), end: parseDate(e.End) })).filter(e => e.start); }
      if (!still()) return;
      let html = `<div class="month">${["M", "T", "W", "T", "F", "S", "S"].map(d => `<div class="dow">${d}</div>`).join("")}`;
      for (let n = 0; n < 42; n++) {
        const d = addDays(first, n);
        const count = events.filter(e => e.start < addDays(d, 1) && (e.end || e.start) > d).length;
        html += `<button type="button" data-day="${ymd(d)}" class="${d.getMonth() !== calMonth.getMonth() ? "other" : ""}${sameDay(d, today()) ? " today" : ""}">${d.getDate()}<span class="marks">${"•".repeat(Math.min(count, 3))}</span></button>`;
      }
      $("cList").innerHTML = html + "</div>";
      $("cList").querySelectorAll("[data-day]").forEach(b => b.onclick = () => openCalendar(parseYmd(b.dataset.day), "day"));
      $("cNote").textContent = personal ? "Your Google calendar. Tap a day to see it." : "Your work calendar from Focus. Tap a day to see it.";
      return;
    }
    if (personal) {
      const items = await gEvents(shown, addDays(shown, 1));
      if (!still()) return;
      $("cList").innerHTML = items.length ? dayHtml(items, shown, true) : `<p class="empty">Nothing on your Google calendar.</p>`;
      $("cList").querySelectorAll(".evrow").forEach(row => row.onclick = () => editEvent(items[+row.dataset.i], shown));
      $("cNote").textContent = "Your Google calendar: tap an event to change it. Changes show in Google too.";
    } else {
      const { items, note } = await workDay(shown);
      if (!still()) return;
      $("cList").innerHTML = items.length ? dayHtml(items, shown, false) : `<p class="empty">Nothing on the calendar${calShowPlan() ? " or planned" : ""}.</p>`;
      $("cNote").textContent = note;
    }
  } catch (e) {
    if (!still()) return;
    $("cList").innerHTML = e.needsConnect
      ? `<p class="empty">${esc(e.message)}</p><button type="button" class="primary" id="cConnect" style="width:100%">${gClientId() ? "Connect Google Calendar" : "Set up Google Calendar"}</button>`
      : `<p class="empty">${esc(e.message)}</p>`;
    if ($("cConnect")) $("cConnect").onclick = () => gClientId() ? gConnect() : openMenu();
  }
}

/** Adding or changing an event on your Google calendar (it changes in Google too). */
function editEvent(ev, day) {
  const d = ev ? ev.start : day;
  const pad = n => String(n).padStart(2, "0");
  const hm = x => `${pad(x.getHours())}:${pad(x.getMinutes())}`;
  const from = ev && !ev.allDay ? hm(ev.start) : "09:00", to = ev && !ev.allDay ? hm(ev.end) : "10:00";
  const card = $("sheetCard");
  card.innerHTML = `<div class="evform"><label>${ev ? "Event" : "New event"}</label>
    <input id="eTitle" value="${esc(ev ? ev.title : "")}" placeholder="What" autocomplete="off">
    <label>Day</label><input id="eDate" type="date" value="${ymd(d)}">
    <label class="switch" style="margin-top:12px"><input type="checkbox" id="eAll" ${ev && ev.allDay ? "checked" : ""}> All day</label>
    <div class="two" id="eTimes"><div><label>From</label><input id="eFrom" type="time" value="${from}"></div><div><label>To</label><input id="eTo" type="time" value="${to}"></div></div></div>
    <div class="sheetbar">${ev ? `<button type="button" id="eDelete">Delete</button>` : "<span></span>"}<span><button type="button" id="eCancel">Cancel</button> <button type="button" class="primary" id="eSave">Save</button></span></div>`;
  const times = () => $("eTimes").classList.toggle("hidden", $("eAll").checked);
  times(); $("eAll").onchange = times;
  $("eCancel").onclick = closeSheet;
  $("eSave").onclick = async () => {
    const f = { title: $("eTitle").value.trim() || "(No title)", date: $("eDate").value, allDay: $("eAll").checked, from: $("eFrom").value, to: $("eTo").value };
    if (!f.date || (!f.allDay && f.to <= f.from)) { toast("Check the day and times."); return; }
    try {
      if (ev) await gFetch("/events/" + encodeURIComponent(ev.id), { method: "PATCH", body: JSON.stringify(gBody(f)) });
      else await gFetch("/events", { method: "POST", body: JSON.stringify(gBody(f)) });
      toast(ev ? "Event changed" : "Event added");
      closeSheet(); openCalendar(parseYmd(f.date), "day");
    } catch (e) { toast(e.message); }
  };
  if ($("eDelete")) $("eDelete").onclick = async () => {
    if (!confirm("Delete this event from your Google calendar?")) return;
    try { await gFetch("/events/" + encodeURIComponent(ev.id), { method: "DELETE" }); toast("Event deleted"); closeSheet(); openCalendar(day, "day"); }
    catch (e) { toast(e.message); }
  };
  openSheet();
  $("eTitle").focus();
}

// ---------- Menu and themes ----------

const THEMES = [["classic", "Classic"], ["mono", "Monochrome"], ["calm", "Calm"]];
/** Personal's accent colors: [name, light mode, dark mode]. */
const ACCENTS = [["green", "Green", "#2F9E5E", "#5CC88A"], ["teal", "Teal", "#13897C", "#4CC3B5"], ["blue", "Blue", "#246FE0", "#6FA3F0"],
                 ["violet", "Violet", "#7C5CD6", "#A88BF5"], ["amber", "Amber", "#C77D12", "#E8A84A"], ["red", "Red", "#DC4C3E", "#F07A6E"]];
const darkMode = window.matchMedia("(prefers-color-scheme: dark)");
const valid = (k, list) => list.some(t => t[0] === k);

/** Your theme on the Tasks page; Personal's own theme and accent on the Personal page. The phone's bars follow. */
function applyTheme() {
  const root = document.documentElement;
  if (mode === "personal") {
    const k = localStorage.getItem("focus-ptheme") || "calm";
    root.dataset.theme = valid(k, THEMES) ? k : "calm";
    const a = ACCENTS.find(x => x[0] === (localStorage.getItem("focus-paccent") || "green")) || ACCENTS[0];
    const hex = darkMode.matches ? a[3] : a[2];
    root.style.setProperty("--accent", hex);
    root.style.setProperty("--tint", hex + (darkMode.matches ? "33" : "22"));
  } else {
    const k = localStorage.getItem("focus-theme") || "classic";
    root.dataset.theme = valid(k, THEMES) ? k : "classic";
    root.style.removeProperty("--accent");
    root.style.removeProperty("--tint");
  }
  // The phone's own top and bottom bars take the page's background color (they used to stay red).
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim() || "#FAF9F7";
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute("content", bg));
}
darkMode.addEventListener("change", applyTheme);
/** Size: scales the whole app (text, buttons, spacing), like an app's display size setting. */
/** Text size: a slider from 80% to 160% in 2% steps (older Small/Large choices carry over). */
const SCALE_MIN = 0.8, SCALE_MAX = 1.6;
function currentScale() {
  const v = parseFloat(lsGet("focus-scale", "1"));
  return isFinite(v) ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(v * 50) / 50)) : 1;
}
function applyScale() {
  const v = currentScale();
  document.documentElement.style.zoom = v === 1 ? "" : String(v);
  document.documentElement.style.setProperty("--app-scale", String(v));
  window.dispatchEvent(new Event("resize"));
}
applyScale();

function openMenu() {
  const mainTheme = localStorage.getItem("focus-theme") || "classic";
  const pTheme = localStorage.getItem("focus-ptheme") || "calm";
  const pAccent = localStorage.getItem("focus-paccent") || "green";
  const seg = (items, current, kind) => `<div class="seg">${items.map(([k, n]) => `<button type="button" data-kind="${kind}" data-k="${k}" aria-pressed="${k === current}">${n}</button>`).join("")}</div>`;
  const card = $("sheetCard");
  const pct = Math.round(currentScale() * 100);
  const chipsRow = (items, current, kind) => `<div class="chips" style="flex-wrap:wrap">${items.map(([k, n]) => `<button type="button" data-kind="${kind}" data-k="${k}" aria-pressed="${k === current}">${n}</button>`).join("")}</div>`;
  const openTab = lsGet("focus-open-tab", "personal");
  const openSide = openTab === "main" || openTab === "personal" ? openTab : null;
  card.innerHTML = `<label>Text size</label>
    <div class="scaleRow"><span style="font-size:12px">A</span><input type="range" id="mScale" min="${SCALE_MIN * 100}" max="${SCALE_MAX * 100}" step="2" value="${pct}" aria-label="Text size"><span style="font-size:20px">A</span><b id="mScaleVal">${pct}%</b></div>
    <div class="scalePrev">Update ACH form for website</div>
    <div class="hint">Makes text, buttons and spacing bigger or smaller everywhere, Training included.</div>
    ${window.Reminders && Reminders.native ? `<label style="margin-top:14px">Notifications</label><button type="button" id="mNotify" style="width:100%">${esc(Reminders.label())}</button>` : ""}
    <label style="margin-top:14px">Opens to</label>${chipsRow(OPEN_TABS, openTab, "opentab")}
    ${openSide ? chipsRow(OPEN_VIEWS, lsGet("focus-open-" + openSide, "all"), "openview") : ""}
    <div class="hint">${openTab === "last" ? "Focus opens where you left off." : `Focus opens on <b>${esc(OPEN_TABS.find(x => x[0] === openTab)[1])}${openSide ? " · " + esc((OPEN_VIEWS.find(x => x[0] === lsGet("focus-open-" + openSide, "all")) || OPEN_VIEWS[0])[1]) : ""}</b>.`}</div>
    <label style="margin-top:14px">Filters</label>
    <button type="button" id="mFilters" style="width:100%">${filtersOpen ? "Hide filter chips" : "Show filter chips"}${chip !== "all" ? " (one is on)" : ""}</button>
    <label style="margin-top:14px">Theme</label>${seg(THEMES, mainTheme, "theme")}
    <label style="margin-top:14px">Personal page</label>${seg(THEMES, pTheme, "ptheme")}
    <div class="seg" style="margin-top:6px">${ACCENTS.map(([k, n, light]) => `<button type="button" data-kind="paccent" data-k="${k}" aria-pressed="${k === pAccent}"><span style="display:inline-block;width:10px;height:10px;border-radius:5px;background:${light};margin-right:5px"></span>${n}</button>`).join("")}</div>
    <div class="hint">Light or dark follows your phone.</div>
    <label style="margin-top:14px">Google Calendar (Personal's calendar)</label>
    <input id="mGClient" placeholder="Google client ID (see SETUP.md)" value="${esc(gClientId())}" autocomplete="off">
    <input id="mGCal" placeholder="Calendar ID (leave as primary for your main calendar)" value="${esc(gCalendarId())}" autocomplete="off" style="margin-top:6px">
    <div class="hint">${gToken() ? "Connected." : "Not connected."} Events you add, change or delete in Personal's calendar change in Google too.</div>
    <div style="display:flex;gap:8px;margin-top:6px"><button type="button" id="mGConnect" style="flex:1">${gToken() ? "Reconnect" : "Connect"}</button>${gToken() ? `<button type="button" id="mGOff" style="flex:1">Disconnect</button>` : ""}</div>
    <button type="button" id="mRefresh" style="width:100%;margin-top:12px">Refresh now</button>
    <button type="button" id="mExport" style="width:100%;margin-top:12px">Export or print a list</button>
    <div class="sheetbar"><button type="button" id="mSignout">Sign out</button><button type="button" id="mClose">Close</button></div>`;
  const keys = { theme: "focus-theme", ptheme: "focus-ptheme", paccent: "focus-paccent", opentab: "focus-open-tab" };
  $("mScale").oninput = e => { lsSet("focus-scale", String(e.target.value / 100)); $("mScaleVal").textContent = e.target.value + "%"; applyScale(); };
  if ($("mNotify")) $("mNotify").onclick = () => Reminders.openSettings();
  $("mFilters").onclick = () => { filtersOpen = !filtersOpen; if (!filtersOpen) chip = "all"; closeSheet(); render(); };
  card.querySelectorAll(".chips button").forEach(b => b.onclick = () => {
    if (b.dataset.kind === "openview") lsSet("focus-open-" + openSide, b.dataset.k); else lsSet(keys[b.dataset.kind], b.dataset.k);
    openMenu();
  });
  const saveGoogle = () => { localStorage.setItem("focus-google-client", $("mGClient").value.trim()); localStorage.setItem("focus-google-calendar", $("mGCal").value.trim() || "primary"); };
  $("mGClient").onchange = saveGoogle; $("mGCal").onchange = saveGoogle;
  $("mGConnect").onclick = () => { saveGoogle(); gConnect(); };
  if ($("mGOff")) $("mGOff").onclick = () => { gDisconnect(); openMenu(); };
  $("mRefresh").onclick = () => { closeSheet(); reload(); };
  card.querySelectorAll(".seg button").forEach(b => b.onclick = () => { localStorage.setItem(keys[b.dataset.kind], b.dataset.k); applyTheme(); openMenu(); });
  $("mSignout").onclick = () => {
    closeSheet();
    if (window.NativeAuth) { if (window.Reminders) Reminders.signedOut(); NativeAuth.signOut(); account = null; try { localStorage.removeItem("focus-known"); } catch { /* */ } showSignedIn(false); return; }
    client.logoutRedirect({ account });
  };
  $("mExport").onclick = openExport;
  $("mClose").onclick = closeSheet;
  openSheet();
}
applyTheme();

// ---------- Adding a task: the + button ----------

function openAdd() {
  const card = $("sheetCard");
  card.innerHTML = `<form class="addsheet" id="aForm"><label>${mode === "personal" ? "Add a personal task" : "Add a task"}</label>
    <input id="aText" autocomplete="off" enterkeyhint="done" placeholder="Call Sam friday at 3pm #Client @calls !">
    <small>Add as many as you like; each one is saved when you press Enter.</small>
    <div class="sheetbar"><span></span><span><button type="button" id="aClose">Done</button> <button type="submit" class="primary">Add</button></span></div></form>`;
  $("aForm").onsubmit = e => { e.preventDefault(); const v = $("aText").value.trim(); if (!v) return; $("aText").value = ""; add(v); $("aText").focus(); };
  $("aClose").onclick = closeSheet;
  openSheet();
  setTimeout(() => $("aText").focus(), 60);
}

// ---------- Pull down to refresh ----------

(function pullToRefresh() {
  let y0 = null, x0 = 0, pulled = false;
  document.addEventListener("touchstart", e => {
    y0 = window.scrollY <= 0 && $("sheet").classList.contains("hidden") && e.touches.length === 1 ? e.touches[0].clientY : null;
    x0 = e.touches[0].clientX; pulled = false;
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (y0 === null) return;
    const dy = e.touches[0].clientY - y0, dx = Math.abs(e.touches[0].clientX - x0);
    pulled = dy > 90 && dx < 50;
    $("ptr").classList.toggle("hidden", !pulled);
  }, { passive: true });
  document.addEventListener("touchend", e => {
    $("ptr").classList.add("hidden");
    if (pulled && account && !e.defaultPrevented) reload(); // (not after dragging a task)
    y0 = null; pulled = false;
  }, { passive: true });
})();

// ---------- Tasks and Personal: swipe sideways (or tap the dots) ----------

const pages = { main: { bin: [], resolved: [], projects: [], view: openingView("main") }, personal: { bin: [], resolved: [], projects: [], view: openingView("personal") } };
function switchPage(to) {
  if (to === mode) return;
  pages[mode] = { bin, resolved, projects, view: view.startsWith("project:") ? "all" : view };
  mode = to;
  ({ bin, resolved, projects, view } = pages[mode]);
  chip = "all"; search = "";
  if ($("search")) { $("search").value = ""; $("search").classList.add("hidden"); }
  document.querySelector("header h1").textContent = mode === "personal" ? "Personal" : "Tasks";
  applyTheme();
  if (!showState()) render();
  reload();
}
/** The bottom bar: Tasks, Personal, Training, Calendar. */
function setTab(to, first) {
  if (to === "training" && !(window.T && T.showTrainingTab)) {
    // Training's scripts load just after this one: open it as soon as they're in.
    if (document.readyState !== "complete") { tab = "training"; window.addEventListener("load", () => setTab("training", true), { once: true }); return; }
    to = mode;
  }
  const was = tab; tab = to;
  if (!first) lsSet("focus-last-tab", to);
  if (!first && (to === "main" || to === "personal")) lsSet("focus-last-side", to);
  document.querySelectorAll("#bnav button").forEach(b => b.dataset.tab === to ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  document.body.classList.toggle("tab-calendar", to === "calendar");
  $("calPage").classList.toggle("hidden", to !== "calendar");
  if (to !== "training" && window.T && T.hideTrainingTab) T.hideTrainingTab();
  const h1 = document.querySelector("header h1");
  if (to === "main" || to === "personal") { h1.textContent = to === "personal" ? "Personal" : "Tasks"; if (to !== mode) switchPage(to); else if (!first && was === to) { view = "all"; render(); } }
  else if (to === "calendar") { h1.textContent = "Calendar"; openCalendar(first ? new Date() : calDay || new Date()); }
  else T.showTrainingTab();
  if (!first) window.scrollTo(0, 0);
}
document.querySelectorAll("#bnav button").forEach(b => b.onclick = () => setTab(b.dataset.tab));
/** Swipe sideways to move between the tabs, in the bar's order (Calendar, Tasks, Personal, Training). */
(function swipes() {
  let x0 = null, y0 = 0, t0 = 0;
  const overlayOpen = () => !$("sheet").classList.contains("hidden") || [...document.querySelectorAll(".trp, .trr, .trs")].some(e => !e.classList.contains("hidden") && e.getClientRects().length > 0);
  const scrollsSideways = el => { for (; el && el !== document.body; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true; return false; };
  document.addEventListener("touchstart", e => {
    x0 = null;
    if (e.touches.length !== 1 || overlayOpen() || $("bnav").classList.contains("hidden")) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || scrollsSideways(e.target)) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
  }, { passive: true });
  document.addEventListener("touchend", e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (e.defaultPrevented || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - t0 > 700) return;
    const order = [...document.querySelectorAll("#bnav button")].map(b => b.dataset.tab);
    const next = order[order.indexOf(tab) + (dx < 0 ? 1 : -1)];
    if (next) setTab(next);
  }, { passive: true });
})();
// Opening: the right title and look from the start.
document.querySelector("header h1").textContent = tab === "calendar" ? "Calendar" : mode === "personal" ? "Personal" : "Tasks";
applyTheme();

// ---------- Export and print (the same lists as on the computer) ----------

/** The lists you can print, like the computer's Export menu. */
function exportChoices() {
  const d = startOfDay(new Date()), tomorrow = addDays(d, 1), weekEnd = addDays(d, (7 - d.getDay()) % 7 || 7);
  const open = bin.filter(t => !isSnoozed(t, d));
  const isToday = t => isDueToday(t, d) || isOverdue(t, d) || isPlannedToday(t, d);
  const one = (header, items) => [{ header, items: sortTasks(items, d) }];
  const viewNames = { today: "Today", all: "All tasks", upcoming: "Upcoming", undated: "Undated", tomorrow: "Tomorrow", byproject: "All tasks", done: "Done" };
  const list = [
    ["Today", () => [
      { header: "Overdue", items: sortTasks(open.filter(t => isOverdue(t, d)), d) },
      { header: "Due today", items: sortTasks(open.filter(t => isDueToday(t, d)), d) },
      { header: "Picked for today", items: sortTasks(open.filter(t => isPlannedToday(t, d) && !isDueToday(t, d) && !isOverdue(t, d)), d) }]],
    ["Tomorrow", () => one("Tomorrow", bin.filter(t => sameDay(dueOf(t), tomorrow) || t.PlannedFor === ymd(tomorrow)))],
    ["This week", () => one("Due by " + weekEnd.toLocaleDateString(undefined, { weekday: "long" }), open.filter(t => { const due = dueOf(t); return due && due <= weekEnd; }))],
    ["Upcoming", () => {
      const byDay = {};
      for (const t of bin.filter(t => dueOf(t) && dueOf(t) > d)) (byDay[ymd(dueOf(t))] ??= []).push(t);
      return Object.keys(byDay).sort().map(k => ({ header: parseYmd(k).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }), items: sortTasks(byDay[k], d) }));
    }],
    ["Overdue", () => one("Overdue", open.filter(t => isOverdue(t, d)))],
    ["Undated", () => one("Undated", open.filter(isUndated))],
    ["Waiting on", () => one("Waiting on", open.filter(t => t.Status === "waiting"))],
    ["All tasks", () => {
      const groups = projects.map(p => ({ header: p.Name, items: sortTasks(open.filter(t => t.Project === p.Id), d) }));
      groups.push({ header: "No project", items: sortTasks(open.filter(t => !t.Project || !projects.some(p => p.Id === t.Project)), d) });
      return groups.filter(g => g.items.length);
    }],
    ["Done today", () => [{ header: "Done today", done: true, items: resolved.filter(r => (parseDate(r.ResolvedAt) || 0) >= d) }]],
    ["Done this week", () => { const monday = startOfWeek(d); return [{ header: "Done this week", done: true, items: resolved.filter(r => (parseDate(r.ResolvedAt) || 0) >= monday) }]; }],
  ];
  if (view !== "done" && !view.startsWith("project:")) list.unshift([`This view (${viewNames[view] || "Tasks"})`, () => list.find(x => x[0] === (viewNames[view] === "All tasks" ? "All tasks" : viewNames[view]))?.[1]() || one("Tasks", open)]);
  const projectLists = projects.map(p => [p.Name, () => one(p.Name, open.filter(t => t.Project === p.Id))]);
  const tags = [...new Set(open.flatMap(t => t.Tags || []))].sort();
  const tagLists = tags.map(g => ["@" + g, () => one("@" + g, open.filter(t => (t.Tags || []).includes(g)))]);
  return { list, projectLists, tagLists };
}

function openExport() {
  const { list, projectLists, tagLists } = exportChoices();
  const look = localStorage.getItem("focus-printlook") || "default";
  const seg = `<div class="seg">${[["default", "Default"], ["compact", "Compact"], ["paper", "Paper"]].map(([k, n]) =>
    `<button type="button" data-look="${k}" aria-pressed="${k === look}">${n}</button>`).join("")}</div>`;
  const rows = (items, offset) => items.map(([name], i) => `<button type="button" class="exportRow" data-i="${i + offset}">${esc(name)}</button>`).join("");
  const all = [...list, ...projectLists, ...tagLists];
  const card = $("sheetCard");
  card.innerHTML = `<label>Print or save as a PDF</label>${seg}
    <div class="exportList">${rows(list, 0)}
    ${projectLists.length ? `<label style="margin-top:12px">Projects</label>${rows(projectLists, list.length)}` : ""}
    ${tagLists.length ? `<label style="margin-top:12px">Tags</label>${rows(tagLists, list.length + projectLists.length)}` : ""}</div>
    <div class="sheetbar"><button type="button" id="xClose">Close</button></div>`;
  card.querySelectorAll("[data-look]").forEach(b => b.onclick = () => { localStorage.setItem("focus-printlook", b.dataset.look); openExport(); });
  card.querySelectorAll(".exportRow").forEach(b => b.onclick = () => { const [name, build] = all[+b.dataset.i]; closeSheet(); printGroups(name, build()); });
  $("xClose").onclick = closeSheet;
  openSheet();
}

/** Lays the list out like the computer's printout (logo, title and date, circles to tick, details, due dates), then opens print. */
function printGroups(title, groups) {
  const d = startOfDay(new Date());
  const look = localStorage.getItem("focus-printlook") || "default";
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const date = new Date();
  const fmtDue = due => due.getFullYear() === d.getFullYear() ? due.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : due.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const row = (t, done) => {
    const proj = projects.find(p => p.Id === t.Project);
    const detail = [proj ? proj.Name : "", ...(t.Tags || []).map(g => "@" + g)].filter(Boolean).join("   ");
    const due = !done && dueOf(t);
    const high = !done && t.Priority === "High";
    return `<div class="p-row"><span class="p-circle${done ? " p-done" : ""}">${done ? "✓" : ""}</span>
      <div class="p-text"><div class="${done ? "p-struck" : ""}">${esc(t.Text)}</div>${detail ? `<div class="p-detail">${esc(detail)}</div>` : ""}
      ${(t.Subtasks || []).map(s => `<div class="p-step"><span class="p-circle p-small${s.Done ? " p-done" : ""}">${s.Done ? "✓" : ""}</span>${esc(s.Text)}</div>`).join("")}</div>
      <div class="p-side">${high ? '<span class="p-high">High</span> ' : ""}${due ? `<span class="${due < d ? "p-high" : ""}">${fmtDue(due)}</span>` : ""}</div></div>`;
  };
  const shown = groups.filter(g => g.items.length || groups.length === 1);
  const html = `<div class="p-page p-${look}">
    <div class="p-head"><img src="icon-192.png" alt=""><div class="p-names"><div class="p-brand">FOCUS</div><div class="p-title">${esc(title)}</div></div>
      <div class="p-when"><div>${date.toLocaleDateString(undefined, { weekday: "long" })}</div><b>${date.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</b></div></div>
    <div class="p-rule"></div>
    <div class="p-summary">${total === 0 ? "Nothing here right now." : total === 1 ? "1 task" : total + " tasks"}</div>
    ${shown.map(g => `${shown.length > 1 || g.header !== title ? `<div class="p-group">${esc(g.header)} <span>${g.items.length}</span></div>` : ""}
      ${g.items.length ? g.items.map(t => row(t, !!g.done)).join("") : '<div class="p-detail">Nothing here right now.</div>'}`).join("")}
    <div class="p-notes">Notes</div><div class="p-line"></div><div class="p-line"></div><div class="p-line"></div><div class="p-line"></div>
    <div class="p-foot">Printed from Focus, ${date.toLocaleString(undefined, { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}</div></div>`;
  let area = $("printArea");
  if (!area) { area = document.createElement("div"); area.id = "printArea"; document.body.appendChild(area); }
  area.innerHTML = html;
  if (window.NativeAuth) { toast("Printing works in the web version (open Focus Tasks in Chrome)."); return; }
  setTimeout(() => window.print(), 150); // let the logo load first
}

// ---------- Wiring up ----------

$("signin").onclick = () => window.NativeAuth ? NativeAuth.signIn().catch(e => setStatus(e.message, true)) : client.loginRedirect({ scopes: SCOPES });
$("menuBtn").onclick = openMenu;
$("projectsBtn").onclick = openProjects;
// Back from Google's sign-in: open the calendar again.
if (sessionStorage.getItem("focus-open-calendar")) { sessionStorage.removeItem("focus-open-calendar"); tab = "calendar"; }
$("projectBack").onclick = () => { view = "all"; render(); };
$("sheet").addEventListener("click", e => { if (e.target.id === "sheet") closeSheet(); });
$("addBtn").onclick = openAdd;
$("searchBtn").onclick = () => {
  const box = $("search"); box.classList.toggle("hidden");
  if (!box.classList.contains("hidden")) box.focus(); else { search = ""; box.value = ""; render(); }
};
$("search").oninput = e => { search = e.target.value.trim(); render(); };
$("tabs").querySelectorAll("button").forEach(b => b.onclick = () => { view = b.dataset.view; render(); });
// Get the latest whenever you come back to the page (unless you're in the middle of editing).
document.addEventListener("visibilitychange", () => {
  if (document.hidden && account && pending.length) flush().catch(() => {}); // leaving: send what's waiting
  if (document.hidden || !account) return;
  if ($("sheet").classList.contains("hidden")) reload(); else if (pending.length) flush().catch(() => {});
});
window.addEventListener("online", () => { if (account) { if (pending.length) flush().catch(syncError); else reload(); } });
$("reconnectBtn").onclick = reconnect;

// Lets your phone install the page as an app (and open it offline to the last copy).
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => { /* still works as a normal page */ });

$("boot").classList.add("hidden");
start();
