package com.stoltzfus.focustasks;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Works out which notifications your tasks need, and when. Nothing here talks to Android.
 * The state is: settings { on, lead (minutes, -1 = none), morning ("08:00" or ""), main, personal },
 * lists { main: [tasks], personal: [tasks] }, leads { taskId: { m, name } }, later [ { id, at } ].
 */
final class ReminderPlan {
    static final int EARLY = 0, NOW = 1, MORNING = 2, LATER = 3;
    static final String[] LISTS = { "main", "personal" };

    static final class Event {
        int kind; long at; String key, id = "", list = "", title = "", body = "";
    }

    private ReminderPlan() {}

    /** Every notification after `from`, up to and including `to`, soonest first. */
    static List<Event> events(JSONObject state, long from, long to, boolean h24) {
        List<Event> out = new ArrayList<>();
        JSONObject set = state.optJSONObject("settings"), lists = state.optJSONObject("lists");
        if (set == null || lists == null || !set.optBoolean("on")) return out;
        JSONObject leads = state.optJSONObject("leads");
        if (leads == null) leads = new JSONObject();
        int usual = set.optInt("lead", 120);
        Map<String, List<String>> days = new TreeMap<>();
        for (String list : LISTS) {
            JSONArray tasks = lists.optJSONArray(list);
            if (tasks == null || !set.optBoolean(list, true)) continue;
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                String id = text(t, "Id"), title = text(t, "Text");
                if (id.isEmpty() || title.isEmpty()) continue;
                long at = time(text(t, "RemindAt")), due = time(text(t, "Due"));
                if (at > 0) {
                    int lead = leadFor(leads, t, id, usual);
                    long early = at - lead * 60000L;
                    if (lead > 0) add(out, EARLY, early, id, list, title, "Reminder: " + when(at, early, h24), from, to);
                    add(out, NOW, at, id, list, title, "It's time: " + clock(at, h24), from, to);
                }
                // Due that day, with no time of its own that day: in the morning summary.
                if (due > 0 && (at <= 0 || !day(at).equals(day(due)))) {
                    String snoozed = text(t, "SnoozedUntil");
                    if (snoozed.length() >= 10 && snoozed.substring(0, 10).compareTo(day(due)) > 0) continue;
                    List<String> names = days.get(day(due));
                    if (names == null) days.put(day(due), names = new ArrayList<>());
                    names.add(title);
                }
            }
        }
        String morning = set.optString("morning", "08:00");
        if (morning.matches("\\d{2}:\\d{2}")) {
            for (Map.Entry<String, List<String>> d : days.entrySet()) {
                long at = time(d.getKey() + "T" + morning);
                List<String> names = d.getValue();
                StringBuilder body = new StringBuilder();
                for (int i = 0; i < names.size() && i < 8; i++) body.append(i > 0 ? "\n" : "").append(names.get(i));
                if (names.size() > 8) body.append("\nand ").append(names.size() - 8).append(" more");
                add(out, MORNING, at, "", "", names.size() == 1 ? "1 task due today" : names.size() + " tasks due today", body.toString(), from, to);
            }
        }
        JSONArray later = state.optJSONArray("later");
        for (int i = 0; later != null && i < later.length(); i++) {
            JSONObject l = later.optJSONObject(i);
            if (l == null) continue;
            String id = text(l, "id"), list = listOf(state, id);
            if (list == null || !set.optBoolean(list, true)) continue; // finished meanwhile
            add(out, LATER, l.optLong("at"), id, list, text(task(state, id), "Text"), "Reminding you again", from, to);
        }
        Collections.sort(out, (a, b) -> a.at < b.at ? -1 : a.at > b.at ? 1 : b.kind - a.kind);
        return out;
    }

    private static void add(List<Event> out, int kind, long at, String id, String list, String title, String body, long from, long to) {
        if (at <= from || at > to) return;
        Event e = new Event();
        e.kind = kind; e.at = at; e.id = id; e.list = list; e.title = title; e.body = body;
        e.key = kind + ":" + id + ":" + at;
        out.add(e);
    }

    /** A task's own reminder time, or the usual one. A repeating task is a new task each time, so it's also found by name. */
    private static int leadFor(JSONObject leads, JSONObject t, String id, int usual) {
        JSONObject own = leads.optJSONObject(id);
        if (own == null && !text(t, "Repeat").isEmpty()) {
            String name = text(t, "Text"), newest = "";
            JSONArray ids = leads.names();
            for (int i = 0; ids != null && i < ids.length(); i++) {
                JSONObject x = leads.optJSONObject(ids.optString(i));
                if (x != null && name.equals(text(x, "name")) && text(x, "at").compareTo(newest) >= 0) { own = x; newest = text(x, "at"); }
            }
        }
        return own == null || own.isNull("m") ? usual : own.optInt("m", usual);
    }

    static JSONObject task(JSONObject state, String id) {
        JSONObject lists = state.optJSONObject("lists");
        for (String list : LISTS) {
            JSONArray tasks = lists == null ? null : lists.optJSONArray(list);
            for (int i = 0; tasks != null && i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t != null && id.equals(text(t, "Id"))) return t;
            }
        }
        return null;
    }

    static String listOf(JSONObject state, String id) {
        JSONObject lists = state.optJSONObject("lists");
        for (String list : LISTS) {
            JSONArray tasks = lists == null ? null : lists.optJSONArray(list);
            for (int i = 0; tasks != null && i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t != null && id.equals(text(t, "Id"))) return list;
            }
        }
        return null;
    }

    /** Only what notifications need is kept on the phone: no notes, tags or steps. */
    static JSONArray trim(JSONArray tasks) throws JSONException {
        JSONArray out = new JSONArray();
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject t = tasks.optJSONObject(i);
            if (t == null || (text(t, "RemindAt").isEmpty() && text(t, "Due").isEmpty())) continue;
            JSONObject x = new JSONObject();
            for (String k : new String[] { "Id", "Text", "Due", "RemindAt", "SnoozedUntil", "Repeat" }) if (!text(t, k).isEmpty()) x.put(k, text(t, k));
            out.put(x);
        }
        return out;
    }

    /** JSON null counts as empty (Android would otherwise read it as the word "null"). */
    static String text(JSONObject o, String key) { return o == null || o.isNull(key) ? "" : o.optString(key, ""); }

    /** "2026-12-29T19:00:00" in the phone's own time zone (or with a zone at the end); 0 if there's none. */
    static long time(String s) {
        if (s == null || s.length() < 16) return 0;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.US);
            f.setLenient(true); // 2:30 on the night the clocks change still gives a time
            String rest = s.substring(16);
            if (rest.endsWith("Z")) f.setTimeZone(TimeZone.getTimeZone("UTC"));
            else if (rest.matches(".*[+-]\\d{2}:\\d{2}")) f.setTimeZone(TimeZone.getTimeZone("GMT" + rest.substring(rest.length() - 6)));
            return f.parse(s.substring(0, 16)).getTime();
        } catch (Exception e) { return 0; }
    }

    static String day(long at) { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(at)); }
    static String clock(long at, boolean h24) { return new SimpleDateFormat(h24 ? "HH:mm" : "h:mm a", Locale.US).format(new Date(at)); }

    static String when(long at, long seen, boolean h24) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(seen);
        String d = day(at);
        if (d.equals(day(seen))) return "today at " + clock(at, h24);
        c.add(Calendar.DAY_OF_MONTH, 1);
        if (d.equals(day(c.getTimeInMillis()))) return "tomorrow at " + clock(at, h24);
        return new SimpleDateFormat("EEE, MMM d", Locale.US).format(new Date(at)) + " at " + clock(at, h24);
    }
}
