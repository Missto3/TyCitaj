package eu.tyvymysli.tycitaj;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class ReadingTimerBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            ReadingTimerNotification.restoreAfterBoot(context);
        }
    }
}
