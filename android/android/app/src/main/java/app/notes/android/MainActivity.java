package app.notes.android;

import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Display;
import android.view.WindowManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NotesBarsPlugin.class);
        registerPlugin(NotesFilesPlugin.class);
        registerPlugin(NotesUpdaterPlugin.class);
        registerPlugin(NotesBiometricPlugin.class);
        registerPlugin(NotesSharePlugin.class);
        super.onCreate(savedInstanceState);
        homeNetworkOnly();
        fastestRefresh();
    }

    // Plain http reaches only the home network (LocalNet): anything else the app's window would load over plain http
    // (a server, a picture, a page) gets this answer instead and goes nowhere. The page says why (core/serverList.js).
    // https, and the app's own pages, go on as before.
    static final String REFUSED = "Notes on Android uses plain http only on the home network.";

    private void homeNetworkOnly() {
        final Bridge bridge = getBridge();
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                WebResourceResponse no = refuse(request);
                return no != null ? no : super.shouldInterceptRequest(view, request);
            }
        });
        // (what a page's service worker asks goes past the window: the same rule there, then Capacitor's own handling)
        final boolean local = bridge.getConfig().isResolveServiceWorkerRequests();
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                WebResourceResponse no = refuse(request);
                return no != null ? no : local ? bridge.getLocalServer().shouldInterceptRequest(request) : null;
            }
        });
    }

    private static WebResourceResponse refuse(WebResourceRequest request) {
        Uri u = request.getUrl();
        if (u == null || !LocalNet.refused(u.getScheme(), u.getHost())) return null;
        Log.w("Notes", "plain http refused: " + u.getHost());
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*"); // (so the page can read why)
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", headers,
                new ByteArrayInputStream(REFUSED.getBytes(StandardCharsets.UTF_8)));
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
