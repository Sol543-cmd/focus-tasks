package com.stoltzfus.focustasks;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Reads your task files from OneDrive now and then with the app closed. It only ever reads. */
public class ReminderSync extends JobService {
    private static final String TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
    private static final String GRAPH = "https://graph.microsoft.com/v1.0/me/drive/root:/";

    @Override
    public boolean onStartJob(JobParameters params) {
        final Context c = getApplicationContext();
        new Thread(() -> {
            check(c);
            jobFinished(params, false); // it comes round again by itself
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return false; }

    static void check(Context c) {
        try { fetch(c); } catch (Exception e) { Reminders.tick(c); /* offline, or OneDrive is busy: go by the last copy */ }
    }

    private static void fetch(Context c) throws IOException, JSONException {
        JSONObject state = Reminders.load(c), auth = state.optJSONObject("auth");
        long rev = state.optLong("rev");
        // Changes made in the app that haven't reached OneDrive yet: the copy on this phone is the newer one.
        if (!Reminders.isOn(state) || auth == null || state.optBoolean("pending")) { Reminders.tick(c); return; }
        String folder = auth.optString("folder");
        if (!folder.matches("[A-Za-z0-9 _-]{1,64}")) { Reminders.tick(c); return; }
        String access = token(c, auth);
        if (access == null) { Reminders.tick(c); return; }

        JSONObject lists = new JSONObject(), news = new JSONObject();
        String tasks = read(folder, "task-bin.json", access), personal = read(folder, "personal-tasks.json", access), leads = read(folder, "web-reminders.json", access);
        if (tasks != null) lists.put("main", new JSONArray(tasks));
        if (personal != null) lists.put("personal", new JSONArray(personal));
        news.put("lists", lists);
        if (leads != null && leads.startsWith("{")) { JSONObject l = new JSONObject(leads).optJSONObject("leads"); if (l != null) news.put("leads", l); }
        synchronized (Reminders.class) {
            if (Reminders.load(c).optLong("rev") != rev) { Reminders.tick(c); return; } // you used the app meanwhile: it knows better
            Reminders.update(c, news);
        }
        Reminders.put(c, "checked", String.valueOf(System.currentTimeMillis()));
    }

    /** A pass for OneDrive from the sign-in the app already has. null: Microsoft wants you to sign in again. */
    private static String token(Context c, JSONObject auth) throws IOException, JSONException {
        String mine = Reminders.get(c, "refresh"), from = Reminders.get(c, "refreshFrom"), app = auth.optString("refresh");
        String refresh = !mine.isEmpty() && from.equals(app) ? mine : app; // the app signed in again: use that one
        if (refresh.isEmpty()) return null;
        HttpURLConnection h = open(TOKEN);
        try {
            h.setRequestMethod("POST");
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            String body = "grant_type=refresh_token&client_id=" + enc(auth.optString("clientId")) + "&scope=" + enc("Files.ReadWrite offline_access openid profile") + "&refresh_token=" + enc(refresh);
            h.getOutputStream().write(body.getBytes("UTF-8"));
            int code = h.getResponseCode();
            if (code == 400 || code == 401) return null;
            if (code != 200) throw new IOException("Sign-in " + code);
            JSONObject j = new JSONObject(text(h.getInputStream()));
            if (!j.optString("refresh_token").isEmpty()) { Reminders.put(c, "refresh", j.getString("refresh_token")); Reminders.put(c, "refreshFrom", app); }
            return j.optString("access_token");
        } finally { h.disconnect(); }
    }

    private static String read(String folder, String name, String access) throws IOException {
        HttpURLConnection h = open(GRAPH + enc(folder).replace("+", "%20") + "/" + name + ":/content");
        try {
            h.setRequestProperty("Authorization", "Bearer " + access);
            int code = h.getResponseCode();
            if (code == 404) return null;
            if (code == 301 || code == 302 || code == 307 || code == 308) {
                // OneDrive hands out a private download address: the pass itself must not go there.
                String to = h.getHeaderField("Location");
                if (to == null || !to.startsWith("https://")) throw new IOException("Redirect");
                HttpURLConnection d = open(to);
                try {
                    if (d.getResponseCode() != 200) throw new IOException("Download " + d.getResponseCode());
                    return text(d.getInputStream());
                } finally { d.disconnect(); }
            }
            if (code != 200) throw new IOException("OneDrive " + code);
            return text(h.getInputStream());
        } finally { h.disconnect(); }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setInstanceFollowRedirects(false);
        h.setUseCaches(false);
        h.setConnectTimeout(20000);
        h.setReadTimeout(30000);
        return h;
    }
    private static String enc(String s) throws IOException { return URLEncoder.encode(s, "UTF-8"); }
    private static String text(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) > 0; ) { out.write(buf, 0, n); if (out.size() > 20000000) throw new IOException("Too big"); }
        String s = out.toString("UTF-8");
        return s.startsWith("\uFEFF") ? s.substring(1) : s;
    }
}
