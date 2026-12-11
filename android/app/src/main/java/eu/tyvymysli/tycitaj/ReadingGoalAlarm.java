package eu.tyvymysli.tycitaj;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/**
 * Alerts the reader when the reading goal is reached while the app is in the background or not running.
 * It behaves like an alarm clock: alarm sound, the screen turns on and a full-screen alarm shows
 * on the lock screen (GoalAlarmActivity), with a button to turn it off.
 */
final class ReadingGoalAlarm {
    // Channels cannot change sound or audio usage later, hence new IDs for the alarm-style alert.
    private static final String CHANNEL_SOUND = "reading_goal_alarm";
    private static final String CHANNEL_QUIET = "reading_goal_alarm_quiet";
    private static final String[] OLD_CHANNELS = { "reading_goal", "reading_goal_quiet" };
    static final String ACTION_DISMISS = "eu.tyvymysli.tycitaj.GOAL_DISMISS";
    private static final int NOTIFICATION_ID = 7432;
    private static final String PREFERENCES = "tycitaj_reading_goal";
    private static final String GOAL_AT = "goal_at";
    private static final String FIRED = "fired";
    private static final String SOUND = "sound";
    private static final String TITLE = "title";
    private static final String TEXT = "text";
    private static final long[] VIBRATION = { 0, 400, 200, 400, 200, 800 };
    // The alarm stops ringing on its own after a while, like a clock alarm.
    private static final long RING_TIMEOUT = 2 * 60 * 1000L;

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

    /**
     * Paused timer: the alarm must not ring, but its sound, title and text stay for the moment the timer resumes.
     * The goal time is cleared, so the resumed goal counts as a new one and gets scheduled.
     */
    static void suspend(Context context) {
        alarmManager(context).cancel(alarmIntent(context));
        preferences(context).edit().putLong(GOAL_AT, 0L).putBoolean(FIRED, false).apply();
        dismiss(context);
    }

    /** Paused by the page: same as {@link #suspend(Context)}, with the texts the page sent. */
    static void suspend(Context context, boolean sound, String title, String text) {
        preferences(context).edit().putBoolean(SOUND, sound).putString(TITLE, title).putString(TEXT, text).apply();
        suspend(context);
    }

    /** Timer resumed from the notification: the goal is the remaining time from now on. */
    static void resume(Context context, long goalAt) {
        SharedPreferences preferences = preferences(context);
        sync(context, goalAt, preferences.getBoolean(SOUND, true), title(context), text(context));
    }

    static void cancel(Context context) {
        alarmManager(context).cancel(alarmIntent(context));
        preferences(context).edit().clear().apply();
        dismiss(context);
    }

    static void dismiss(Context context) {
        notificationManager(context).cancel(NOTIFICATION_ID);
        GoalAlarmActivity.closeIfOpen();
    }

    static void restore(Context context) {
        SharedPreferences preferences = preferences(context);
        long goalAt = preferences.getLong(GOAL_AT, 0L);
        // An overdue alarm is delivered immediately.
        if (goalAt > 0L && !preferences.getBoolean(FIRED, false)) schedule(context, goalAt);
    }

    static String title(Context context) {
        return preferences(context).getString(TITLE, "TyCitaj");
    }

    static String text(Context context) {
        return preferences(context).getString(TEXT, "");
    }

    static void fire(Context context) {
        SharedPreferences preferences = preferences(context);
        if (preferences.getLong(GOAL_AT, 0L) <= 0L || preferences.getBoolean(FIRED, false)) return;
        preferences.edit().putBoolean(FIRED, true).apply();
        // The countdown in the timer notification is over: show the time read instead.
        ReadingTimerNotification.restore(context);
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
        Intent alarmScreen = new Intent(context, GoalAlarmActivity.class);
        alarmScreen.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        PendingIntent fullScreenIntent = PendingIntent.getActivity(
            context,
            NOTIFICATION_ID + 1,
            alarmScreen,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        PendingIntent dismissIntent = PendingIntent.getBroadcast(
            context,
            NOTIFICATION_ID + 2,
            new Intent(context, ReadingGoalReceiver.class).setAction(ACTION_DISMISS),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, sound ? CHANNEL_SOUND : CHANNEL_QUIET)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title(context))
            .setContentText(text(context))
            .setContentIntent(contentIntent)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setAutoCancel(true)
            .setTimeoutAfter(RING_TIMEOUT)
            .addAction(0, "Vypnúť", dismissIntent)
            .addAction(0, "Otvoriť TyCitaj", contentIntent);
        // Android 14+ lets the user turn full-screen alerts off; then it is a heads-up notification with sound.
        if (canUseFullScreenIntent(context)) builder.setFullScreenIntent(fullScreenIntent, true);
        Notification notification = builder.build();
        // Rings until turned off or until the timeout, like an alarm clock.
        if (sound) notification.flags |= Notification.FLAG_INSISTENT;
        notificationManager(context).notify(NOTIFICATION_ID, notification);
    }

    static boolean canUseFullScreenIntent(Context context) {
        return Build.VERSION.SDK_INT < 34 || notificationManager(context).canUseFullScreenIntent();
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
        NotificationManager manager = notificationManager(context);
        for (String old : OLD_CHANNELS) manager.deleteNotificationChannel(old);
        NotificationChannel loud = new NotificationChannel(
            CHANNEL_SOUND,
            "Cieľ čítania",
            NotificationManager.IMPORTANCE_HIGH
        );
        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        // Alarm usage: it rings at alarm volume, also when the ringer is set to vibrate.
        loud.setSound(alarmSound, new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build());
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
            channel.setBypassDnd(false);
            manager.createNotificationChannel(channel);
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
