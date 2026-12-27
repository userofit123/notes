package app.notes.android;

import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NotesBarsPlugin.class);
        registerPlugin(NotesFilesPlugin.class);
        registerPlugin(NotesUpdaterPlugin.class);
        registerPlugin(NotesBiometricPlugin.class);
        registerPlugin(NotesSharePlugin.class);
        super.onCreate(savedInstanceState);
        fastestRefresh();
    }

    // Ask for the screen's fastest refresh rate at its current size: some phones keep an app at 60 Hz unless it asks.
    // The phone may still lower it to save power.
    private void fastestRefresh() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode now = display.getMode(), best = now;
        for (Display.Mode m : display.getSupportedModes()) {
            if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight()
                    && m.getRefreshRate() > best.getRefreshRate()) best = m;
        }
        if (best == now) return;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.preferredDisplayModeId = best.getModeId();
        getWindow().setAttributes(lp);
    }
}
