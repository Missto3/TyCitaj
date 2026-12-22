package eu.tyvymysli.tycitaj;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.time.Instant;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ReadingTimerNotification {
    // Android does not let an app raise the importance of an existing channel, hence a new ID.
    private static final String CHANNEL_ID = "reading_timer_live";
    private static final String OLD_CHANNEL_ID = "reading_timer";
    private static final int NOTIFICATION_ID = 7431;
    private static final String PREFERENCES = "tycitaj_reading_timer";
    private static final String ACTIVE = "active";
    private static final String TITLE = "title";
    private static final String CONTENT = "content";
    private static final String STARTED_AT = "started_at";
    private static final String GOAL_AT = "goal_at";
    private static final String PAUSED = "paused";
    private static final String ELAPSED_MS = "elapsed_ms";
    private static final String GOAL_REMAINING = "goal_remaining";
    private static final String EVENTS = "events";

    private ReadingTimerNotification() {}

    static boolean hasPermission(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Shows the running reading timer. While a reading goal lies ahead the main value counts down to it,
     * afterwards it shows the time read. The time appears once: on Android 17+ as the style's metric,
     * on older versions as the header chronometer.
     */
    static void show(Context context, String title, String content, long startedAt, long goalAt) {
        if (!hasPermission(context)) return;
        createChannel(context);
        long now = System.currentTimeMillis();
        long start = Math.min(startedAt, now);
        boolean countdown = goalAt > now;
        NotificationCompat.Builder builder = baseBuilder(context, title)
            .setOngoing(true)
            .setRequestPromotedOngoing(true)
            // Pause works right in the notification; saving needs the page number, so it opens the app.
            .addAction(0, "Pozastaviť", actionIntent(context, ReadingTimerActionReceiver.ACTION_PAUSE, NOTIFICATION_ID + 1))
            .addAction(0, "Ukončiť a uložiť", appIntent(context, "tycitaj://timer/stop", NOTIFICATION_ID + 2));
        if (Build.VERSION.SDK_INT >= 37) {
            NotificationCompat.MetricStyle style = new NotificationCompat.MetricStyle();
            if (countdown) {
                style.addMetric(new NotificationCompat.Metric(
                    NotificationCompat.Metric.TimeDifference.forTimer(
                        Instant.ofEpochMilli(goalAt),
                        NotificationCompat.Metric.TimeDifference.FORMAT_CHRONOMETER
                    ),
                    "Do cieľa"
                ));
            }
            style.addMetric(new NotificationCompat.Metric(
                NotificationCompat.Metric.TimeDifference.forStopwatch(
                    Instant.ofEpochMilli(start),
                    NotificationCompat.Metric.TimeDifference.FORMAT_CHRONOMETER
                ),
                "Čítanie"
            ));
            // The first metric is the critical one and also fills the status bar chip.
            builder.setStyle(style)
                .setSubText(content)
                .setWhen(start)
                .setShowWhen(false)
                .setUsesChronometer(false);
        } else {
            builder.setContentText(countdown ? content + " · do cieľa" : content)
                .setWhen(countdown ? goalAt : start)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(countdown);
        }
        Notification notification = builder.build();

        preferences(context).edit()
            .putBoolean(ACTIVE, true)
            .putBoolean(PAUSED, false)
            .putString(TITLE, title)
            .putString(CONTENT, content)
            .putLong(STARTED_AT, start)
            .putLong(GOAL_AT, goalAt)
            .remove(ELAPSED_MS)
            .remove(GOAL_REMAINING)
            .apply();
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification);
    }

    /** Shows a paused timer: the time read stands still and "Pokračovať" starts it again without opening the app. */
    static void showPaused(Context context, String title, String content, long elapsedMs, long goalRemaining) {
        if (!hasPermission(context)) return;
        createChannel(context);
        String time = formatElapsed(elapsedMs);
        String text = "Pozastavené · " + time + " · " + content;
        // Promoted like the running timer, so both look the same and their actions are buttons in both.
        // A promoted notification needs a standard style; a custom view would disqualify it.
        NotificationCompat.Builder builder = baseBuilder(context, title)
            .setOngoing(true)
            .setRequestPromotedOngoing(true)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentText(text)
            .setShowWhen(false)
            .setUsesChronometer(false)
            .addAction(0, "Pokračovať", actionIntent(context, ReadingTimerActionReceiver.ACTION_RESUME, NOTIFICATION_ID + 1))
            .addAction(0, "Ukončiť a uložiť", appIntent(context, "tycitaj://timer/stop", NOTIFICATION_ID + 2));
        preferences(context).edit()
            .putBoolean(ACTIVE, true)
            .putBoolean(PAUSED, true)
            .putString(TITLE, title)
            .putString(CONTENT, content)
            .putLong(ELAPSED_MS, Math.max(0L, elapsedMs))
            .putLong(GOAL_REMAINING, Math.max(0L, goalRemaining))
            .remove(STARTED_AT)
            .remove(GOAL_AT)
            .apply();
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, builder.build());
    }

    /** "Pozastaviť" in the notification: stops the clock natively and remembers the moment for the page. */
    static void pause(Context context) {
        SharedPreferences preferences = preferences(context);
        if (!preferences.getBoolean(ACTIVE, false) || preferences.getBoolean(PAUSED, false)) return;
        long startedAt = preferences.getLong(STARTED_AT, 0L);
        if (startedAt <= 0L) return;
        long now = System.currentTimeMillis();
        long goalAt = preferences.getLong(GOAL_AT, 0L);
        addEvent(context, "pause", now);
        ReadingGoalAlarm.suspend(context);
        showPaused(
            context,
            preferences.getString(TITLE, "TyCitaj"),
            preferences.getString(CONTENT, "Čítanie práve prebieha"),
            now - startedAt,
            goalAt > now ? goalAt - now : 0L
        );
        TyCitajTimerPlugin.notifyTimerAction();
    }

    /** "Pokračovať" in the notification: the clock runs on from the stored time, and the goal alarm moves accordingly. */
    static void resume(Context context) {
        SharedPreferences preferences = preferences(context);
        if (!preferences.getBoolean(ACTIVE, false) || !preferences.getBoolean(PAUSED, false)) return;
        long now = System.currentTimeMillis();
        long elapsed = preferences.getLong(ELAPSED_MS, 0L);
        long remaining = preferences.getLong(GOAL_REMAINING, 0L);
        long goalAt = remaining > 0L ? now + remaining : 0L;
        addEvent(context, "resume", now);
        show(
            context,
            preferences.getString(TITLE, "TyCitaj"),
            preferences.getString(CONTENT, "Čítanie práve prebieha"),
            now - elapsed,
            goalAt
        );
        if (goalAt > 0L) ReadingGoalAlarm.resume(context, goalAt);
        TyCitajTimerPlugin.notifyTimerAction();
    }

    /** Pause and resume taps the page has not applied yet, oldest first; reading them clears the list. */
    static synchronized String takeEvents(Context context) {
        SharedPreferences preferences = preferences(context);
        String events = preferences.getString(EVENTS, "[]");
        preferences.edit().remove(EVENTS).apply();
        return events;
    }

    private static synchronized void addEvent(Context context, String type, long at) {
        SharedPreferences preferences = preferences(context);
        try {
            JSONArray events = new JSONArray(preferences.getString(EVENTS, "[]"));
            events.put(new JSONObject().put("type", type).put("at", at));
            // Only the last taps matter; an app that has not run for long must not collect an endless list.
            while (events.length() > 50) events.remove(0);
            preferences.edit().putString(EVENTS, events.toString()).apply();
        } catch (JSONException error) {
            preferences.edit().remove(EVENTS).apply();
        }
    }

    private static NotificationCompat.Builder baseBuilder(Context context, String title) {
        return new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentIntent(appIntent(context, null, NOTIFICATION_ID))
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setOnlyAlertOnce(true);
    }

    private static String formatElapsed(long elapsedMs) {
        long seconds = Math.max(0L, elapsedMs / 1000L);
        long hours = seconds / 3600L;
        long minutes = (seconds % 3600L) / 60L;
        long rest = seconds % 60L;
        return hours > 0L ?
            String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, rest) :
            String.format(Locale.ROOT, "%d:%02d", minutes, rest);
    }

    /** Opens the app; with a tycitaj://timer/... address the page stops the timer and asks for the page. */
    private static PendingIntent appIntent(Context context, String address, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class);
        if (address != null) {
            intent.setAction(Intent.ACTION_VIEW);
            intent.setData(Uri.parse(address));
        }
        intent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    /** Pause or resume handled in the background, without unlocking the phone or opening the app. */
    private static PendingIntent actionIntent(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, ReadingTimerActionReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        preferences(context)
            .edit()
            .putBoolean(ACTIVE, false)
            .remove(PAUSED)
            .remove(TITLE)
            .remove(CONTENT)
            .remove(STARTED_AT)
            .remove(GOAL_AT)
            .remove(ELAPSED_MS)
            .remove(GOAL_REMAINING)
            .apply();
    }

    /** Shows the stored timer again, e.g. after a reboot or when the goal is reached and the countdown ends. */
    static void restore(Context context) {
        SharedPreferences preferences = preferences(context);
        if (!preferences.getBoolean(ACTIVE, false) || !hasPermission(context)) return;
        String title = preferences.getString(TITLE, "TyCitaj");
        String content = preferences.getString(CONTENT, "Čítanie práve prebieha");
        if (preferences.getBoolean(PAUSED, false)) {
            showPaused(context, title, content, preferences.getLong(ELAPSED_MS, 0L), preferences.getLong(GOAL_REMAINING, 0L));
            return;
        }
        long startedAt = preferences.getLong(STARTED_AT, 0L);
        if (startedAt <= 0L) return;
        show(context, title, content, startedAt, preferences.getLong(GOAL_AT, 0L));
    }

    static void restoreAfterBoot(Context context) {
        restore(context);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Čítací časovač",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Priebežný čas čítania na notifikačnej a zamknutej obrazovke.");
        // Default importance keeps the status bar icon visible; the timer itself stays silent.
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setShowBadge(false);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.deleteNotificationChannel(OLD_CHANNEL_ID);
        manager.createNotificationChannel(channel);
    }
}
