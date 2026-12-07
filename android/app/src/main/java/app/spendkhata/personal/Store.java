package app.spendkhata.personal;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Everything the SMS listener needs while the app is closed, in the app's private storage.
 * The web app writes it through SpendKhataPlugin.configure() after every unlock.
 *
 *   token        PIN session (sent as x-khata-session); removed on "Lock now"
 *   restUrl      https://<project>.supabase.co/rest/v1
 *   apiKey       publishable key
 *   accounts     [{id, last}]        bank accounts that have last digits
 *   categories   {id: name}
 *   buttons      [categoryId, ...]   the two category buttons on the notification
 *   queue        [{id, body}]        new transactions not yet sent (offline / locked)
 *   patches      [{id, body}]        notification button taps not yet sent
 *   reminders    boolean             7 / 8 / 9 pm reminders on (default true)
 *   remindersDone yyyy-MM-dd         "All added" tapped that day
 */
final class Store {
    private static final String FILE = "spendkhata";
    private static final Object LOCK = new Object();

    private final SharedPreferences p;

    Store(Context c) {
        p = c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    String token() { return p.getString("token", null); }
    String restUrl() { return p.getString("restUrl", null); }
    String apiKey() { return p.getString("apiKey", null); }

    void setToken(String t) {
        if (t == null) p.edit().remove("token").apply();
        else p.edit().putString("token", t).apply();
    }

    void configure(String restUrl, String apiKey, String token, JSONArray accounts, JSONObject categories, JSONArray buttons) {
        p.edit()
                .putString("restUrl", restUrl)
                .putString("apiKey", apiKey)
                .putString("token", token)
                .putString("accounts", accounts.toString())
                .putString("categories", categories.toString())
                .putString("buttons", buttons.toString())
                .apply();
    }

    /** Evening "add today's missing payments" reminders (Reminders.java). On unless turned off in More. */
    boolean remindersOn() { return p.getBoolean("reminders", true); }
    void setRemindersOn(boolean on) { p.edit().putBoolean("reminders", on).apply(); }

    /** The day (yyyy-MM-dd) "All added" was tapped: no more reminders that evening. */
    String remindersDoneOn() { return p.getString("remindersDone", ""); }
    void setRemindersDoneOn(String day) { p.edit().putString("remindersDone", day).apply(); }

    boolean configured() {
        return restUrl() != null && apiKey() != null;
    }

    /** Last digits of each bank account, e.g. ["339"]. */
    List<String> accountDigits() {
        List<String> out = new ArrayList<>();
        JSONArray a = array("accounts");
        for (int i = 0; i < a.length(); i++) {
            String last = a.optJSONObject(i).optString("last", "");
            if (!last.isEmpty()) out.add(last);
        }
        return out;
    }

    /** Account id whose last digits match what the SMS shows, or -1. */
    int accountFor(String smsLast) {
        JSONArray a = array("accounts");
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            String last = o.optString("last", "");
            if (!last.isEmpty() && (last.endsWith(smsLast) || smsLast.endsWith(last))) return o.optInt("id", -1);
        }
        return -1;
    }

    String categoryName(int id) {
        try {
            return new JSONObject(p.getString("categories", "{}")).optString(String.valueOf(id), null);
        } catch (JSONException e) {
            return null;
        }
    }

    List<Integer> buttons() {
        List<Integer> out = new ArrayList<>();
        JSONArray a = array("buttons");
        for (int i = 0; i < a.length(); i++) out.add(a.optInt(i));
        return out;
    }

    // ───── queues ─────

    void enqueue(String list, String id, JSONObject body) {
        synchronized (LOCK) {
            JSONArray a = array(list);
            try {
                a.put(new JSONObject().put("id", id).put("body", body));
            } catch (JSONException ignored) {
            }
            p.edit().putString(list, a.toString()).commit();
        }
    }

    JSONArray snapshot(String list) {
        synchronized (LOCK) {
            return array(list);
        }
    }

    void remove(String list, String id) {
        synchronized (LOCK) {
            JSONArray a = array(list), keep = new JSONArray();
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (!id.equals(o.optString("id"))) keep.put(o);
            }
            p.edit().putString(list, keep.toString()).commit();
        }
    }

    /** If the transaction hasn't been sent yet, apply the change to it directly. */
    boolean mergeIntoQueued(String id, JSONObject change) {
        synchronized (LOCK) {
            JSONArray a = array("queue");
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (!id.equals(o.optString("id"))) continue;
                JSONObject body = o.optJSONObject("body");
                java.util.Iterator<String> keys = change.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    try {
                        body.put(k, change.get(k));
                    } catch (JSONException ignored) {
                    }
                }
                p.edit().putString("queue", a.toString()).commit();
                return true;
            }
            return false;
        }
    }

    int pending() {
        synchronized (LOCK) {
            return array("queue").length() + array("patches").length();
        }
    }

    private JSONArray array(String key) {
        try {
            return new JSONArray(p.getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }
}
