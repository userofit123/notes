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
    private static final String SHOW = "(?i).*\\.(md|markdown|mdown|mkd|txt|text|log|csv|json|xml|ya?ml|ini|html?|xhtml|docx|odt|rtf|pdf|doc)$";

    // { name, text | base64, mime } → { saved: true } or { saved: false } when the person backed out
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
            String b64 = call.getString("base64");
            out.write(b64 != null ? Base64.decode(b64, Base64.NO_WRAP) : call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve(new JSObject().put("saved", true));
        } catch (Exception e) {
            call.reject("Couldn't save the file.");
        }
    }

    // { folder: false } → files the person picks: [{ uri, name, size, mtime }]; { folder: true } → [{ uri, name, dir: true }]
    // (probe) mode: "get" (ACTION_GET_CONTENT, as Import files) or "open" (ACTION_OPEN_DOCUMENT); initial: a URI to start at
    @PluginMethod
    public void pick(PluginCall call) {
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        boolean get = "get".equals(call.getString("mode", "open"));
        Intent i = folder ? new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            : new Intent(get ? Intent.ACTION_GET_CONTENT : Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        String initial = call.getString("initial");
        if (initial != null && android.os.Build.VERSION.SDK_INT >= 26) i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(initial));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray out = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) { call.resolve(new JSObject().put("items", out)); return; }
        boolean folder = Boolean.TRUE.equals(call.getBoolean("folder", false));
        java.util.List<Uri> uris = new java.util.ArrayList<>();
        if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
        else if (data.getData() != null) uris.add(data.getData());
        for (Uri u : uris) {
            String kept = keepHow(u);
            boolean write = getContext().checkCallingOrSelfUriPermission(u, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED;
            boolean doc = DocumentsContract.isDocumentUri(getContext(), u) || (folder && DocumentsContract.isTreeUri(u));
            try {
                if (folder) {
                    Uri d = DocumentsContract.buildDocumentUriUsingTree(u, DocumentsContract.getTreeDocumentId(u));
                    JSObject o = describe(d);
                    o.put("uri", u.toString()); o.put("dir", true);
                    out.put(o.put("kept", kept).put("write", write).put("doc", doc));
                } else out.put(describe(u).put("kept", kept).put("write", write).put("doc", doc));
            } catch (Exception e) { /* left out */ }
        }
        call.resolve(new JSObject().put("items", out));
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
    @PluginMethod
    public void read(PluginCall call) {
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
        } catch (Exception e) { call.reject("Couldn't read the file. It may have moved, or Notes may no longer be allowed to open it."); }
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
