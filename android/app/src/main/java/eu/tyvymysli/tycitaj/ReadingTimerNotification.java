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

    private ReadingTimerNotification() {}

    static boolean hasPermission(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    static void show(Context context, String title, String content, long startedAt) {
        if (!hasPermission(context)) return;
        createChannel(context);
        long start = Math.min(startedAt, System.currentTimeMillis());
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setSubText(content)
            .setContentIntent(contentIntent)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setWhen(start)
            .setUsesChronometer(true)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setShowWhen(true)
            .setRequestPromotedOngoing(true);
        // Android 17 and newer can show the stopwatch itself as the main value.
        if (Build.VERSION.SDK_INT >= 37) {
            builder.setStyle(new NotificationCompat.MetricStyle()
                .addMetric(new NotificationCompat.Metric(
                    NotificationCompat.Metric.TimeDifference.forStopwatch(
                        Instant.ofEpochMilli(start),
                        NotificationCompat.Metric.TimeDifference.FORMAT_CHRONOMETER
                    ),
                    "Čítanie"
                )));
        }
        Notification notification = builder.build();

        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        preferences.edit()
            .putBoolean(ACTIVE, true)
            .putString(TITLE, title)
            .putString(CONTENT, content)
            .putLong(STARTED_AT, start)
            .apply();
        context.getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, notification);
    }

    static void cancel(Context context) {
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION_ID);
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(ACTIVE, false)
            .remove(TITLE)
            .remove(CONTENT)
            .remove(STARTED_AT)
            .apply();
    }

    static void restoreAfterBoot(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        if (!preferences.getBoolean(ACTIVE, false) || !hasPermission(context)) return;
        long startedAt = preferences.getLong(STARTED_AT, 0L);
        if (startedAt <= 0L) return;
        show(
            context,
            preferences.getString(TITLE, "TyCitaj"),
            preferences.getString(CONTENT, "Čítanie práve prebieha"),
            startedAt
        );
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
