package eu.tyvymysli.tycitaj;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** Alerts the reader when the reading goal is reached while the app is in the background or not running. */
final class ReadingGoalAlarm {
    private static final String CHANNEL_SOUND = "reading_goal";
    private static final String CHANNEL_QUIET = "reading_goal_quiet";
    private static final int NOTIFICATION_ID = 7432;
    private static final String PREFERENCES = "tycitaj_reading_goal";
    private static final String GOAL_AT = "goal_at";
    private static final String FIRED = "fired";
    private static final String SOUND = "sound";
    private static final String TITLE = "title";
    private static final String TEXT = "text";
    private static final long[] VIBRATION = { 0, 200, 100, 200, 100, 400 };

    private ReadingGoalAlarm() {}

    static void sync(Context context, long goalAt, boolean sound, String title, String text) {
        if (goalAt <= 0L) {
            cancel(context);
            return;
        }
        SharedPreferences preferences = preferences(context);
        // The page reports the same goal repeatedly; a goal that is due or already announced must stay untouched.
        boolean sameGoal = preferences.getLong(GOAL_AT, 0L) == goalAt;
        SharedPreferences.Editor editor = preferences.edit()
            .putBoolean(SOUND, sound)
            .putString(TITLE, title)
            .putString(TEXT, text);
        if (!sameGoal) {
            dismiss(context);
            // A new goal that is already in the past is announced by the open app itself.
            editor.putLong(GOAL_AT, goalAt).putBoolean(FIRED, goalAt <= System.currentTimeMillis());
        }
        editor.apply();
        if (!preferences.getBoolean(FIRED, false)) schedule(context, goalAt);
    }

    static void cancel(Context context) {
        alarmManager(context).cancel(alarmIntent(context));
        preferences(context).edit().clear().apply();
        dismiss(context);
    }

    static void dismiss(Context context) {
        notificationManager(context).cancel(NOTIFICATION_ID);
    }

    static void restore(Context context) {
        SharedPreferences preferences = preferences(context);
        long goalAt = preferences.getLong(GOAL_AT, 0L);
        // An overdue alarm is delivered immediately.
        if (goalAt > 0L && !preferences.getBoolean(FIRED, false)) schedule(context, goalAt);
    }

    static void fire(Context context) {
        SharedPreferences preferences = preferences(context);
        if (preferences.getLong(GOAL_AT, 0L) <= 0L || preferences.getBoolean(FIRED, false)) return;
        preferences.edit().putBoolean(FIRED, true).apply();
        // The open app shows its own dialog with sound.
        if (MainActivity.isVisible() || !ReadingTimerNotification.hasPermission(context)) return;

        boolean sound = preferences.getBoolean(SOUND, true);
        createChannels(context);
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new NotificationCompat.Builder(context, sound ? CHANNEL_SOUND : CHANNEL_QUIET)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(preferences.getString(TITLE, "TyCitaj"))
            .setContentText(preferences.getString(TEXT, ""))
            .setContentIntent(contentIntent)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .build();
        notificationManager(context).notify(NOTIFICATION_ID, notification);
    }

    private static void schedule(Context context, long goalAt) {
        AlarmManager manager = alarmManager(context);
        PendingIntent intent = alarmIntent(context);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, goalAt, intent);
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, goalAt, intent);
        }
    }

    private static PendingIntent alarmIntent(Context context) {
        return PendingIntent.getBroadcast(
            context,
            NOTIFICATION_ID,
            new Intent(context, ReadingGoalReceiver.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void createChannels(Context context) {
        NotificationChannel loud = new NotificationChannel(
            CHANNEL_SOUND,
            "Cieľ čítania",
            NotificationManager.IMPORTANCE_HIGH
        );
        NotificationChannel quiet = new NotificationChannel(
            CHANNEL_QUIET,
            "Cieľ čítania bez zvuku",
            NotificationManager.IMPORTANCE_HIGH
        );
        quiet.setSound(null, null);
        for (NotificationChannel channel : new NotificationChannel[] { loud, quiet }) {
            channel.setDescription("Upozornenie, že čas na čítanie uplynul.");
            channel.enableVibration(true);
            channel.setVibrationPattern(VIBRATION);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            notificationManager(context).createNotificationChannel(channel);
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static AlarmManager alarmManager(Context context) {
        return context.getSystemService(AlarmManager.class);
    }

    private static NotificationManager notificationManager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }
}
