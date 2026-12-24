package app.spendkhata.personal;

import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import java.text.NumberFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** The "what was this?" notification shown after each bank debit SMS. */
final class Notify {
    static final String CHANNEL = "debits";

    private Notify() {}

    static int notificationId(String txnId) {
        return txnId.hashCode();
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Bank debits", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Asks what each ICICI debit was for");
        nm.createNotificationChannel(ch);
    }

    /**
     * @param autoCategory category the server already applied (auto rule), or null
     * @param suggested    category the server suggests, or null
     */
    @SuppressLint("MissingPermission") // checked with areNotificationsEnabled() and caught below
    static void debit(Context c, String txnId, double amount, String payee, String date,
                      String autoCategory, String suggested, boolean waiting) {
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        ensureChannel(c);
        Store s = new Store(c);
        int nid = notificationId(txnId);

        String title = inr(amount) + " to " + (payee == null || payee.isEmpty() ? "someone" : payee);
        String text;
        if (autoCategory != null) text = "Saved as " + autoCategory + ". Change it below if that's wrong.";
        else if (suggested != null) text = "Looks like " + suggested + ". What was it for?";
        else text = "What was it for?";
        if (waiting) text += " (will send when online)";

        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_khata)
                .setColor(ContextCompat.getColor(c, R.color.colorPrimary))
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setContentIntent(open(c, nid, autoCategory != null ? "#/day/" + date : "#/review"));

        List<Integer> buttons = s.buttons();
        int n = 0;
        for (int catId : buttons) {
            String name = s.categoryName(catId);
            if (name == null || n >= 2) continue;
            b.addAction(0, name, action(c, txnId, nid, catId, n++));
        }
        b.addAction(0, "Reject", action(c, txnId, nid, -1, 2));

        try {
            NotificationManagerCompat.from(c).notify(nid, b.build());
        } catch (SecurityException ignored) {
            // notification permission was withdrawn; the transaction still waits in "To review"
        }
    }

    /** A debit SMS whose wording the parser doesn't know: nothing is saved, tapping opens quick add. */
    @SuppressLint("MissingPermission") // checked with areNotificationsEnabled() and caught below
    static void unreadable(Context c, long when) {
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        ensureChannel(c);
        int nid = ("unreadable" + when).hashCode();
        String day = Reminders.day(new Date(when > 0 ? when : System.currentTimeMillis()));
        String text = "The bank's SMS wording is new, so this payment was not saved. Check the SMS and tap to add it.";
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_khata)
                .setColor(ContextCompat.getColor(c, R.color.colorPrimary))
                .setContentTitle("Couldn't read an ICICI debit SMS")
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setContentIntent(open(c, nid, "#/day/" + day + "/add"));
        try {
            NotificationManagerCompat.from(c).notify(nid, b.build());
        } catch (SecurityException ignored) {
        }
    }

    static void cancel(Context c, int nid) {
        NotificationManagerCompat.from(c).cancel(nid);
    }

    static PendingIntent open(Context c, int nid, String route) {
        Intent i = new Intent(c, MainActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .putExtra(MainActivity.EXTRA_ROUTE, route)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, nid, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent action(Context c, String txnId, int nid, int catId, int slot) {
        Intent i = new Intent(c, ActionReceiver.class)
                .setAction("app.spendkhata.personal.ACTION." + slot)
                .putExtra(ActionReceiver.EXTRA_TXN, txnId)
                .putExtra(ActionReceiver.EXTRA_NOTIFICATION, nid)
                .putExtra(ActionReceiver.EXTRA_CATEGORY, catId);
        // request code unique per notification and button, so extras don't overwrite each other
        return PendingIntent.getBroadcast(c, nid * 4 + slot, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String inr(double amount) {
        NumberFormat f = NumberFormat.getCurrencyInstance(new Locale("en", "IN"));
        f.setMaximumFractionDigits(amount == Math.rint(amount) ? 0 : 2);
        return f.format(amount);
    }
}
