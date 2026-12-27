package app.notes.android;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/**
 * (R, Round B) What reaches Notes from outside the app: something shared to it from another app (text, a link, pictures)
 * and a tap on the home screen widget (New note, Today's note: NotesWidget). The app asks for what's waiting when it
 * starts (pending) and hears of anything that comes while it runs (the "incoming" event). src/core/incoming.js.
 */
@CapacitorPlugin(name = "NotesShare")
public class NotesSharePlugin extends Plugin {
    static final String ACTION_NEW = "app.notes.android.NEW_NOTE", ACTION_TODAY = "app.notes.android.TODAY_NOTE";
    private static final int MAX_PICTURES = 10, MAX_BYTES = 10_000_000, MAX_TEXT = 1_000_000;
    private JSObject waiting = null;

    @Override
    public void load() { take(getActivity().getIntent()); }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (take(intent) && waiting != null) { notifyListeners("incoming", waiting, true); waiting = null; }
    }

    @PluginMethod
    public void pending(PluginCall call) {
        JSObject out = new JSObject();
        out.put("item", waiting);
        waiting = null;
        call.resolve(out);
    }

    // What the intent brings, kept as waiting; false when it brings nothing for Notes
    private boolean take(Intent intent) {
        if (intent == null || intent.getAction() == null) return false;
        String action = intent.getAction();
        JSObject item = new JSObject();
        if (ACTION_NEW.equals(action) || ACTION_TODAY.equals(action)) {
            item.put("kind", ACTION_NEW.equals(action) ? "new" : "today");
        } else if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            item.put("kind", "share");
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (text != null) item.put("text", text.length() > MAX_TEXT ? text.subSequence(0, MAX_TEXT).toString() : text.toString());
            if (subject != null) item.put("subject", subject.length() > 200 ? subject.substring(0, 200) : subject);
            ArrayList<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND.equals(action)) {
                Uri one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (one != null) uris.add(one);
            } else {
                ArrayList<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (many != null) uris.addAll(many);
            }
            JSArray pictures = new JSArray();
            int skipped = 0;
            for (Uri u : uris) {
                if (pictures.length() >= MAX_PICTURES) { skipped++; continue; }
                // (review) never Notes' own files (its file provider): only what another app shares
                if (u.getAuthority() != null && u.getAuthority().startsWith(getContext().getPackageName())) { skipped++; continue; }
                if (!"content".equals(u.getScheme())) { skipped++; continue; }
                String type = getContext().getContentResolver().getType(u);
                if (type == null || !type.startsWith("image/")) { skipped++; continue; }
                byte[] data = read(u);
                if (data == null) { skipped++; continue; }
                JSObject p = new JSObject();
                p.put("type", type);
                p.put("name", nameOf(u));
                p.put("data", Base64.encodeToString(data, Base64.NO_WRAP));
                pictures.put(p);
            }
            item.put("pictures", pictures);
            item.put("skipped", skipped);
            if (text == null && pictures.length() == 0 && skipped == 0) return false;
        } else {
            return false;
        }
        // handled once: a turn of the screen or a return to the app doesn't bring it again
        intent.setAction(Intent.ACTION_MAIN);
        waiting = item;
        return true;
    }

    private byte[] read(Uri u) {
        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n, total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_BYTES) return null;
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private String nameOf(Uri u) {
        try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) { String s = c.getString(0); if (s != null) return s.length() > 120 ? s.substring(0, 120) : s; }
        } catch (Exception e) { /* no name */ }
        return "picture";
    }
}
