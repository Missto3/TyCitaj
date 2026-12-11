package eu.tyvymysli.tycitaj;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** "Pozastaviť" and "Pokračovať" in the timer notification work in the background, even on the lock screen. */
public class ReadingTimerActionReceiver extends BroadcastReceiver {
    static final String ACTION_PAUSE = "eu.tyvymysli.tycitaj.TIMER_PAUSE";
    static final String ACTION_RESUME = "eu.tyvymysli.tycitaj.TIMER_RESUME";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_PAUSE.equals(action)) {
            ReadingTimerNotification.pause(context);
        } else if (ACTION_RESUME.equals(action)) {
            ReadingTimerNotification.resume(context);
        }
    }
}
