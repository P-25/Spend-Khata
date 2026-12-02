package app.spendkhata.personal;

import android.Manifest;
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

    /** App info screen: for "Allow restricted settings" and turning permissions back on. */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    private JSObject status() {
        Store s = new Store(getContext());
        JSObject o = new JSObject();
        o.put("sms", getPermissionState("sms") == PermissionState.GRANTED);
        o.put("notifications", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        o.put("pending", s.pending());
        o.put("signedIn", s.token() != null);
        return o;
    }
}
