package eu.tyvymysli.tycitaj;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class LoanReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        LoanReminders.fire(context);
    }
}
