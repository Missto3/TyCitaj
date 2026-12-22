package eu.tyvymysli.tycitaj;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Home screen widget: the book being read and its progress. The page sends the data through the plugin.
 * While a reading is on the timer the widget is in reading mode: a clock that runs by itself (or stands when paused).
 */
public class ReadingWidgetProvider extends AppWidgetProvider {
    private static final String PREFERENCES = "tycitaj_widget";

    private static final int DEFAULT_COLOR = 0xFF2F4434;
    private static final int DEFAULT_ACCENT = 0xFFE3C27A;

    // The page sends the colour of the book cover; a missing or broken value falls back to the app green.
    private static int parse(String value, int fallback) {
        try {
            return value == null || value.isEmpty() ? fallback : Color.parseColor(value);
        } catch (IllegalArgumentException error) {
            return fallback;
        }
    }

    static void save(Context context, String title, String line, int percent, String color, String accent,
                     String mode, long timerStart, long timerElapsed, String label, String action) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putInt("color", parse(color, DEFAULT_COLOR))
            .putInt("accent", parse(accent, DEFAULT_ACCENT))
            .putString("title", title)
            .putString("line", line)
            .putInt("percent", Math.max(0, Math.min(100, percent)))
            .putString("mode", mode == null ? "idle" : mode)
            .putLong("timerStart", timerStart)
            .putLong("timerElapsed", timerElapsed)
            .putString("label", label == null ? "" : label)
            .putString("action", action == null ? "" : action)
            .apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ReadingWidgetProvider.class));
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) manager.updateAppWidget(id, build(context));
    }

    private static RemoteViews build(Context context) {
        SharedPreferences preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_reading);
        views.setTextViewText(R.id.widget_title, preferences.getString("title", "TyCitaj"));
        views.setTextViewText(R.id.widget_line, preferences.getString("line", "Otvor appku a vyber si knihu"));
        int percent = preferences.getInt("percent", 0);
        views.setProgressBar(R.id.widget_progress, 100, percent, false);
        views.setTextViewText(R.id.widget_percent, percent > 0 ? percent + " %" : "");
        // Background in the book colour: the rounded shape is tinted, so the corners stay round.
        int accent = preferences.getInt("accent", DEFAULT_ACCENT);
        views.setInt(R.id.widget_background, "setColorFilter", preferences.getInt("color", DEFAULT_COLOR));
        views.setTextColor(R.id.widget_label, accent);
        views.setTextColor(R.id.widget_percent, accent);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColorStateList(R.id.widget_progress, "setProgressTintList", ColorStateList.valueOf(accent));
        }
        // Reading mode. The clock counts from the moment the reading started, so it stays right after a restart of the phone.
        String mode = preferences.getString("mode", "idle");
        boolean running = "running".equals(mode);
        boolean timed = running || "paused".equals(mode);
        String label = preferences.getString("label", "");
        String action = preferences.getString("action", "");
        if (!label.isEmpty()) views.setTextViewText(R.id.widget_label, label);
        if (!action.isEmpty()) views.setTextViewText(R.id.widget_action, action);
        views.setViewVisibility(R.id.widget_timer, timed ? View.VISIBLE : View.GONE);
        views.setInt(R.id.widget_title, "setMaxLines", timed ? 1 : 2);
        if (timed) {
            long passed = running
                ? Math.max(0L, System.currentTimeMillis() - preferences.getLong("timerStart", System.currentTimeMillis()))
                : preferences.getLong("timerElapsed", 0L) * 1000L;
            views.setChronometer(R.id.widget_timer, SystemClock.elapsedRealtime() - passed, null, running);
            views.setTextColor(R.id.widget_timer, accent);
        }
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(
            R.id.widget_root,
            PendingIntent.getActivity(context, 7450, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );
        return views;
    }
}
