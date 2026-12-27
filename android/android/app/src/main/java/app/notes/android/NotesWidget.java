package app.notes.android;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/**
 * (R, Round B) The home screen widget: "New note" opens Notes on a new note, ready to type; "Today" opens today's note
 * (NotesSharePlugin hands either to the app).
 */
public class NotesWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.notes_widget);
            views.setOnClickPendingIntent(R.id.widget_new, open(context, NotesSharePlugin.ACTION_NEW, 1));
            views.setOnClickPendingIntent(R.id.widget_today, open(context, NotesSharePlugin.ACTION_TODAY, 2));
            manager.updateAppWidget(id, views);
        }
    }

    private static PendingIntent open(Context context, String action, int code) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(action);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
