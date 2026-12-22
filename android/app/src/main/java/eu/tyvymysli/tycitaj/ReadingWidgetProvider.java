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
import android.widget.RemoteViews;

/** Home screen widget: the book being read and its progress. The page sends the data through the plugin. */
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

    static void save(Context context, String title, String line, int percent, String color, String accent) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
            .putInt("color", parse(color, DEFAULT_COLOR))
            .putInt("accent", parse(accent, DEFAULT_ACCENT))
            .putString("title", title)
            .putString("line", line)
            .putInt("percent", Math.max(0, Math.min(100, percent)))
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
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(
            R.id.widget_root,
            PendingIntent.getActivity(context, 7450, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );
        return views;
    }
}
