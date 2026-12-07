package app.spendkhata.personal;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

/** Bridge between the web app (src/native.ts) and the phone's SMS listener. */
@CapacitorPlugin(
        name = "SpendKhata",
        permissions = {
                @Permission(alias = "sms", strings = {Manifest.permission.RECEIVE_SMS}),
                @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"}),
        }
)
public class SpendKhataPlugin extends Plugin {
    private static String launchRoute;

    static void setLaunchRoute(Intent intent) {
        if (intent == null) return;
        String r = intent.getStringExtra(MainActivity.EXTRA_ROUTE);
        if (r != null && r.startsWith("#/")) launchRoute = r;
    }

    @Override
    public void load() {
        Notify.ensureChannel(getContext());
        Reminders.ensureChannel(getContext());
        Reminders.schedule(getContext());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        setLaunchRoute(intent);
        if (launchRoute != null) {
            notifyListeners("route", new JSObject().put("route", launchRoute));
            launchRoute = null;
        }
    }

    @Override
    protected void handleOnResume() {
        new Thread(() -> Sync.flush(getContext(), null), "sk-flush").start();
    }

    /** Saves the session + settings the SMS listener needs, then sends anything waiting. */
    @PluginMethod
    public void configure(PluginCall call) {
        String restUrl = call.getString("restUrl"), apiKey = call.getString("apiKey"), token = call.getString("token");
        if (restUrl == null || apiKey == null || token == null) {
            call.reject("restUrl, apiKey and token are required");
            return;
        }
        JSArray accounts = call.getArray("accounts", new JSArray());
        JSONObject categories = call.getObject("categories", new JSObject());
        JSArray buttons = call.getArray("buttons", new JSArray());
        new Store(getContext()).configure(restUrl, apiKey, token, accounts, categories, buttons);
        new Thread(() -> {
            Sync.flush(getContext(), null);
            call.resolve(status());
        }, "sk-configure").start();
    }

    /** "Lock now": the phone stops sending until the next unlock (SMS still queue up). */
    @PluginMethod
    public void clearSession(PluginCall call) {
        new Store(getContext()).setToken(null);
        call.resolve();
    }

    @PluginMethod
    public void flush(PluginCall call) {
        new Thread(() -> {
            Sync.flush(getContext(), null);
            call.resolve(status());
        }, "sk-flush").start();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void takeLaunchRoute(PluginCall call) {
        if (launchRoute == null) setLaunchRoute(getActivity().getIntent());
        JSObject r = new JSObject();
        r.put("route", launchRoute);
        launchRoute = null;
        getActivity().getIntent().removeExtra(MainActivity.EXTRA_ROUTE);
        call.resolve(r);
    }

    @PluginMethod
    public void requestSms(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) call.resolve(status());
        else requestPermissionForAlias("sms", call, "afterPermission");
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(status());
        } else {
            requestPermissionForAlias("notifications", call, "afterPermission");
        }
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        call.resolve(status());
    }

    /** Turns the 7 / 8 / 9 pm reminders on or off. */
    @PluginMethod
    public void setReminders(PluginCall call) {
        new Store(getContext()).setRemindersOn(call.getBoolean("on", true));
        Reminders.schedule(getContext());
        call.resolve(status());
    }

    /** App info screen: for "Allow restricted settings" and turning permissions back on. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Month exports: Android 10+ saves to Downloads/Spend Khata (no permission needed). */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name"), mime = call.getString("mime"), data = call.getString("data");
        if (name == null || mime == null || data == null || name.contains("/")) {
            call.reject("name, mime and data are required");
            return;
        }
        new Thread(() -> {
            try {
                byte[] bytes = Base64.decode(data, Base64.DEFAULT);
                JSObject res = new JSObject();
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Spend Khata");
                    ContentResolver cr = getContext().getContentResolver();
                    Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IOException("Could not create the file in Downloads");
                    try (OutputStream o = cr.openOutputStream(uri)) {
                        if (o == null) throw new IOException("Could not write the file");
                        o.write(bytes);
                    }
                    res.put("uri", uri.toString());
                    res.put("where", "Downloads/Spend Khata/" + name);
                } else {
                    File dir = new File(getContext().getCacheDir(), "exports");
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not create the export folder");
                    File f = new File(dir, name);
                    try (FileOutputStream o = new FileOutputStream(f)) {
                        o.write(bytes);
                    }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                    res.put("uri", uri.toString());
                    res.put("where", (String) null);
                }
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not save the file" : e.getMessage());
            }
        }, "sk-save").start();
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null) {
            call.reject("uri is required");
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType(call.getString("mime", "*/*"))
                .putExtra(Intent.EXTRA_STREAM, Uri.parse(uri))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(Intent.createChooser(send, "Share export"));
        call.resolve();
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String uri = call.getString("uri");
        if (uri == null) {
            call.reject("uri is required");
            return;
        }
        Intent view = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(Uri.parse(uri), call.getString("mime", "*/*"))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            getActivity().startActivity(view);
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("No app on this phone can open this file type");
        }
    }

    private JSObject status() {
        Store s = new Store(getContext());
        JSObject o = new JSObject();
        o.put("sms", getPermissionState("sms") == PermissionState.GRANTED);
        o.put("notifications", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        o.put("pending", s.pending());
        o.put("signedIn", s.token() != null);
        o.put("reminders", s.remindersOn());
        return o;
    }
}
