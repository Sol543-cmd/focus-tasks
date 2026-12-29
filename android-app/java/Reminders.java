package com.stoltzfus.focustasks;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.text.format.DateFormat;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the reminder state on this phone and shows notifications when they're due.
 * One alarm is set at a time, for the next notification; when it goes off, the one after it is set.
 */
final class Reminders {
    static final String CHANNEL = "tasks", MORNING_TAG = "morning";
    static final String ACTION_ALARM = "com.stoltzfus.focustasks.ALARM", ACTION_LATER = "com.stoltzfus.focustasks.LATER";
    private static final int JOB = 71;
    private static final long HOUR = 3600000L;

    private Reminders() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("focus-reminders", Context.MODE_PRIVATE); }

    static synchronized JSONObject load(Context c) {
        try { return new JSONObject(prefs(c).getString("state", "{}")); } catch (JSONException e) { return new JSONObject(); }
    }
    private static void save(Context c, JSONObject state) { prefs(c).edit().putString("state", state.toString()).commit(); }

    static String get(Context c, String key) { return prefs(c).getString(key, ""); }
    static void put(Context c, String key, String value) { prefs(c).edit().putString(key, value).commit(); }

    static boolean isOn(JSONObject state) {
        JSONObject s = state.optJSONObject("settings");
        return s != null && s.optBoolean("on");
    }

    /** Signed out: forget everything. */
    static synchronized void clear(Context c) {
        prefs(c).edit().clear().commit();
        alarms(c).cancel(alarmIntent(c));
        jobs(c).cancel(JOB);
        notifications(c).cancelAll();
    }

    /** Takes newer tasks or settings (only the parts given), shows anything due, and sets the next alarm. */
    static synchronized void update(Context c, JSONObject news) throws JSONException {
        JSONObject state = load(c), next = new JSONObject(state.toString());
        for (String k : new String[] { "settings", "leads", "auth", "pending" }) if (news.has(k) && !news.isNull(k)) next.put(k, news.get(k));
        JSONObject lists = next.optJSONObject("lists"), given = news.optJSONObject("lists");
        if (lists == null) lists = new JSONObject();
        for (String list : ReminderPlan.LISTS) {
            JSONArray tasks = given == null ? null : given.optJSONArray(list);
            if (tasks != null) lists.put(list, ReminderPlan.trim(tasks));
        }
        next.put("lists", lists);
        next.put("rev", state.optLong("rev") + 1);
        tick(c, state, next);
    }

    static synchronized void tick(Context c) {
        JSONObject state = load(c);
        try { tick(c, state, state); } catch (JSONException e) { /* nothing to keep */ }
    }

    private static void tick(Context c, JSONObject before, JSONObject state) throws JSONException {
        long now = System.currentTimeMillis();
        boolean h24 = DateFormat.is24HourFormat(c);
        // What came due since last time, and still holds. Nothing older than 12 hours (the phone was off).
        long last = Math.max(before.optLong("last", now), now - 12 * HOUR);
        if (last > now) last = now; // the clock was set back
        List<ReminderPlan.Event> due = ReminderPlan.events(state, last, now, h24);
        if (before != state) {
            Set<String> had = new HashSet<>();
            for (ReminderPlan.Event e : ReminderPlan.events(before, last, now, h24)) had.add(e.key);
            for (int i = due.size() - 1; i >= 0; i--) if (!had.contains(due.get(i).key)) due.remove(i);
        }
        // Save first: whatever happens while showing them, they're never shown twice.
        state.put("last", now);
        JSONArray later = state.optJSONArray("later"), keep = new JSONArray();
        for (int i = 0; later != null && i < later.length(); i++) if (later.getJSONObject(i).optLong("at") > now) keep.put(later.getJSONObject(i));
        state.put("later", keep);
        save(c, state);

        for (ReminderPlan.Event e : due) {
            boolean passed = false; // the early reminder is pointless once its time has come too
            for (ReminderPlan.Event o : due) if (e.kind == ReminderPlan.EARLY && o.kind == ReminderPlan.NOW && o.id.equals(e.id)) passed = true;
            if (!passed) show(c, e);
        }
        tidy(c, state);

        AlarmManager alarm = alarms(c);
        PendingIntent pi = alarmIntent(c);
        List<ReminderPlan.Event> coming = ReminderPlan.events(state, now, Long.MAX_VALUE, h24);
        if (coming.isEmpty()) alarm.cancel(pi);
        else {
            long at = coming.get(0).at;
            boolean exact = Build.VERSION.SDK_INT < 31 || alarm.canScheduleExactAlarms();
            if (exact) alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            else alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
        background(c, isOn(state));
    }

    static long nextAt(Context c) {
        List<ReminderPlan.Event> coming = ReminderPlan.events(load(c), System.currentTimeMillis(), Long.MAX_VALUE, false);
        return coming.isEmpty() ? 0 : coming.get(0).at;
    }

    /** "In 1 hour" on a notification. */
    static synchronized void later(Context c, String id) {
        JSONObject state = load(c);
        try {
            JSONArray later = state.optJSONArray("later");
            if (later == null) later = new JSONArray();
            later.put(new JSONObject().put("id", id).put("at", System.currentTimeMillis() + HOUR));
            state.put("later", later);
            save(c, state);
        } catch (JSONException e) { /* skip */ }
        notifications(c).cancel(id, 1);
        tick(c);
    }

    // ---------- Showing ----------

    static void show(Context c, ReminderPlan.Event e) {
        NotificationManager nm = notifications(c);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Task reminders", NotificationManager.IMPORTANCE_HIGH);
            ch.enableVibration(true);
            nm.createNotificationChannel(ch); // does nothing if it's there already
            b = new Notification.Builder(c, CHANNEL);
        } else {
            b = new Notification.Builder(c).setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
        }
        b.setSmallIcon(R.drawable.ic_stat_focus).setColor(0xFFDB4C3F).setContentTitle(e.title).setContentText(e.body.replace("\n", ", "))
            .setStyle(new Notification.BigTextStyle().bigText(e.body)).setWhen(e.at).setShowWhen(true).setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open(c, e, "open"));
        boolean task = !e.id.isEmpty();
        if (task) {
            b.addAction(new Notification.Action.Builder(null, "Done", open(c, e, "done")).build());
            Intent i = new Intent(c, ReminderReceiver.class).setAction(ACTION_LATER + "." + e.id).putExtra("id", e.id);
            b.addAction(new Notification.Action.Builder(null, "In 1 hour",
                PendingIntent.getBroadcast(c, 2, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
        }
        nm.notify(task ? e.id : MORNING_TAG, 1, b.build());
    }

    /** Opens the app; it asks FocusRemindersPlugin what was tapped. */
    private static PendingIntent open(Context c, ReminderPlan.Event e, String what) {
        Intent i = new Intent(c, MainActivity.class).setAction("com.stoltzfus.focustasks.OPEN." + what + "." + e.id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("focusWhat", what).putExtra("focusId", e.id).putExtra("focusList", e.list).putExtra("focusKey", what + ":" + e.key);
        return PendingIntent.getActivity(c, 3, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Finished or deleted on another device: its notification goes away too. */
    private static void tidy(Context c, JSONObject state) {
        for (StatusBarNotification n : notifications(c).getActiveNotifications()) {
            String tag = n.getTag();
            if (tag != null && !tag.equals(MORNING_TAG) && !tag.equals("test") && ReminderPlan.task(state, tag) == null) notifications(c).cancel(tag, n.getId());
        }
    }

    // ---------- Android's parts ----------

    static NotificationManager notifications(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }
    private static AlarmManager alarms(Context c) { return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); }
    private static JobScheduler jobs(Context c) { return (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE); }
    private static PendingIntent alarmIntent(Context c) {
        return PendingIntent.getBroadcast(c, 1, new Intent(c, ReminderReceiver.class).setAction(ACTION_ALARM), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Looks at OneDrive about every half hour, when Android allows it, for tasks added or changed elsewhere. */
    private static void background(Context c, boolean on) {
        JobScheduler js = jobs(c);
        if (!on) { js.cancel(JOB); return; }
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB) return;
        js.schedule(new JobInfo.Builder(JOB, new ComponentName(c, ReminderSync.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(HOUR / 2).setPersisted(true).build());
    }
}
