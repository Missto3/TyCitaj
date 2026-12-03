package eu.tyvymysli.tycitaj;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "TyCitajTimer",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class TyCitajTimerPlugin extends Plugin {

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            getPermissionState("notifications") == PermissionState.GRANTED) {
            resolvePermission(call, true);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        resolvePermission(call, getPermissionState("notifications") == PermissionState.GRANTED);
    }

    @PluginMethod
    public void syncTimer(PluginCall call) {
        Boolean runningValue = call.getBoolean("running");
        boolean running = Boolean.TRUE.equals(runningValue);
        if (!running) {
            ReadingTimerNotification.cancel(getContext());
            ReadingGoalAlarm.cancel(getContext());
            resolvePermission(call, true);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            resolvePermission(call, false);
            return;
        }

        String title = call.getString("title", "TyCitaj").trim();
        long startedAt = call.getLong("startedAt", 0L);
        int page = call.getInt("page", 0);
        int totalPages = call.getInt("totalPages", 0);
        if (startedAt <= 0L) {
            call.reject("Časovaču chýba platný čas spustenia.");
            return;
        }
        if (title.isEmpty()) title = "TyCitaj";
        String content = page > 0 ?
            (totalPages > 0 ? "Strana " + page + " / " + totalPages : "Strana " + page) :
            "Čítanie práve prebieha";
        try {
            ReadingTimerNotification.show(getContext(), title, content, startedAt);
            ReadingGoalAlarm.sync(
                getContext(),
                call.getLong("goalAt", 0L),
                Boolean.TRUE.equals(call.getBoolean("goalSound", true)),
                call.getString("goalTitle", "TyCitaj"),
                call.getString("goalText", "")
            );
            resolvePermission(call, true);
        } catch (SecurityException error) {
            call.reject("Android nepovolil zobrazenie notifikácie časovača.", error);
        }
    }

    // The page sends every loan reminder (day before the return date); the alarm is kept natively, so it rings with the app closed.
    @PluginMethod
    public void syncLoanReminders(PluginCall call) {
        JSArray reminders = call.getArray("reminders", new JSArray());
        LoanReminders.sync(getContext(), reminders);
        call.resolve();
    }

    // Opens this app's system settings page, where a permanently denied permission (camera) can be allowed.
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Nastavenia aplikácie sa nepodarilo otvoriť.", error);
        }
    }

    private void resolvePermission(PluginCall call, boolean granted) {
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }
}
