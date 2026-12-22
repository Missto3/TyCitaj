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
import android.os.Bundle;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Home screen widget: the book being read and its progress. The page sends the data through the plugin.
 * While a reading is on the timer the widget is in reading mode: a clock that runs by itself (or stands when paused).
 * The widget fits itself to its size on the home screen: on a narrow or low one the texts get smaller, a long line
 * wraps and the parts that matter least are left out, so that nothing is ever cut off.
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
        for (int id : ids) manager.updateAppWidget(id, build(context, manager.getAppWidgetOptions(id)));
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) manager.updateAppWidget(id, build(context, manager.getAppWidgetOptions(id)));
    }

    // The widget was resized on the home screen: it is laid out again for the new size.
    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        manager.updateAppWidget(appWidgetId, build(context, newOptions));
    }

    private static int dp(Context context, int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    private static RemoteViews build(Context context, Bundle options) {
        // Size in dp as the launcher reports it for an upright phone; a launcher that reports nothing gets the full layout.
        int width = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int height = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        if (width <= 0) width = 250;
        if (height <= 0) height = 250;
        boolean narrow = width < 200;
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
        // What fits. Heights in dp, counted generously: first what must always be seen (label with the percentage,
        // one line of the title, the clock, one line of text, the progress bar), then the extras by importance.
        int padding = narrow ? 12 : 16;
        int titleSize = narrow ? 16 : 20;
        int timerSize = narrow ? 20 : 24;
        int titleLine = titleSize + 7;
        int needed = 2 * padding + 18 + titleLine + 22 + 16;
        // A widget two rows high has no room for the clock on a line of its own (it was cut there): the clock then
        // stands at the right end of the title's line, where there is room.
        boolean sideTimer = timed && needed + timerSize + 8 > height;
        if (timed && !sideTimer) needed += timerSize + 8;
        if (needed > height) {
            padding = 8;
            needed -= narrow ? 8 : 16;
        }
        // Still too low: the line of text goes, the title, the clock and the progress bar stay.
        boolean showLine = needed <= height;
        if (!showLine) needed -= 22;
        if (sideTimer) {
            timerSize = narrow ? 16 : 22;
            if (narrow) titleSize = 15;
        }
        views.setViewVisibility(R.id.widget_timer, timed && !sideTimer ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_timer_side, sideTimer ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_line, showLine ? View.VISIBLE : View.GONE);
        int room = height - needed;
        boolean secondTitleLine = !timed && room >= titleLine;
        if (secondTitleLine) room -= titleLine;
        boolean secondTextLine = narrow && showLine && room >= 17;
        if (secondTextLine) room -= 17;
        boolean showAction = room >= 44;
        if (showAction) room -= 44;
        boolean thirdTitleLine = narrow && secondTitleLine && room >= titleLine;
        views.setViewPadding(R.id.widget_content, dp(context, padding + 2), dp(context, padding), dp(context, padding + 2), dp(context, padding));
        views.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, titleSize);
        views.setTextViewTextSize(R.id.widget_timer, TypedValue.COMPLEX_UNIT_SP, timerSize);
        views.setTextViewTextSize(R.id.widget_timer_side, TypedValue.COMPLEX_UNIT_SP, timerSize);
        views.setInt(R.id.widget_title, "setMaxLines", thirdTitleLine ? 3 : secondTitleLine ? 2 : 1);
        views.setInt(R.id.widget_line, "setMaxLines", secondTextLine ? 2 : 1);
        views.setViewVisibility(R.id.widget_action, showAction ? View.VISIBLE : View.GONE);
        if (timed) {
            long passed = running
                ? Math.max(0L, System.currentTimeMillis() - preferences.getLong("timerStart", System.currentTimeMillis()))
                : preferences.getLong("timerElapsed", 0L) * 1000L;
            int clock = sideTimer ? R.id.widget_timer_side : R.id.widget_timer;
            views.setChronometer(clock, SystemClock.elapsedRealtime() - passed, null, running);
            views.setTextColor(clock, accent);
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
