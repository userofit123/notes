package app.notes.android;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Copies, in the app's cache, of linked files that can't be read in pieces where they are: an app that shows a
 * server's files on the phone often only hands a file over from its start to its end, without saying how big it is.
 * Such a file is copied once and read from the copy (NotesFilesPlugin.readPart). The copy is made again when the file
 * changed, and still opens when the file can't be reached. Android may empty the cache: then it's copied again.
 * Nothing of Android's own is used here, so a computer can check it (test/fileCopies.test.js).
 */
final class FileCopies {
    interface Source { InputStream open() throws IOException; }
    /** Why there is no copy, in words for the person. */
    static final class Refused extends IOException { Refused(String why) { super(why); } }

    private static final long KEEP_MS = 30L * 24 * 3600 * 1000, TRUST_MS = 10L * 60 * 1000;
    private final File dir;
    private final long maxFile, maxAll, keepFree;
    private final Map<String, Object> locks = new ConcurrentHashMap<>();
    private final Map<String, Long> made = new ConcurrentHashMap<>(); // when each was copied, since the app started

    // maxFile: the largest file copied; maxAll: what all copies may take together; keepFree: what stays free on the phone
    FileCopies(File dir, long maxFile, long maxAll, long keepFree) { this.dir = dir; this.maxFile = maxFile; this.maxAll = maxAll; this.keepFree = keepFree; }

    // The copy of a file (key: its address). mtime, size: what its app says now, 0 or less when it doesn't say. The one
    // there is, when the file is the same; else a new one; when that fails, the one there is, however old.
    // An app that doesn't say when a file changed: copied anew each time it's opened, but not twice within ten minutes.
    File get(String key, long mtime, long size, Source source) throws IOException {
        String id = idOf(key);
        synchronized (locks.computeIfAbsent(id, (k) -> new Object())) {
            File had = find(id), to = new File(dir, id + "-" + Math.max(0, mtime) + "-" + Math.max(0, size));
            Long at = made.get(id);
            boolean same = had != null && (mtime > 0 ? had.equals(to) : at != null && System.currentTimeMillis() - at < TRUST_MS);
            if (!same) {
                try { copy(source, size, to); }
                catch (Refused e) { throw e; }
                catch (IOException e) { if (had == null) throw e; to = had; }
                if (had != null && !had.equals(to)) had.delete();
                if (!to.equals(had) || mtime <= 0) made.put(id, System.currentTimeMillis());
            } else to = had;
            to.setLastModified(System.currentTimeMillis()); // (when it was last used: trim)
            trim(maxAll, to);
            return to;
        }
    }

    // The copy there is, without asking the file's app; or null
    File have(String key) { return find(idOf(key)); }

    void drop(String key) { File f = have(key); if (f != null) f.delete(); made.remove(idOf(key)); }

    // What was left half done goes, and what wasn't used for a month (when the app starts)
    void tidy() {
        for (File f : all()) if (f.getName().endsWith(".part") || System.currentTimeMillis() - f.lastModified() > KEEP_MS) f.delete();
    }

    private void copy(Source source, long size, File to) throws IOException {
        if (size > maxFile) throw tooBig();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
        if (size > 0 && dir.getUsableSpace() - size < keepFree) { trim(0, null); if (dir.getUsableSpace() - size < keepFree) throw noRoom(); }
        File part = new File(dir, to.getName() + ".part");
        boolean done = false;
        try {
            long total = 0;
            try (InputStream in = source.open(); FileOutputStream out = new FileOutputStream(part)) {
                if (in == null) throw new IOException("no stream");
                byte[] buf = new byte[262144];
                long checked = 0;
                int n;
                while ((n = in.read(buf)) >= 0) {
                    total += n;
                    if (total > maxFile) throw tooBig();
                    if (total - checked > 8_000_000) { checked = total; if (dir.getUsableSpace() < keepFree) throw noRoom(); }
                    out.write(buf, 0, n);
                }
            }
            // (a connection that broke off can look like the file's end)
            if (total == 0 || total < size) throw new IOException("cut short");
            if (to.exists() && !to.delete()) throw new IOException("not replaced");
            if (!part.renameTo(to)) throw new IOException("not kept");
            done = true;
        } finally { if (!done) part.delete(); }
    }

    // The ones used longest ago go first, until the rest fits (never the one just asked for, or one being made)
    private synchronized void trim(long max, File not) {
        File[] l = all();
        Arrays.sort(l, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        long sum = not == null ? 0 : not.length();
        for (File f : l) {
            if (f.equals(not) || f.getName().endsWith(".part")) continue;
            sum += f.length();
            if (sum > max) f.delete();
        }
    }

    private File find(String id) {
        for (File f : all()) if (f.getName().startsWith(id + "-") && !f.getName().endsWith(".part")) return f;
        return null;
    }
    private File[] all() { File[] l = dir.listFiles(); return l == null ? new File[0] : l; }
    private static Refused tooBig() { return new Refused("It's larger than 500 MB."); }
    private static Refused noRoom() { return new Refused("There isn't enough free space on this phone to open it."); }

    private static String idOf(String key) {
        try {
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8))) s.append(String.format("%02x", b));
            return s.toString();
        } catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
