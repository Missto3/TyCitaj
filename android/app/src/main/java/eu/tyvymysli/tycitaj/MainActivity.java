package eu.tyvymysli.tycitaj;

import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static boolean visible = false;

    static boolean isVisible() {
        return visible;
    }

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
        ReadingGoalAlarm.dismiss(this);
    }

    @Override
    public void onPause() {
        visible = false;
        super.onPause();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TyCitajTimerPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, windowInsets) -> {
            Insets statusBarInsets = windowInsets.getInsets(WindowInsetsCompat.Type.statusBars());
            view.setPadding(view.getPaddingLeft(), statusBarInsets.top, view.getPaddingRight(), view.getPaddingBottom());
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(content);
    }
}
