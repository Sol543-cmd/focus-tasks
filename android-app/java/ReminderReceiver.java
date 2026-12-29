package com.stoltzfus.focustasks;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The next notification is due, "In 1 hour" was tapped, or the phone restarted, updated the app or changed its clock. */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null || intent.getAction() == null ? "" : intent.getAction();
        String id = intent == null ? null : intent.getStringExtra("id");
        if (action.startsWith(Reminders.ACTION_LATER) && id != null) Reminders.later(context, id);
        else Reminders.tick(context);
    }
}
