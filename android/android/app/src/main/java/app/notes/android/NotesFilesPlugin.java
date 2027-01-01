package app.notes.android;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Files on the phone (src/core/linked.js, src/lib/saveFile.js), always through Android's own pickers, so Notes only
 * ever sees what the person chose: a file the page made, saved where they pick; files they pick, to add as notes or
 * to link; and a folder they pick, whose files Notes may then list, read and save back. Android keeps the permission
 * for picked files and folders, so a linked note still opens after a restart.
 */
@CapacitorPlugin(name = "NotesFiles")
public class NotesFilesPlugin extends Plugin {
    private static final int MAX = 30_000_000;
    // the files a linked or imported folder lists: documents, and (R) books, the same kinds as the desktop app
    // (desktop/files-allowed.js FILE_EXT and BOOK_EXT; zipped FictionBook ends in .zip, so it's named in full)
    private static final String SHOW = "(?i).*(\\.(md|markdown|mdown|mkd|txt|text|log|csv|json|xml|ya?ml|ini|html?|xhtml|docx|odt|rtf|pdf|doc)"
        + "|\\.(epub|mobi|prc|pdb|azw3?|kf8|fb2|fbz|cbz|cbr|cb7|xtch?|htmlz|txtz|kfx|kpf|azw8|lit|lrf|lrx|chm|snb|tcr|djvu?)|\\.fb2\\.zip)$";

