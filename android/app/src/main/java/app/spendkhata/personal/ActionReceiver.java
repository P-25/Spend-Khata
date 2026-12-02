package app.spendkhata.personal;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

/** Handles the notification buttons: a category (confirm + tag) or Reject. */
public class ActionReceiver extends BroadcastReceiver {
    static final String EXTRA_TXN = "txn";
    static final String EXTRA_NOTIFICATION = "nid";
    static final String EXTRA_CATEGORY = "cat";

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra(EXTRA_TXN);
        if (id == null) return;
        int nid = intent.getIntExtra(EXTRA_NOTIFICATION, 0);
        int cat = intent.getIntExtra(EXTRA_CATEGORY, -1);
        Notify.cancel(context, nid);

        final Context app = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                JSONObject change = cat > 0
                        ? new JSONObject().put("category_id", cat).put("status", "confirmed")
                        : new JSONObject().put("status", "rejected");
                Sync.change(app, id, change);
            } catch (Exception ignored) {
            } finally {
                pending.finish();
            }
        }, "sk-action").start();
    }
}
