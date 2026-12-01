package eu.tyvymysli.tycitaj;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReadingGoalReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        ReadingGoalAlarm.fire(context);
    }
}
