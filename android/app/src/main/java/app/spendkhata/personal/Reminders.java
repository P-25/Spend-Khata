package app.spendkhata.personal;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Evening nudges at 7, 8 and 9 pm: "add today's missing payments".
 * Small UPI payments (Rs 500 and below) stop getting bank SMS from 7 Jan 2027, so they have to be added by hand.
 * One alarm at a time: each reminder schedules the next. "All added" skips the rest of that evening.
 */
final class Reminders {
    static final String CHANNEL = "reminders";
    static final String ACTION_FIRE = "app.spendkhata.personal.REMIND";
    static final String ACTION_DONE = "app.spendkhata.personal.REMIND_DONE";
    static final int[] HOURS = {19, 20, 21};
    private static final int NOTIFICATION_ID = 7000;

    private Reminders() {}

    /** Sets the alarm for the next reminder, or cancels it if reminders are off. Safe to call any time. */
    static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        PendingIntent pi = broadcast(c, ACTION_FIRE, 1);
        Store s = new Store(c);
        if (!s.remindersOn()) {
            am.cancel(pi);
            return;
        }
        long at = next(System.currentTimeMillis(), s.remindersDoneOn());
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } else {
            am.setWindow(AlarmManager.RTC_WAKEUP, at, 10 * 60 * 1000L, pi);
        }
    }

    /** The next 7/8/9 pm after now, skipping an evening marked "All added". */
    static long next(long now, String doneDay) {
        Calendar base = Calendar.getInstance();
        base.setTimeInMillis(now);
        for (int d = 0; d < 3; d++) {
            for (int h : HOURS) {
                Calendar t = (Calendar) base.clone();
                t.add(Calendar.DAY_OF_YEAR, d);
                t.set(Calendar.HOUR_OF_DAY, h);
                t.set(Calendar.MINUTE, 0);
                t.set(Calendar.SECOND, 0);
                t.set(Calendar.MILLISECOND, 0);
                if (t.getTimeInMillis() <= now + 1000 || day(t.getTime()).equals(doneDay)) continue;
                return t.getTimeInMillis();
            }
        }
        return now + 24 * 3600 * 1000L; // not reachable: tomorrow always has a slot
    }

    /** Runs on a background thread (ReminderReceiver): shows the reminder, then sets the next one. */
    static void fire(Context c) {
        schedule(c);
        Store s = new Store(c);
        String today = day(new Date());
        int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        // A reminder delayed past the evening (phone off, deep sleep) is skipped, not shown at midnight.
        if (!s.remindersOn() || today.equals(s.remindersDoneOn()) || hour < HOURS[0] || hour > HOURS[HOURS.length - 1]) return;
        show(c, today, todaySoFar(s, today));
    }

    /** "All added" button. */
    static void done(Context c) {
        new Store(c).setRemindersDoneOn(day(new Date()));
        NotificationManagerCompat.from(c).cancel(NOTIFICATION_ID);
        schedule(c);
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Evening reminders", NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription("7, 8 and 9 pm: add payments that had no bank SMS");
        nm.createNotificationChannel(ch);
    }

    /** "Rs 1,250 in 6 payments", or null when offline / locked. */
    private static String todaySoFar(Store s, String today) {
        if (!s.configured() || s.token() == null) return null;
        try {
            Sync.Response r = Sync.send(s, "GET", "transactions?select=amount,got_back&occurred_on=eq." + today
                    + "&direction=eq.debit&deleted_at=is.null&status=neq.rejected", null);
            if (!r.ok()) return null;
            JSONArray a = new JSONArray(r.body);
            double total = 0;
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                total += o.optDouble("amount", 0) - o.optDouble("got_back", 0);
            }
            int n = a.length();
            return n == 0 ? "Nothing saved today yet" : Notify.inr(total) + " in " + n + (n == 1 ? " payment" : " payments");
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressLint("MissingPermission") // checked with areNotificationsEnabled() and caught below
    private static void show(Context c, String today, String soFar) {
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        ensureChannel(c);
        String title = "Any payments to add for today?";
        String text = (soFar != null ? "So far: " + soFar + ". " : "")
                + "Cash or a small UPI payment with no bank SMS? Add it now.";

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_khata)
                .setColor(ContextCompat.getColor(c, R.color.colorPrimary))
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setContentIntent(Notify.open(c, NOTIFICATION_ID, "#/day/" + today))
                .addAction(0, "Add payment", Notify.open(c, NOTIFICATION_ID + 1, "#/day/" + today + "/add"))
                .addAction(0, "All added", broadcast(c, ACTION_DONE, 2));
        try {
            // Same id every time: the 8 pm reminder replaces the 7 pm one instead of stacking.
            NotificationManagerCompat.from(c).notify(NOTIFICATION_ID, b.build());
        } catch (SecurityException ignored) {
        }
    }

    private static PendingIntent broadcast(Context c, String action, int code) {
        Intent i = new Intent(c, ReminderReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(c, NOTIFICATION_ID + 10 + code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String day(Date d) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(d);
    }
}
