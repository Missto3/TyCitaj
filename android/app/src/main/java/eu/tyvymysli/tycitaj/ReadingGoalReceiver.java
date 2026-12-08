package eu.tyvymysli.tycitaj;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReadingGoalReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        // "Vypnúť" in the goal notification stops the ringing; otherwise the scheduled alarm fires.
        if (intent != null && ReadingGoalAlarm.ACTION_DISMISS.equals(intent.getAction())) {
            ReadingGoalAlarm.dismiss(context);
            return;
        }
        ReadingGoalAlarm.fire(context);
    }
}
