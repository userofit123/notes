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
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * (R, Round B) What reaches Notes from outside the app: something shared to it from another app (text, a link, pictures,
 * files of text) and a tap on the home screen widget (New note, Today's note: NotesWidget). The page hears of each in
 * the "incoming" event. src/core/incoming.js.
 */
@CapacitorPlugin(name = "NotesShare")
public class NotesSharePlugin extends Plugin {
    static final String ACTION_NEW = "app.notes.android.NEW_NOTE", ACTION_TODAY = "app.notes.android.TODAY_NOTE";
    private static final int MAX_PICTURES = 10, MAX_TEXTS = 10, MAX_BYTES = 10_000_000, MAX_TEXT = 1_000_000;
    private static final long MAX_BOOK = 500L * 1024 * 1024;
    private FileCopies opened;
    private final Map<Integer, String> unread = new ConcurrentHashMap<>(); // the copies the page hasn't read yet
    private final AtomicInteger count = new AtomicInteger();

    @Override
    public void load() {
        opened = new FileCopies(new File(getContext().getCacheDir(), "opened"), MAX_BOOK, 2 * MAX_BOOK, 200L * 1024 * 1024);
        opened.clear();
        take(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        take(intent);
    }

    // To the page; what comes before the page listens waits for it. (On the thread the page's own calls run on, so
    // nothing falls between the page's asking and this.)
    private void tell(JSObject item) { getBridge().execute(() -> notifyListeners("incoming", item, true)); }

    // What the intent brings. A file is read on a thread of its own: it can be large, or still have to come from a
    // server, and the app's window waits for this one. The page hears "coming" first, then what came, with the same id.
    private void take(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        boolean view = Intent.ACTION_VIEW.equals(action);
        if (ACTION_NEW.equals(action) || ACTION_TODAY.equals(action)) {
            JSObject item = new JSObject();
            item.put("kind", ACTION_NEW.equals(action) ? "new" : "today");
            tell(item);
        } else if (view ? foreign(intent.getData()) : Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            Intent in = new Intent(intent);
            int id = count.incrementAndGet();
            new Thread(() -> {
                JSObject item;
                try { item = view || (Intent.ACTION_SEND.equals(action) && sentBook(in)) ? book(in, id) : shared(in, id); }
                catch (RuntimeException e) { item = failed(null, UNREADABLE); } // (another app's answer can be anything)
                if (item == null) return;
                item.put("id", id);
                tell(item);
            }, "notes-incoming").start();
        } else return;
        // handled once: a turn of the screen or a return to the app doesn't bring it again
        intent.setAction(Intent.ACTION_MAIN);
    }

    // (review) never Notes' own files (its file provider): only what another app shares
    private boolean foreign(Uri u) {
        if (u == null || !"content".equals(u.getScheme())) return false;
        // (a user's number can stand before the name: 0@the.name)
        String whose = u.getAuthority() == null ? "" : u.getAuthority().substring(u.getAuthority().lastIndexOf('@') + 1);
        return !whose.startsWith(getContext().getPackageName());
    }

    private void coming(int id, String name) {
        JSObject item = new JSObject();
        item.put("kind", "coming");
        item.put("id", id);
        if (name != null) item.put("name", name);
        tell(item);
    }

    private static final String UNREADABLE = "The file couldn't be read.";
    private static JSObject failed(String name, String why) {
        JSObject item = new JSObject();
        item.put("kind", "failed");
        if (name != null) item.put("name", name);
        item.put("why", why);
        return item;
    }

    // (R) "Open with" Notes, or a PDF or book shared to it: copied into the app's own cache, where the page
    // reads it (src/core/incoming.js); it becomes a note only when the person saves it
    private JSObject book(Intent in, int id) {
        Uri u = Intent.ACTION_VIEW.equals(in.getAction()) ? in.getData() : in.getParcelableExtra(Intent.EXTRA_STREAM);
        if (!foreign(u)) return null;
        String name = nameOf(u, "Book");
        coming(id, name);
        File f;
        try { f = copied(u, id); }
        catch (FileCopies.Refused e) { return failed(name, e.getMessage()); }
        catch (Exception e) { return failed(name, UNREADABLE); }
        String type = getContext().getContentResolver().getType(u);
        JSObject one = new JSObject();
        one.put("id", id); // (the page gives it back once it has read the file: taken)
        one.put("name", name);
        one.put("type", type == null ? "" : type);
        one.put("path", f.getAbsolutePath());
        JSArray files = new JSArray();
        files.put(one);
        JSObject item = new JSObject();
        item.put("kind", "open");
        item.put("files", files);
        return item;
    }

    private JSObject shared(Intent in, int id) {
        JSObject item = new JSObject();
        item.put("kind", "share");
        CharSequence text = in.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String subject = in.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text != null) item.put("text", text.length() > MAX_TEXT ? text.subSequence(0, MAX_TEXT).toString() : text.toString());
        if (subject != null) item.put("subject", subject.length() > 200 ? subject.substring(0, 200) : subject);
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(in.getAction())) {
            Uri one = in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (one != null) uris.add(one);
        } else {
            ArrayList<Uri> many = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) uris.addAll(many);
        }
        if (text == null && uris.isEmpty()) return null;
        if (!uris.isEmpty()) coming(id, null);
        JSArray pictures = new JSArray(), texts = new JSArray();
        int skipped = 0, left = MAX_TEXT; // (all files of text together)
        for (Uri u : uris) {
            if (!foreign(u)) { skipped++; continue; }
            String type = getContext().getContentResolver().getType(u);
            boolean picture = type != null && type.startsWith("image/");
            if (picture ? pictures.length() >= MAX_PICTURES : texts.length() >= MAX_TEXTS || !isText(type, in.getType())) { skipped++; continue; }
            byte[] data = read(u, picture ? MAX_BYTES : left);
            if (data == null) { skipped++; continue; }
            if (!picture) left -= data.length;
            JSObject p = new JSObject();
            p.put("type", type);
            p.put("name", nameOf(u, picture ? "picture" : ""));
            p.put("data", Base64.encodeToString(data, Base64.NO_WRAP));
            (picture ? pictures : texts).put(p);
        }
        item.put("pictures", pictures);
        item.put("texts", texts); // (the page reads their letters: src/core/incoming.js)
        item.put("skipped", skipped);
        return item;
    }

    // A file of text: its app says so, or doesn't know and it was shared as text
    private static boolean isText(String type, String sharedAs) {
        if (type == null || type.equals("application/octet-stream")) type = sharedAs;
        return type != null && type.startsWith("text/");
    }

    private byte[] read(Uri u, int most) {
        try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n, total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > most) return null;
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

    // The opened file, copied into the cache (FileCopies: its limits, and why not in words) until the page has read it
    private File copied(Uri u, int id) throws IOException {
        String key = id + " " + u;
        long size = sizeOf(u);
        File f = opened.get(key, 0, size > MAX_BOOK ? size : 0, () -> getContext().getContentResolver().openInputStream(u));
        unread.put(id, key);
        return f;
    }

    // The page has read the file of this id: its copy goes. (One never read goes when the app starts: load.)
    @PluginMethod
    public void taken(PluginCall call) {
        String key = unread.remove(call.getInt("id", 0));
        if (key != null) opened.drop(key);
        call.resolve();
    }

    // What its app says, or 0
    private long sizeOf(Uri u) {
        try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            return c != null && c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : 0;
        } catch (Exception e) { return 0; }
    }

    private String nameOf(Uri u, String fallback) {
        try (Cursor c = getContext().getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) { String s = c.getString(0); if (s != null) return s.length() > 120 ? s.substring(0, 120) : s; }
        } catch (Exception e) { /* no name */ }
        return fallback;
    }
}
