package eu.tyvymysli.tycitaj;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.lang.ref.WeakReference;

/**
 * Full-screen alarm for a reached reading goal, shown over the lock screen like a clock alarm.
 * "Vypnúť" stops the ringing; "Otvoriť TyCitaj" unlocks and opens the app.
 */
public class GoalAlarmActivity extends Activity {
    private static WeakReference<GoalAlarmActivity> current = new WeakReference<>(null);

    static void closeIfOpen() {
        GoalAlarmActivity activity = current.get();
        if (activity != null && !activity.isFinishing()) activity.finish();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = new WeakReference<>(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(buildView());
    }

    @Override
    protected void onDestroy() {
        if (current.get() == this) current = new WeakReference<>(null);
        super.onDestroy();
    }

    private View buildView() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(Color.rgb(31, 41, 35));
        int padding = dp(32);
        root.setPadding(padding, padding, padding, padding);

        TextView icon = new TextView(this);
        icon.setText("📖");
        icon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 56);
        icon.setGravity(Gravity.CENTER);
        root.addView(icon);

        TextView title = new TextView(this);
        title.setText(ReadingGoalAlarm.title(this));
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 28);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        title.setPadding(0, dp(20), 0, dp(8));
        root.addView(title);

        TextView text = new TextView(this);
        text.setText(ReadingGoalAlarm.text(this));
        text.setTextColor(Color.rgb(214, 224, 210));
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        text.setGravity(Gravity.CENTER);
        root.addView(text);

        Button stop = button("Vypnúť", Color.rgb(226, 238, 220), Color.rgb(31, 41, 35));
        stop.setOnClickListener((view) -> {
            ReadingGoalAlarm.dismiss(this);
            finish();
        });
        LinearLayout.LayoutParams stopParams = buttonParams();
        stopParams.topMargin = dp(48);
        root.addView(stop, stopParams);

        Button open = button("Otvoriť TyCitaj", Color.TRANSPARENT, Color.WHITE);
        open.setOnClickListener((view) -> openApp());
        LinearLayout.LayoutParams openParams = buttonParams();
        openParams.topMargin = dp(12);
        root.addView(open, openParams);
        return root;
    }

    private void openApp() {
        ReadingGoalAlarm.dismiss(this);
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (keyguard != null && keyguard.isKeyguardLocked()) {
            // The app opens once the user unlocks the phone.
            keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    startActivity(intent);
                    finish();
                }
            });
            return;
        }
        startActivity(intent);
        finish();
    }

    private Button button(String label, int background, int foreground) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        button.setTextColor(foreground);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(28));
        shape.setColor(background);
        shape.setStroke(dp(1), Color.rgb(226, 238, 220));
        button.setBackground(shape);
        return button;
    }

    private LinearLayout.LayoutParams buttonParams() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(56));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
