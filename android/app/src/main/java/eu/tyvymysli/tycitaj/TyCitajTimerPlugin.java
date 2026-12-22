package eu.tyvymysli.tycitaj;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.IOException;
import java.io.OutputStream;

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

    // The plugin instance of the running WebView; null while the app is not running.
    private static volatile TyCitajTimerPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /** Tells an open page that the timer was paused or resumed in the notification. */
    static void notifyTimerAction() {
        TyCitajTimerPlugin plugin = instance;
        if (plugin != null) plugin.notifyListeners("timerAction", new JSObject());
    }

    /** Pause and resume taps from the notification that the page has not applied yet: [{ type, at }]. */
    @PluginMethod
    public void takeTimerEvents(PluginCall call) {
        JSObject result = new JSObject();
        try {
            result.put("events", new JSArray(ReadingTimerNotification.takeEvents(getContext())));
        } catch (org.json.JSONException error) {
            result.put("events", new JSArray());
        }
        call.resolve(result);
    }

    @PluginMethod
    public void syncTimer(PluginCall call) {
        Boolean runningValue = call.getBoolean("running");
        boolean running = Boolean.TRUE.equals(runningValue);
        // Paused timer: the notification stays with the time read and "Pokračovať".
        if (!running && Boolean.TRUE.equals(call.getBoolean("paused", false))) {
            if (!ReadingTimerNotification.hasPermission(getContext())) {
                resolvePermission(call, false);
                return;
            }
            String title = call.getString("title", "TyCitaj").trim();
            int page = call.getInt("page", 0);
            int totalPages = call.getInt("totalPages", 0);
            String content = page > 0 ?
                (totalPages > 0 ? "Strana " + page + " / " + totalPages : "Strana " + page) :
                "Čítanie je pozastavené";
            ReadingGoalAlarm.suspend(
                getContext(),
                Boolean.TRUE.equals(call.getBoolean("goalSound", true)),
                call.getString("goalTitle", "TyCitaj"),
                call.getString("goalText", "")
            );
            try {
                ReadingTimerNotification.showPaused(
                    getContext(),
                    title.isEmpty() ? "TyCitaj" : title,
                    content,
                    // Small numbers arrive from JavaScript as Integer and getLong would drop them (0:00 in the notification).
                    call.getData().optLong("elapsedMs", 0L),
                    call.getData().optLong("goalRemaining", 0L)
                );
                resolvePermission(call, true);
            } catch (SecurityException error) {
                call.reject("Android nepovolil zobrazenie notifikácie časovača.", error);
            }
            return;
        }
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
            ReadingTimerNotification.show(getContext(), title, content, startedAt, call.getLong("goalAt", 0L));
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

    // Home screen widget: the page sends the book being read and its progress.
    @PluginMethod
    public void syncWidget(PluginCall call) {
        ReadingWidgetProvider.save(
            getContext(),
            call.getString("title", "TyCitaj"),
            call.getString("line", ""),
            call.getData().optInt("percent", 0),
            call.getString("color", ""),
            call.getString("accent", ""),
            call.getString("mode", "idle"),
            call.getData().optLong("timerStart", 0L),
            call.getData().optLong("timerElapsed", 0L),
            call.getString("label", ""),
            call.getString("action", "")
        );
        call.resolve();
    }

    // The web content is padded by the status bar height, so the window background shows behind the bar.
    // The page sends its theme background colour here, so the strip matches the app in every theme.
    @PluginMethod
    public void setSystemBars(PluginCall call) {
        String color = call.getString("color", "#f5f2eb");
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                int parsed = Color.parseColor(color);
                Window window = activity.getWindow();
                window.getDecorView().setBackgroundColor(parsed);
                activity.findViewById(android.R.id.content).setBackgroundColor(parsed);
                WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
                controller.setAppearanceLightStatusBars(!dark);
                controller.setAppearanceLightNavigationBars(!dark);
                call.resolve();
            } catch (IllegalArgumentException error) {
                call.reject("Neplatná farba.");
            }
        });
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

    // Export knižnice: WebView súbor z blob: odkazu nestiahne, preto sa otvorí systémové okno "Uložiť ako"
    // (bez povolení, funguje od Androidu 8) a súbor zapíše appka sama.
    @PluginMethod
    public void saveFile(PluginCall call) {
        if (call.getString("data") == null) {
            call.reject("Chýba obsah súboru.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mimeType", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, call.getString("filename", "tycitaj-zaloha"));
        startActivityForResult(call, intent, "saveFileResult");
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject response = new JSObject();
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            response.put("saved", false);
            call.resolve(response);
            return;
        }
        try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")) {
            if (output == null) throw new IOException("No output stream");
            output.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
        } catch (Exception error) {
            call.reject("Súbor sa nepodarilo uložiť.", error);
            return;
        }
        response.put("saved", true);
        call.resolve(response);
    }

    private TextRecognizer textRecognizer;

    // OCR jedného záberu z kamery (JPEG v base64): skener v ňom hľadá vytlačené ISBN.
    @PluginMethod
    public void recognizeText(PluginCall call) {
        String data = call.getString("image");
        if (data == null || data.isEmpty()) {
            call.reject("Chýba obrázok.");
            return;
        }
        Bitmap bitmap;
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException error) {
            bitmap = null;
        }
        if (bitmap == null) {
            call.reject("Obrázok sa nepodarilo načítať.");
            return;
        }
        if (textRecognizer == null) textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        final Bitmap frame = bitmap;
        textRecognizer.process(InputImage.fromBitmap(frame, 0))
            .addOnSuccessListener((text) -> {
                JSObject response = new JSObject();
                response.put("text", text.getText());
                call.resolve(response);
                frame.recycle();
            })
            .addOnFailureListener((error) -> {
                call.reject("Text sa nepodarilo rozpoznať.", error);
                frame.recycle();
            });
    }

    @Override
    protected void handleOnDestroy() {
        if (textRecognizer != null) textRecognizer.close();
        textRecognizer = null;
        if (instance == this) instance = null;
        super.handleOnDestroy();
    }

    private void resolvePermission(PluginCall call, boolean granted) {
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }
}
