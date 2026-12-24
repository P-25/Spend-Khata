package app.spendkhata.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Wakes on every incoming SMS, keeps only ICICI savings-account debits (IciciSms decides),
 * saves them to Supabase as "to review" and shows the notification. Every other SMS
 * (OTPs included) is dropped right here: nothing about it is stored or sent anywhere.
 */
public class SmsReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (parts == null || parts.length == 0) return;

        // A long SMS arrives in parts; join them per sender.
        Map<String, StringBuilder> bodies = new LinkedHashMap<>();
        Map<String, Long> times = new LinkedHashMap<>();
        for (SmsMessage m : parts) {
            if (m == null || m.getOriginatingAddress() == null) continue;
            String from = m.getOriginatingAddress();
            StringBuilder b = bodies.get(from);
            if (b == null) {
                b = new StringBuilder();
                bodies.put(from, b);
                times.put(from, m.getTimestampMillis());
            }
            b.append(m.getMessageBody() == null ? "" : m.getMessageBody());
        }

        Store store = new Store(context);
        if (!store.configured()) return;
        List<String> mine = store.accountDigits();
        if (mine.isEmpty()) return;

        final Context app = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                for (Map.Entry<String, StringBuilder> e : bodies.entrySet()) {
                    IciciSms.Result r = IciciSms.parse(e.getKey(), e.getValue().toString(), mine);
                    if (r.isDebit()) handleDebit(app, store, e.getKey(), e.getValue().toString(), times.get(e.getKey()), r);
                    // A debit on your account in wording we don't know (the bank changed it): say so, never drop it silently.
                    else if ("unreadable".equals(r.reason)) Notify.unreadable(app, times.get(e.getKey()));
                }
            } catch (Exception ignored) {
            } finally {
                pending.finish();
            }
        }, "sk-sms").start();
    }

    private static void handleDebit(Context c, Store store, String sender, String text, long when, IciciSms.Result r) throws Exception {
        int accountId = store.accountFor(r.accountLast);
        if (accountId < 0) return;
        String id = UUID.randomUUID().toString();

        JSONObject body = new JSONObject()
                .put("id", id)
                .put("account_id", accountId)
                .put("direction", "debit")
                .put("amount", r.amount)
                .put("occurred_on", r.date)
                .put("occurred_at", iso(when > 0 ? when : System.currentTimeMillis()))
                .put("payee", r.payee)
                .put("description", r.info)
                .put("source", "sms")
                .put("upi_ref", r.upiRef == null ? JSONObject.NULL : r.upiRef)
                .put("sms_text", text)
                .put("sms_sender", sender);

        store.enqueue("queue", id, body);
        JSONObject row = Sync.flush(c, id);

        String auto = null, suggested = null;
        if (row != null) {
            if ("confirmed".equals(row.optString("status")) && !row.isNull("category_id")) {
                auto = store.categoryName(row.optInt("category_id"));
            } else if (!row.isNull("suggested_category_id")) {
                suggested = store.categoryName(row.optInt("suggested_category_id"));
            }
        }
        Notify.debit(c, id, r.amount, r.payee, r.date, auto, suggested, row == null);
    }

    private static String iso(long millis) {
        return new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.ROOT).format(new Date(millis));
    }
}
