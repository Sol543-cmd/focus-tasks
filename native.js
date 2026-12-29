// Focus Tasks in the Android app: signing in to Microsoft the way a phone app does.
// Web pages only get a sign-in that lasts about a day. An app gets one that lasts 90 days and renews
// itself every time you use it, so the app almost never asks you to sign in again.
// This file does nothing in a browser: it only switches on inside the Focus Tasks app.
"use strict";

(() => {
  const C = window.Capacitor;
  const native = !!(C && C.isNativePlatform && C.isNativePlatform());
  if (!native) { window.NativeAuth = null; return; }

  const CLIENT_ID = String((window.FOCUS_CONFIG || {}).clientId || "");
  const REDIRECT = "focustasks://auth";
  const SCOPE = "Files.ReadWrite offline_access openid profile";
  const AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0/";
  const KEY = "focus-native-auth", FLOW = "focus-native-flow";

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
  const save = s => { try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* full */ } };
  const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const nameFrom = idToken => {
    try {
      const p = JSON.parse(decodeURIComponent(escape(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))));
      return p.preferred_username || p.email || p.name || "";
    } catch { return ""; }
  };

  /** Token requests go through Android itself (no browser Origin), which is what earns the 90-day sign-in. */
  async function tokenRequest(fields) {
    const r = await C.nativePromise("CapacitorHttp", "request", {
      url: AUTH + "token", method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      data: { client_id: CLIENT_ID, scope: SCOPE, ...fields }
    });
    let j = r && r.data;
    if (typeof j === "string") { try { j = JSON.parse(j); } catch { j = {}; } }
    if (!r || r.status < 200 || r.status >= 300 || !j || !j.access_token) {
      const err = new Error((j && (j.error_description || j.error)) || `Sign-in failed (${r && r.status})`);
      err.code = j && j.error === "invalid_grant" || j && j.error === "interaction_required" ? "signin" : "net";
      throw err;
    }
    return j;
  }
  function keep(j, old) {
    const s = {
      access: j.access_token, exp: Date.now() + ((+j.expires_in || 3600) - 120) * 1000,
      refresh: j.refresh_token || (old && old.refresh),
      username: (j.id_token && nameFrom(j.id_token)) || (old && old.username) || ""
    };
    save(s); return s;
  }

  let refreshing = null;
  /** A current access pass for OneDrive, renewing it quietly when it runs out. */
  async function getToken() {
    const s = load();
    if (!s || !s.refresh) { const e = new Error("Not signed in"); e.code = "signin"; throw e; }
    if (s.access && s.exp > Date.now()) return s.access;
    if (!refreshing) refreshing = tokenRequest({ grant_type: "refresh_token", refresh_token: s.refresh })
      .then(j => keep(j, s).access)
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  /** Opens Microsoft's sign-in page in a browser tab; it comes back to the app at focustasks://auth. */
  async function signIn(hint) {
    const verifier = random(48), state = random(16);
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    try { localStorage.setItem(FLOW, JSON.stringify({ verifier, state })); } catch { /* full */ }
    const q = new URLSearchParams({ client_id: CLIENT_ID, response_type: "code", redirect_uri: REDIRECT, scope: SCOPE,
                                    code_challenge: challenge, code_challenge_method: "S256", state, prompt: "select_account" });
    if (hint) { q.set("login_hint", hint); q.delete("prompt"); }
    await C.nativePromise("Browser", "open", { url: AUTH + "authorize?" + q });
  }

  let onDone = () => {};
  async function handleReturn(url) {
    if (!url || !url.startsWith(REDIRECT)) return;
    const q = new URL(url.replace(REDIRECT, "https://x/auth")).searchParams;
    let flow = null; try { flow = JSON.parse(localStorage.getItem(FLOW) || "null"); } catch { /* none */ }
    try { await C.nativePromise("Browser", "close", {}); } catch { /* Android leaves it behind the app */ }
    if (!flow || q.get("state") !== flow.state) return;
    localStorage.removeItem(FLOW);
    if (q.get("error")) { onDone(new Error(q.get("error_description") || q.get("error"))); return; }
    try {
      const j = await tokenRequest({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: REDIRECT, code_verifier: flow.verifier });
      keep(j, load());
      onDone(null);
    } catch (e) { onDone(e); }
  }
  C.addListener("App", "appUrlOpen", e => handleReturn(e && e.url));

  window.NativeAuth = {
    /** Call once at start: finishes a sign-in Android may have restarted the app for. */
    async init(done) {
      onDone = done;
      try { const r = await C.nativePromise("App", "getLaunchUrl", {}); if (r && r.url) await handleReturn(r.url); } catch { /* none */ }
    },
    account() { const s = load(); return s && s.refresh ? { username: s.username || "" } : null; },
    getToken, signIn,
    /** What the phone needs to look at OneDrive with the app closed (kept in the app's own private storage). */
    forReminders() { const s = load(); return s && s.refresh ? { clientId: CLIENT_ID, refresh: s.refresh } : null; },
    signOut() { save(null); }
  };
})();
