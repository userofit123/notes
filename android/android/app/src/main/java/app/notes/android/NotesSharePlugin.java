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
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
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
    private static final long MAX_BOOK = 500L * 1024 * 1024;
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
        } else if (Intent.ACTION_VIEW.equals(action) || (Intent.ACTION_SEND.equals(action) && sentBook(intent))) {
            // (R) "Open with" Notes, or a PDF or book shared to it: copied into the app's own cache, where the page
            // reads it (src/core/incoming.js); it becomes a note only when the person saves it
            Uri u = Intent.ACTION_VIEW.equals(action) ? intent.getData() : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u == null || !"content".equals(u.getScheme())) return false;
            if (u.getAuthority() != null && u.getAuthority().startsWith(getContext().getPackageName())) return false;
            String type = getContext().getContentResolver().getType(u);
            String name = nameOf(u, "Book");
            File f = copyToCache(u, name);
            if (f == null) return false;
            JSObject one = new JSObject();
            one.put("name", name);
            one.put("type", type == null ? "" : type);
            one.put("path", f.getAbsolutePath());
            JSArray files = new JSArray();
            files.put(one);
            item.put("kind", "open");
            item.put("files", files);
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
                p.put("name", nameOf(u, "picture"));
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

    private static boolean isBook(String type) {
        if (type == null) return false;
        return type.equals("application/pdf") || type.equals("application/epub+zip") || type.contains("mobipocket") || type.contains("amazon")
            || type.contains("fictionbook") || type.contains("comicbook") || type.equals("application/x-cbz") || type.equals("application/x-cbr") || type.equals("application/x-cb7")
            || type.contains("palm") || type.equals("application/x-xtc") || type.equals("application/x-xtch") || type.equals("application/x-htmlz") || type.equals("application/x-txtz");
    }
    // (review) a book shared as a plain file or a zip (an XTC from a file manager comes as application/octet-stream): taken
    // when its name says it's a book; the page reads its first bytes to be sure (src/lib/books.js)
    private static final java.util.regex.Pattern BOOK_NAME = java.util.regex.Pattern.compile(
        "(?i).*\\.(pdf|epub|mobi|prc|pdb|azw|azw3|kf8|fb2|fb2\\.zip|fbz|cbz|cbr|cb7|xtc|xtch|htmlz|txtz)$");
    private boolean sentBook(Intent intent) {
        String type = intent.getType();
        if (isBook(type)) return true;
        if (type == null || !(type.equals("application/octet-stream") || type.equals("application/zip") || type.equals("application/x-zip-compressed") || type.equals("chemical/x-pdb"))) return false;
        Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return u != null && BOOK_NAME.matcher(nameOf(u, "")).matches();
    }

    // The opened file, streamed into the cache (only the last one is kept there); null when it can't be read or is
    // larger than a book may be
    private File copyToCache(Uri u, String name) {
        File dir = new File(getContext().getCacheDir(), "opened");
        if (dir.exists()) { File[] old = dir.listFiles(); if (old != null) for (File o : old) o.delete(); }
        if (!dir.exists() && !dir.mkdirs()) return null;
        String safe = name.replaceAll("[^A-Za-z0-9._ -]", "_");
        if (safe.isEmpty() || safe.startsWith(".")) safe = "book" + safe;
        File out = new File(dir, safe);
        try (InputStream in = getContext().getContentResolver().openInputStream(u); OutputStream o = new FileOutputStream(out)) {
            if (in == null) return null;
            byte[] buf = new byte[262144];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_BOOK) { o.close(); out.delete(); return null; }
                o.write(buf, 0, n);
            }
            return out;
        } catch (Exception e) {
            out.delete();
            return null;
        }
    }

    private String nameOf(Uri u, String fallback) {
        try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) { String s = c.getString(0); if (s != null) return s.length() > 120 ? s.substring(0, 120) : s; }
        } catch (Exception e) { /* no name */ }
        return fallback;
    }
}
