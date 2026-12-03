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
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Reminds the reader the day before a borrowed or lent book is due, even when the app is closed.
 * The page sends the full list of reminders; one alarm always points at the nearest one.
 */
final class LoanReminders {
    private static final String CHANNEL_ID = "loan_reminder";
    private static final String PREFERENCES = "tycitaj_loan_reminders";
    private static final String LIST = "list";
    private static final String SHOWN = "shown";
    private static final int ALARM_REQUEST_CODE = 7440;
    private static final int NOTIFICATION_BASE = 7500;

    private LoanReminders() {}

    /** Replaces the stored reminders. Reminders whose time has already passed are not announced: the open app shows them itself. */
    static void sync(Context context, JSONArray reminders) {
        SharedPreferences preferences = preferences(context);
        Set<String> oldShown = preferences.getStringSet(SHOWN, new HashSet<>());
        Set<String> shown = new HashSet<>();
        long now = System.currentTimeMillis();
        for (int index = 0; index < reminders.length(); index++) {
            JSONObject reminder = reminders.optJSONObject(index);
            if (reminder == null) continue;
            String key = reminder.optString("key", "");
            if (key.isEmpty()) continue;
            if (oldShown.contains(key) || reminder.optLong("at", 0L) <= now) shown.add(key);
        }
        preferences.edit()
            .putString(LIST, reminders.toString())
            .putStringSet(SHOWN, shown)
            .apply();
        scheduleNext(context);
    }

    /** Called by the alarm: announces every reminder that is due and points the alarm at the next one. */
    static void fire(Context context) {
        SharedPreferences preferences = preferences(context);
        Set<String> shown = new HashSet<>(preferences.getStringSet(SHOWN, new HashSet<>()));
        JSONArray reminders = list(preferences);
        long now = System.currentTimeMillis();
        boolean allowed = ReadingTimerNotification.hasPermission(context);
        for (int index = 0; index < reminders.length(); index++) {
            JSONObject reminder = reminders.optJSONObject(index);
            if (reminder == null) continue;
            String key = reminder.optString("key", "");
            if (key.isEmpty() || shown.contains(key) || reminder.optLong("at", 0L) > now) continue;
            shown.add(key);
            if (allowed) notify(context, key, reminder.optString("title", "TyCitaj"), reminder.optString("text", ""));
        }
        preferences.edit().putStringSet(SHOWN, shown).apply();
        scheduleNext(context);
    }

    /** After a reboot or an app update: a missed reminder is delivered now, the rest are scheduled again. */
    static void restore(Context context) {
        fire(context);
    }

    private static void scheduleNext(Context context) {
        SharedPreferences preferences = preferences(context);
        Set<String> shown = preferences.getStringSet(SHOWN, new HashSet<>());
        JSONArray reminders = list(preferences);
        long next = 0L;
        for (int index = 0; index < reminders.length(); index++) {
            JSONObject reminder = reminders.optJSONObject(index);
            if (reminder == null || shown.contains(reminder.optString("key", ""))) continue;
            long at = reminder.optLong("at", 0L);
            if (at > 0L && (next == 0L || at < next)) next = at;
        }
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        PendingIntent intent = alarmIntent(context);
        if (next == 0L) {
            manager.cancel(intent);
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent);
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent);
        }
    }

    private static void notify(Context context, String key, String title, String text) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Vrátenie kníh", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Pripomienka deň pred termínom vrátenia požičanej knihy.");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);

        int id = NOTIFICATION_BASE + (key.hashCode() & 0xFFFF);
        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            id,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(contentIntent)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .build();
        try {
            manager.notify(id, notification);
        } catch (SecurityException ignored) {
            // The permission was withdrawn between the check and the call.
        }
    }

    private static JSONArray list(SharedPreferences preferences) {
        try {
            return new JSONArray(preferences.getString(LIST, "[]"));
        } catch (JSONException error) {
            return new JSONArray();
        }
    }

    private static PendingIntent alarmIntent(Context context) {
        return PendingIntent.getBroadcast(
            context,
            ALARM_REQUEST_CODE,
            new Intent(context, LoanReminderReceiver.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
