package eu.tyvymysli.tycitaj;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/** Home screen widget: the book being read and its progress. The page sends the data through the plugin. */
public class ReadingWidgetProvider extends AppWidgetProvider {
    private static final String PREFERENCES = "tycitaj_widget";

    static void save(Context context, String title, String line, int percent) {
        context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit()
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
        views.setProgressBar(R.id.widget_progress, 100, preferences.getInt("percent", 0), false);
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(
            R.id.widget_root,
            PendingIntent.getActivity(context, 7450, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
        );
        return views;
    }
}
