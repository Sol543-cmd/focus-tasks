// Focus Tasks: notifications on Android. The app hands your tasks and settings to the phone (android-app/java),
// which sets its own alarms, so they come with the app closed. On or off, and when, is set on each device.
// A task's own early reminder time is kept in OneDrive (web-reminders.json), so it goes for all your devices.
"use strict";

const LEADS_FILE = "web-reminders.json";
ALLOWED_FILES.add(LEADS_FILE);

window.Reminders = (() => {
  const C = window.Capacitor;
  const native = !!window.NativeAuth;
  const has = native && (C.PluginHeaders || []).some(h => h.name === "FocusReminders"); // older app builds don't have it
  const call = (method, args) => C.nativePromise("FocusReminders", method, args || {});

  // ---------- Settings on this device ----------
  const USUAL = { on: false, lead: 120, morning: "08:00", main: true, personal: true };
  const settings = () => { try { return { ...USUAL, ...JSON.parse(lsGet("focus-notify", "{}")) }; } catch { return { ...USUAL }; } };
  const saveSettings = s => { lsSet("focus-notify", JSON.stringify(s)); return send(); };

  const CHOICES = [[-1, "None"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"], [1440, "1 day"], [2880, "2 days"], [10080, "1 week"]];
  function leadName(m) {
    const c = CHOICES.find(x => x[0] === m); if (c) return c[1];
    const [n, unit] = m % 1440 === 0 ? [m / 1440, "day"] : m % 60 === 0 ? [m / 60, "hour"] : [m, "minute"];
    return `${n} ${unit}${n === 1 ? "" : "s"}`;
  }

  // ---------- A task's own early reminder ----------
  /** { taskId: { m: minutes (-1 none, null the usual), name (for repeating tasks), at } } */
  let leads = (() => { try { return JSON.parse(lsGet("focus-leads", "{}")) || {}; } catch { return {}; } })();
  const keep = () => lsSet("focus-leads", JSON.stringify(leads));
  function entry(t) {
    if (leads[t.Id]) return leads[t.Id];
    if (!t.Repeat) return null;
    return Object.values(leads).filter(x => x.name === t.Text).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
  }
  const leadOf = t => { const e = entry(t); return e && e.m != null ? e.m : null; };
  function setLead(t, m) {
    if (leadOf(t) === m) return;
    leads[t.Id] = { m, at: new Date().toISOString(), ...(t.Repeat ? { name: t.Text } : {}) };
    keep(); lsSet("focus-leads-new", "1"); changed();
    clearTimeout(leadTimer); leadTimer = setTimeout(() => { if (account) sync().catch(syncError); }, 900);
  }
  let leadTimer = 0, syncing = null;
  /** The newest choice for each task wins, whichever device it was made on. */
  function sync() {
    return syncing || (syncing = (async () => {
      const file = await readFile(LEADS_FILE), theirs = (file && !Array.isArray(file) && file.leads) || {};
      let got = false;
      for (const [id, x] of Object.entries(theirs)) if (x && typeof x === "object" && (!leads[id] || String(x.at) > String(leads[id].at))) { leads[id] = x; got = true; }
      const old = new Date(Date.now() - 120 * 864e5).toISOString(); // long done
      for (const id of Object.keys(leads)) if (String(leads[id].at) < old && !leads[id].name && !["main", "personal"].some(m => ((localState(m) || [[]])[0]).some(t => t.Id === id))) delete leads[id];
      if (got) { keep(); changed(); }
      if (lsGet("focus-leads-new", "") !== "1") return;
      const sent = JSON.stringify(leads);
      await writeFile(LEADS_FILE, { format: 1, leads });
      if (JSON.stringify(leads) === sent) lsSet("focus-leads-new", "");
    })().finally(() => { syncing = null; }));
  }

  // ---------- Handing them to the phone ----------
  let timer = 0;
  /** Something changed: tell the phone in a moment. */
  function changed() { if (!has || !settings().on) return; clearTimeout(timer); timer = setTimeout(() => send().catch(() => {}), 700); }
  function send() {
    if (!has) return Promise.resolve(null);
    clearTimeout(timer);
    const s = settings(), lists = {}, auth = NativeAuth.forReminders();
    if (s.on) for (const m of ["main", "personal"]) {
      const st = localState(m);
      if (st) lists[m] = st[0].filter(t => t.Due || t.RemindAt).map(t => ({ Id: t.Id, Text: t.Text, Due: t.Due, RemindAt: t.RemindAt, SnoozedUntil: t.SnoozedUntil, Repeat: t.Repeat }));
    }
    return call("update", { json: JSON.stringify({ settings: s, lists, leads, pending: pending.length > 0, ...(auth ? { auth: { ...auth, folder: FOLDER } } : {}) }) });
  }

  /** You tapped a notification (or Done on it): open or finish that task. */
  async function opened() {
    if (!has) return;
    let o; try { o = await call("getOpened"); } catch { return; }
    if (!o || !o.what) return;
    if (!o.id) { if (o.what === "open" && tab !== "main" && tab !== "personal") setTab(mode); view = "today"; render(); return; }
    const list = o.list === "personal" ? "personal" : "main";
    if (tab !== list) setTab(list);
    const go = () => {
      if (mode !== list || !bin.some(t => t.Id === o.id)) return false;
      if (o.what === "done") finish(o.id); else openEditor(o.id);
      return true;
    };
    if (go()) return;
    // Added on another device: it's here after the next sync.
    if (account) { await reload(); if (!go()) toast("That task is already done"); }
  }

  // ---------- The settings sheet ----------
  const timeText = ms => { const d = new Date(ms); return (sameDay(d, today()) ? "today" : sameDay(d, addDays(today(), 1)) ? "tomorrow" : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })) + " at " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };

  async function openSettings() {
    const card = $("sheetCard");
    if (!has) {
      const [owner] = location.hostname.split("."), repo = location.pathname.split("/").filter(Boolean)[0] || location.hostname;
      card.innerHTML = `<label>Notifications</label><p>Notifications need the newest version of the Focus Tasks app. Download it, then install it over this one; you stay signed in.</p>
        <button type="button" class="primary" id="nGet" style="width:100%">Download the new version</button>
        <div class="sheetbar"><span></span><button type="button" id="nClose">Close</button></div>`;
      $("nGet").onclick = () => C.nativePromise("Browser", "open", { url: `https://github.com/${owner}/${repo}/releases/latest/download/FocusTasks.apk` });
      $("nClose").onclick = closeSheet; openSheet(); return;
    }
    let st = {}; try { st = await call("status"); } catch { /* shown as off */ }
    const s = settings(), custom = !CHOICES.some(c => c[0] === s.lead);
    const box = (id, on, text) => `<label class="ncheck"><input type="checkbox" id="${id}" ${on ? "checked" : ""}><span>${text}</span></label>`;
    const blocked = s.on && !st.allowed;
    const [cn, cu] = s.lead > 0 ? (s.lead % 1440 === 0 ? [s.lead / 1440, 1440] : s.lead % 60 === 0 ? [s.lead / 60, 60] : [s.lead, 1]) : [2, 60];
    card.innerHTML = `<h2 style="margin:0 0 6px">Notifications</h2>
      ${box("nOn", s.on, "<b>Notify me on this device</b>")}
      ${blocked ? `<div class="nwarn">Android is blocking notifications from Focus Tasks. <button type="button" class="link" id="nAllow">Open Android settings</button></div>` : ""}
      <div class="${s.on ? "" : "hidden"}">
        <label style="margin-top:14px">Early reminder</label>
        <div class="chips" style="flex-wrap:wrap" id="nLead">${CHOICES.map(([m, n]) => `<button type="button" data-m="${m}" aria-pressed="${m === s.lead}">${n}</button>`).join("")}<button type="button" data-m="custom" aria-pressed="${custom}">Other…</button></div>
        <div id="nCustom" class="${custom ? "" : "hidden"}" style="display:flex;gap:8px;margin-top:6px">
          <input id="nNum" type="number" inputmode="numeric" min="1" max="999" value="${cn}" aria-label="How many" style="flex:1">
          <select id="nUnit" aria-label="Unit" style="flex:2">${[[1, "minutes before"], [60, "hours before"], [1440, "days before"]].map(([v, n]) => `<option value="${v}" ${v === cu ? "selected" : ""}>${n}</option>`).join("")}</select>
        </div>
        <div class="hint">${s.lead > 0 ? `Comes ${leadName(s.lead)} before a task's time, then again at its time.` : "Only at a task's time."} You can change it for one task when you edit it.</div>
        <label style="margin-top:14px">Tasks due that day with no time</label>
        ${box("nMorn", !!s.morning, "One summary in the morning")}
        <input id="nMornAt" type="time" class="${s.morning ? "" : "hidden"}" value="${esc(s.morning || "08:00")}" aria-label="Time of the summary">
        <label style="margin-top:14px">From</label>${box("nMain", s.main, "Tasks")}${box("nPers", s.personal, "Personal")}
        <button type="button" id="nTest" style="width:100%;margin-top:14px">Send a test notification</button>
        <div class="hint">${st.next ? `Next notification: ${timeText(st.next)}.` : "Nothing coming up yet. Add a task with a day and time, like “finish this book by 7pm Tuesday”."}
          ${st.checked ? ` Last background check: ${timeText(st.checked)}.` : ""}</div>
        ${st.exact === false ? `<div class="nwarn">Android may deliver these a few minutes late on this device.</div>` : ""}
        ${st.battery ? "" : `<div class="hint">If they come late or not at all, set Focus Tasks to “Not optimized” or “Unrestricted”. <button type="button" class="link" id="nBatt">Battery settings</button></div>`}
      </div>
      <div class="sheetbar"><button type="button" id="nBack">Back</button><button type="button" id="nClose">Close</button></div>`;
    openSheet();
    const save = async change => { try { await saveSettings({ ...settings(), ...change }); } catch (e) { toast("Couldn't set notifications"); } await openSettings(); };
    $("nOn").onchange = async e => {
      if (!e.target.checked) return save({ on: false });
      try { await call("ask"); } catch { /* the sheet says if it's blocked */ }
      await save({ on: true });
      call("check").then(() => { if ($("nOn")) openSettings(); }).catch(() => {}); // fetches both lists, even one you haven't opened here
    };
    if ($("nAllow")) $("nAllow").onclick = () => call("openSettings", { which: "notifications" });
    if ($("nBatt")) $("nBatt").onclick = () => call("openSettings", { which: "battery" });
    card.querySelectorAll("#nLead button").forEach(b => b.onclick = () => {
      if (b.dataset.m !== "custom") return save({ lead: +b.dataset.m });
      $("nCustom").classList.remove("hidden"); $("nNum").focus();
    });
    const customLead = () => { const n = Math.round(+$("nNum").value); if (n >= 1 && n <= 999) save({ lead: Math.min(n * +$("nUnit").value, 86400) }); };
    $("nNum").onchange = customLead; $("nUnit").onchange = customLead;
    $("nMorn").onchange = e => save({ morning: e.target.checked ? "08:00" : "" });
    $("nMornAt").onchange = e => { if (e.target.value) save({ morning: e.target.value.slice(0, 5) }); };
    $("nMain").onchange = e => save({ main: e.target.checked });
    $("nPers").onchange = e => save({ personal: e.target.checked });
    $("nTest").onclick = () => call("test").catch(() => toast("Couldn't send it"));
    $("nBack").onclick = openMenu; $("nClose").onclick = closeSheet;
  }

  if (has) {
    C.addListener("FocusReminders", "opened", opened);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { if (settings().on) send().catch(() => {}); return; }
      opened(); if ($("nOn") && !$("sheet").classList.contains("hidden")) openSettings(); // back from Android's settings
    });
    window.addEventListener("load", () => { opened(); changed(); });
    window.addEventListener("focus-signed-in", changed);
  }
  // The app starts syncing before this file is in: get the reminder times now.
  const first = () => { if (account) sync().catch(() => {}); };
  window.addEventListener("load", first);
  window.addEventListener("focus-signed-in", first);
  return { native, has, changed, leadOf, setLead, leadName, CHOICES, settings, sync, openSettings,
           label: () => (!has || !settings().on ? "Off" : settings().lead > 0 ? `On, ${leadName(settings().lead)} before` : "On"),
           signedOut() { if (has) { lsSet("focus-notify", JSON.stringify({ ...settings(), on: false })); call("clear").catch(() => {}); } } };
})();
