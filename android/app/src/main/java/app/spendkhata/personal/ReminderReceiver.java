package app.spendkhata.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The evening reminder alarm and its "All added" button. Not exported: only this app can send these. */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) return;
        final Context app = context.getApplicationContext();
        switch (action) {
            case Reminders.ACTION_FIRE: {
                final PendingResult pending = goAsync();
                new Thread(() -> {
                    try {
                        Reminders.fire(app);
                    } finally {
                        pending.finish();
                    }
                }, "sk-remind").start();
                break;
            }
            case Reminders.ACTION_DONE:
                Reminders.done(app);
                break;
            default:
                break;
        }
    }
}
