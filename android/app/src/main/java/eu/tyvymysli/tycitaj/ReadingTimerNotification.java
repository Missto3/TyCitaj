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
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentIntent(appIntent(context, null, NOTIFICATION_ID))
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setRequestPromotedOngoing(true)
            // The page owns the timer state, so both buttons open the app and let it act.
            .addAction(0, "Pozastaviť", appIntent(context, "tycitaj://timer/pause", NOTIFICATION_ID + 1))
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

        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        preferences.edit()
            .putBoolean(ACTIVE, true)
            .putString(TITLE, title)
            .putString(CONTENT, content)
            .putLong(STARTED_AT, start)
            .putLong(GOAL_AT, goalAt)
            .apply();
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification);
    }

    /** Opens the app; with a tycitaj://timer/... address the page pauses or stops the timer. */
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

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(ACTIVE, false)
            .remove(TITLE)
            .remove(CONTENT)
            .remove(STARTED_AT)
            .remove(GOAL_AT)
            .apply();
    }

    /** Shows the stored timer again, e.g. after a reboot or when the goal is reached and the countdown ends. */
    static void restore(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        if (!preferences.getBoolean(ACTIVE, false) || !hasPermission(context)) return;
        long startedAt = preferences.getLong(STARTED_AT, 0L);
        if (startedAt <= 0L) return;
        show(
            context,
            preferences.getString(TITLE, "TyCitaj"),
            preferences.getString(CONTENT, "Čítanie práve prebieha"),
            startedAt,
            preferences.getLong(GOAL_AT, 0L)
        );
    }

    static void restoreAfterBoot(Context context) {
        restore(context);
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
