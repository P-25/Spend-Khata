package app.spendkhata.personal;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Sends queued transactions and button taps to Supabase. Call from a background thread. */
final class Sync {
    private Sync() {}

    static final class Response {
        final int code;
        final String body;

        Response(int code, String body) {
            this.code = code;
            this.body = body;
        }

        boolean ok() { return code >= 200 && code < 300; }
        boolean unauthorized() { return !ok() && (code == 401 || code == 403 || body.contains("42501")); }
        boolean duplicate() { return code == 409; }
    }

    private static final Object FLUSHING = new Object();

    /**
     * Sends everything waiting. Returns the inserted row for {@code wantId} if it went out
     * in this run (so the notification can show the category the server suggested), else null.
     */
    static JSONObject flush(Context c, String wantId) {
        Store s = new Store(c);
        if (!s.configured() || s.token() == null) return null;
        JSONObject wanted = null;
        synchronized (FLUSHING) {
            JSONArray q = s.snapshot("queue");
            for (int i = 0; i < q.length(); i++) {
                JSONObject item = q.optJSONObject(i);
                String id = item.optString("id");
                Response r;
                try {
                    r = send(s, "POST", "transactions", item.optJSONObject("body"));
                } catch (IOException e) {
                    return wanted; // offline: try again next time
                }
                if (r.unauthorized()) {
                    s.setToken(null); // session ended (PIN changed or locked): wait for the next unlock
                    return wanted;
                }
                if (r.ok() || r.duplicate()) {
                    s.remove("queue", id);
                    if (id.equals(wantId) && r.ok()) {
                        try {
                            wanted = new JSONArray(r.body).optJSONObject(0);
                        } catch (Exception ignored) {
                        }
                    }
                }
                // Any other error keeps the item; it shows as "waiting to send" in the app.
            }

            JSONArray p = s.snapshot("patches");
            for (int i = 0; i < p.length(); i++) {
                JSONObject item = p.optJSONObject(i);
                String id = item.optString("id");
                Response r;
                try {
                    r = send(s, "PATCH", "transactions?id=eq." + id, item.optJSONObject("body"));
                } catch (IOException e) {
                    return wanted;
                }
                if (r.unauthorized()) {
                    s.setToken(null);
                    return wanted;
                }
                if (r.ok()) s.remove("patches", id);
            }
        }
        return wanted;
    }

    /** Applies a notification button tap now if possible, otherwise keeps it for later. */
    static void change(Context c, String id, JSONObject change) {
        Store s = new Store(c);
        if (s.mergeIntoQueued(id, change)) {
            flush(c, null);
            return;
        }
        if (s.configured() && s.token() != null) {
            try {
                Response r = send(s, "PATCH", "transactions?id=eq." + id, change);
                if (r.ok()) return;
                if (r.unauthorized()) s.setToken(null);
            } catch (IOException ignored) {
            }
        }
        s.enqueue("patches", id, change);
    }

    static Response send(Store s, String method, String path, JSONObject body) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(s.restUrl() + "/" + path).openConnection();
        try {
            h.setConnectTimeout(6000);
            h.setReadTimeout(8000);
            h.setRequestMethod(method);
            h.setRequestProperty("apikey", s.apiKey());
            h.setRequestProperty("x-khata-session", s.token());
            h.setRequestProperty("content-type", "application/json");
            h.setRequestProperty("Prefer", "return=representation");
            if (body != null) {
                h.setDoOutput(true);
                byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream o = h.getOutputStream()) {
                    o.write(b);
                }
            }
            int code = h.getResponseCode();
            InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
            return new Response(code, read(in));
        } finally {
            h.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream i = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = i.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
