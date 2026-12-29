package com.stoltzfus.focustasks;

import android.app.AlarmManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONException;
import org.json.JSONObject;

/** What the web app (reminders.js) can ask of the phone. */
@CapacitorPlugin(name = "FocusReminders", permissions = @Permission(alias = "display", strings = { "android.permission.POST_NOTIFICATIONS" }))
public class FocusRemindersPlugin extends Plugin {
    private JSObject opened;

    @Override
    public void load() { tapped(getActivity().getIntent()); }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        tapped(intent);
        if (opened != null) notifyListeners("opened", new JSObject());
    }

    /** Remembers which notification you tapped, once (Android can hand over the same one again when it restarts the app). */
    private void tapped(Intent i) {
        String key = i == null ? null : i.getStringExtra("focusKey");
        if (key == null || key.equals(Reminders.get(getContext(), "opened"))) return;
        Reminders.put(getContext(), "opened", key);
        opened = new JSObject();
        opened.put("what", i.getStringExtra("focusWhat"));
        opened.put("id", i.getStringExtra("focusId"));
        opened.put("list", i.getStringExtra("focusList"));
        String id = i.getStringExtra("focusId");
        if (id != null && !id.isEmpty()) Reminders.notifications(getContext()).cancel(id, 1);
    }

    @PluginMethod
    public void getOpened(PluginCall call) {
        JSObject r = opened == null ? new JSObject() : opened;
        opened = null;
        call.resolve(r);
    }

    @PluginMethod
    public void status(PluginCall call) { call.resolve(now()); }

    private JSObject now() {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("allowed", allowed());
        r.put("canAsk", Build.VERSION.SDK_INT >= 33 && getPermissionState("display") != PermissionState.DENIED && getPermissionState("display") != PermissionState.GRANTED);
        r.put("exact", Build.VERSION.SDK_INT < 31 || ((AlarmManager) c.getSystemService(Context.ALARM_SERVICE)).canScheduleExactAlarms());
        r.put("battery", ((PowerManager) c.getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(c.getPackageName()));
        r.put("next", Reminders.nextAt(c));
        String checked = Reminders.get(c, "checked");
        r.put("checked", checked.isEmpty() ? 0L : Long.parseLong(checked));
        return r;
    }
    private boolean allowed() { return Build.VERSION.SDK_INT < 24 || Reminders.notifications(getContext()).areNotificationsEnabled(); }

    /** Asks Android for permission to notify (it only asks on Android 13 and newer). */
    @PluginMethod
    public void ask(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("display") == PermissionState.GRANTED) call.resolve(now());
        else requestPermissionForAlias("display", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) { call.resolve(now()); }

    /** The web app's newest tasks and settings, as JSON text. */
    @PluginMethod
    public void update(PluginCall call) {
        try {
            Reminders.update(getContext().getApplicationContext(), new JSONObject(call.getString("json", "{}")));
            call.resolve(now());
        } catch (JSONException e) { call.reject("Couldn't read the tasks"); }
    }

    /** Looks at OneDrive right now. */
    @PluginMethod
    public void check(PluginCall call) {
        final Context c = getContext().getApplicationContext();
        new Thread(() -> { ReminderSync.check(c); call.resolve(now()); }).start();
    }

    @PluginMethod
    public void test(PluginCall call) {
        ReminderPlan.Event e = new ReminderPlan.Event();
        e.kind = ReminderPlan.MORNING; e.at = System.currentTimeMillis(); e.key = "test:" + e.at;
        e.title = "Notifications are working"; e.body = "This is how your tasks will remind you.";
        Reminders.show(getContext(), e);
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) { Reminders.clear(getContext()); call.resolve(); }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String which = call.getString("which", "notifications"), pkg = getContext().getPackageName();
        Intent i = "battery".equals(which) ? new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            : Build.VERSION.SDK_INT >= 26 ? new Intent("android.settings.APP_NOTIFICATION_SETTINGS").putExtra("android.provider.extra.APP_PACKAGE", pkg)
            : details(pkg);
        try { getActivity().startActivity(i); } catch (Exception e) { getActivity().startActivity(details(pkg)); }
        call.resolve();
    }
    private static Intent details(String pkg) { return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg)); }
}