    // { name, text, mime } → { saved: true } or { saved: false } when the person backed out
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name", "notes.txt").replaceAll("[\\\\/:*?\"<>|]", "_");
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/octet-stream")).putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saved");
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { call.resolve(new JSObject().put("saved", false)); return; }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new java.io.IOException("no stream");
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve(new JSObject().put("saved", true));
        } catch (Exception e) {
            call.reject("Couldn't save the file.");
        }
    }

    // A file of any size, a piece at a time (src/lib/saveFile.js): saveStart { name, mime } → { id } (none: the person
    // backed out), savePiece { id, base64 } for each piece in turn, saveEnd { id, failed }. One that failed half way is
    // taken away again, so no part of a file is ever left looking like a whole one.
    private final java.util.Map<String, OutputStream> saves = new java.util.concurrent.ConcurrentHashMap<>();

    @PluginMethod
    public void saveStart(PluginCall call) {
        String name = call.getString("name", "notes").replaceAll("[\\\\/:*?\"<>|]", "_");
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/octet-stream")).putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saveStarted");
    }

    @ActivityCallback
    private void saveStarted(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { call.resolve(new JSObject()); return; }
        try {
            OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (out == null) throw new java.io.IOException("no stream");
            saves.put(uri.toString(), out);
            call.resolve(new JSObject().put("id", uri.toString()));
        } catch (Exception e) { call.reject("Couldn't save the file."); }
    }

    @PluginMethod
    public void savePiece(PluginCall call) {
        try {
            saves.get(call.getString("id")).write(Base64.decode(call.getString("base64", ""), Base64.NO_WRAP));
            call.resolve();
        } catch (Exception e) { call.reject("Couldn't save the file."); }
    }

    @PluginMethod
    public void saveEnd(PluginCall call) {
        String id = call.getString("id", "");
        boolean failed = Boolean.TRUE.equals(call.getBoolean("failed", false));
        try (OutputStream out = saves.remove(id)) { if (out != null) out.flush(); } catch (Exception e) { failed = true; }
        if (!failed) { call.resolve(); return; }
        try { DocumentsContract.deleteDocument(getContext().getContentResolver(), Uri.parse(id)); } catch (Exception e) { /* not one that can be taken away */ }
        call.reject("Couldn't save the file.");
    }

    // { folder: false } → files the person picks: [{ uri, name, size, mtime, kept }]; { folder: true } → [{ uri, name, dir: true, kept }]
    // kept: "rw" Android lets Notes read and save the file after a restart, "r" read only, "" this session only.
    // (R) Files are picked in the same picker as Import files (ACTION_GET_CONTENT: Android's Files, with "Browse files in
    // other apps"). Android keeps a file picked there for Notes only from some of its lists (Recent, Documents…): one
    // picked from Downloads or a folder on the phone it lets Notes read just this once. So for such a file Android's
    // document picker opens again right at it, with a note to tap it once more, and that pick is kept. A file from
    // another app is kept as far as that app allows (often read only). A folder can only be picked in Android's folder
    // picker (ACTION_OPEN_DOCUMENT_TREE): no other picker gives a folder (e2e/android-picker-probe.cjs).
    // (probe) mode "open": Android's document picker; initial: a URI to start at.
    @PluginMethod
    public void pick(PluginCall call) {
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        boolean open = "open".equals(call.getString("mode", "get"));
        Intent i = folder ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            : new Intent(open ? Intent.ACTION_OPEN_DOCUMENT : Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        String initial = call.getString("initial");
        if (initial != null && android.os.Build.VERSION.SDK_INT >= 26) i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(initial));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "picked");
    }

    private static java.util.List<Uri> urisOf(Intent data) {
        java.util.List<Uri> uris = new java.util.ArrayList<>();
        if (data == null) return uris;
        if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
        else if (data.getData() != null) uris.add(data.getData());
        return uris;
    }

    // the files picked first (kept) and the ones to pick once more (again), while Android's document picker is open
    private JSArray firstKept;
    private JSArray again;

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray out = new JSArray();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) { call.resolve(new JSObject().put("items", out)); return; }
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        boolean link = Boolean.TRUE.equals(call.getBoolean("link", false));
        JSArray retry = new JSArray();
        Uri first = null;
        for (Uri u : urisOf(result.getData())) {
            String kept = keepHow(u);
            try {
                if (folder) {
                    Uri d = DocumentsContract.buildDocumentUriUsingTree(u, DocumentsContract.getTreeDocumentId(u));
                    JSObject o = describe(d);
                    o.put("uri", u.toString()); o.put("dir", true); o.put("kept", kept);
                    out.put(o);
                } else if (link && !"rw".equals(kept) && DocumentsContract.isDocumentUri(getContext(), u)) {
                    retry.put(describe(u).put("kept", kept));
                    if (first == null) first = u;
                } else out.put(describe(u).put("kept", kept));
            } catch (Exception e) { /* left out */ }
        }
        if (first == null) { call.resolve(new JSObject().put("items", out)); return; }
        // Android's document picker, right at the file, to tap it once more: that pick Android keeps for Notes
        firstKept = out; again = retry;
        String name = retry.length() == 1 ? retry.optJSONObject(0).optString("name", "the file") : null;
        android.widget.Toast.makeText(getContext(), name != null ? "Tap “" + name + "” once more so Notes can keep it linked" : "Tap the " + retry.length() + " files once more so Notes can keep them linked", android.widget.Toast.LENGTH_LONG).show();
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, retry.length() > 1);
        if (android.os.Build.VERSION.SDK_INT >= 26) i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, first);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "pickedAgain");
    }

    @ActivityCallback
    private void pickedAgain(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray out = firstKept != null ? firstKept : new JSArray();
        JSArray dropped = new JSArray();
        java.util.Set<String> got = new java.util.HashSet<>();
        if (result.getResultCode() == Activity.RESULT_OK) for (Uri u : urisOf(result.getData())) {
            String kept = keepHow(u);
            JSObject o = describe(u).put("kept", kept);
            got.add(o.optString("name"));
            out.put(o);
        }
        // the files not picked again stay out: Notes couldn't have kept them (said in the app)
        if (again != null) for (int k = 0; k < again.length(); k++) { String n = again.optJSONObject(k).optString("name"); if (!got.contains(n)) dropped.put(n); }
        firstKept = null; again = null;
        call.resolve(new JSObject().put("items", out).put("dropped", dropped));
    }

    // "rw": Android keeps reading and saving after a restart; "r": reading only; "": this session only
    private String keepHow(Uri u) {
        try { getContext().getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION); return "rw"; }
        catch (Exception e) {
            try { getContext().getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); return "r"; } catch (Exception ignored) { return ""; /* this session only */ }
        }
    }

    private JSObject describe(Uri u) {
        JSObject o = new JSObject();
        o.put("uri", u.toString());
        try (Cursor c = getContext().getContentResolver().query(u, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME), s = c.getColumnIndex(OpenableColumns.SIZE), m = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED);
                if (n >= 0) o.put("name", c.getString(n));
                if (s >= 0 && !c.isNull(s)) o.put("size", c.getLong(s));
                if (m >= 0 && !c.isNull(m)) o.put("mtime", c.getLong(m));
            }
        } catch (Exception e) { /* what's known */ }
        return o;
    }

    // { uri: a picked folder (tree), doc: a folder inside it, or none for the folder itself } → { items: [{ uri, doc, name, dir, size, mtime }] }
    @PluginMethod
    public void list(PluginCall call) {
        try {
            Uri tree = Uri.parse(call.getString("uri"));
            String doc = call.getString("doc", DocumentsContract.getTreeDocumentId(tree));
            Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, doc);
            JSArray out = new JSArray();
            String[] cols = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_LAST_MODIFIED };
            try (Cursor c = getContext().getContentResolver().query(kids, cols, null, null, null)) {
                while (c != null && c.moveToNext() && out.length() < 2000) {
                    String id = c.getString(0), name = c.getString(1), mime = c.getString(2);
                    if (name == null || name.startsWith(".")) continue;
                    boolean dir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                    if (!dir && !name.matches(SHOW)) continue;
                    JSObject o = new JSObject();
                    o.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    o.put("doc", id); o.put("name", name); o.put("dir", dir);
                    if (!dir) { o.put("size", c.getLong(3)); o.put("mtime", c.getLong(4)); }
                    out.put(o);
                }
            }
            call.resolve(new JSObject().put("items", out));
        } catch (Exception e) { call.reject("Couldn't open the folder."); }
    }

    // { uri } → { base64, mtime, size, name }
    // (R) { uri, offset, length } → the same, with only that part of the file (a book, read in pieces: src/core/linked.js
    // bookFrom); length 0 gives only its size and when it changed. copied: true when it's read from a copy
    @PluginMethod
    public void read(PluginCall call) {
        if (call.getData().has("offset")) { readPart(call); return; }
        try {
            Uri u = Uri.parse(call.getString("uri"));
            JSObject o = describe(u);
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            try (InputStream in = getContext().getContentResolver().openInputStream(u)) {
                if (in == null) throw new java.io.IOException("no stream");
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) { bo.write(buf, 0, n); if (bo.size() > MAX) { call.reject("It's larger than 30 MB."); return; } }
            }
            o.put("base64", Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP));
            call.resolve(o);
        } catch (Exception e) { call.reject(UNREAD); }
    }

    private static final long BOOK_MAX = 500L * 1024 * 1024;
    private static final int PART_MAX = 8 * 1024 * 1024;
    private static final String UNREAD = "Couldn't read the file. If it's on a server, check the connection. It may also have moved, or Notes may no longer be allowed to open it.";
    // (R) files that can't be read in pieces where they are (one on a server, shown by another app): read from a copy.
    // Away from the plugins' own thread, as getting one can take minutes and everything else would wait for it.
    private final java.util.concurrent.ExecutorService readers = java.util.concurrent.Executors.newCachedThreadPool();
    private final java.util.Set<String> copied = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private FileCopies copies;

    @Override
    public void load() {
        copies = new FileCopies(new java.io.File(getContext().getCacheDir(), "linked"), BOOK_MAX, 2 * BOOK_MAX, 200L * 1024 * 1024);
        readers.execute(copies::tidy);
    }

    // { uris: [...] } or { all: true }: copies that are no longer needed (src/core/fileCopies.js)
    @PluginMethod
    public void dropCopies(PluginCall call) {
        readers.execute(() -> {
            if (Boolean.TRUE.equals(call.getBoolean("all", false))) copies.clear();
            org.json.JSONArray uris = call.getData().optJSONArray("uris");
            for (int k = 0; uris != null && k < uris.length(); k++) copies.drop(uris.optString(k));
            call.resolve();
        });
    }

    private void readPart(PluginCall call) { readers.execute(() -> readPartNow(call)); }

    private void readPartNow(PluginCall call) {
        try {
            String key = call.getString("uri");
            Uri u = Uri.parse(key);
            // (Capacitor's getLong gives its default for a number that fits an int, so every piece came from the start
            // of the file: read as JSON numbers, whatever their size)
            long from = Math.max(0, call.getData().optLong("offset", 0L)), want = Math.max(0, call.getData().optLong("length", 0L));
            java.io.File copy = want > 0 && copied.contains(key) ? copies.have(key) : null; // (a book being read: its app isn't asked again)
            JSObject o = copy != null ? new JSObject() : describe(u);
            long size = -1;
            if (copy == null) {
                if (!copied.contains(key)) size = sizeInPlace(u, o.optLong("size", -1), want == 0);
                if (size > BOOK_MAX) { call.reject("It's larger than 500 MB."); return; }
                if (size < 0) {
                    try { copy = copies.get(key, o.optLong("mtime", 0), o.optLong("size", 0), () -> getContext().getContentResolver().openInputStream(u)); }
                    catch (SecurityException e) { copies.drop(key); throw e; } // (no longer allowed: the copy goes too)
                    copied.add(key);
                }
            }
            if (copy != null) { size = copy.length(); o.put("copied", true); }
            o.put("size", size);
            long offset = Math.min(size, from);
            long length = Math.min(size - offset, want);
            if (length > PART_MAX) { call.reject("Too much at once."); return; }
            byte[] out = new byte[(int) length];
            if (length > 0) {
                if (copy != null) { try (java.io.FileInputStream in = new java.io.FileInputStream(copy)) { fill(in, out, offset); } }
                else try (android.os.ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(u, "r")) {
                    if (pfd == null) throw new java.io.IOException("no file");
                    try (java.io.FileInputStream in = new java.io.FileInputStream(pfd.getFileDescriptor())) { fill(in, out, offset); }
                }
            }
            o.put("base64", Base64.encodeToString(out, Base64.NO_WRAP));
            call.resolve(o);
        } catch (FileCopies.Refused e) { call.reject(e.getMessage()); }
        catch (Exception e) { call.reject(UNREAD); }
    }

    private static void fill(java.io.FileInputStream in, byte[] out, long at) throws java.io.IOException {
        java.nio.ByteBuffer b = java.nio.ByteBuffer.wrap(out);
        while (b.hasRemaining()) { int r = in.getChannel().read(b, at); if (r <= 0) throw new java.io.IOException("cut short"); at += r; }
    }

    // How big a file is, when it can be read in pieces where it is; else -1. said: what its app says, which some do for
    // files they only hand over from start to end. tryIt: its last byte is read, to know.
    private long sizeInPlace(Uri u, long said, boolean tryIt) {
        try {
            long size = said;
            if (size <= 0) {
                try (android.content.res.AssetFileDescriptor fd = getContext().getContentResolver().openAssetFileDescriptor(u, "r")) { size = fd != null ? fd.getLength() : -1; }
            }
            if (size > 0 && size <= BOOK_MAX && tryIt) {
                try (android.os.ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(u, "r")) {
                    if (pfd == null) return -1;
                    try (java.io.FileInputStream in = new java.io.FileInputStream(pfd.getFileDescriptor())) { fill(in, new byte[1], size - 1); }
                }
            }
            return size;
        } catch (Exception e) { return -1; }
    }

    // { uri, base64, mtime } → { ok, mtime } or { ok: false, error: "changed" } when it changed since it was read
    @PluginMethod
    public void write(PluginCall call) {
        try {
            Uri u = Uri.parse(call.getString("uri"));
            Long was = call.getLong("mtime");
            Object now = describe(u).opt("mtime");
            if (was != null && was > 0 && now instanceof Long && Math.abs((Long) now - was) > 1) { call.resolve(new JSObject().put("ok", false).put("error", "changed").put("mtime", now)); return; }
            try (OutputStream out = getContext().getContentResolver().openOutputStream(u, "wt")) {
                if (out == null) throw new java.io.IOException("no stream");
                out.write(Base64.decode(call.getString("base64", ""), Base64.NO_WRAP));
            }
            JSObject r = describe(u);
            r.put("ok", true);
            call.resolve(r);
        } catch (Exception e) { call.resolve(new JSObject().put("ok", false).put("error", "Couldn't save the file.")); }
    }
}
