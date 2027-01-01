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
class FileCopies {
    interface Source { InputStream open() throws IOException; }
    /** Why there is no copy, in words for the person. */
    static class Refused extends IOException { Refused(String why) { super(why); } }
    private static final class NoRoom extends Refused { NoRoom() { super("There isn't enough free space on this phone to open it."); } }

    private static final long KEEP_MS = 30L * 24 * 3600 * 1000, TRUST_MS = 10L * 60 * 1000, READING_MS = 30L * 60 * 1000;
    private final File dir;
    private final long maxFile, maxAll, keepFree;
    private final Map<String, Object> locks = new ConcurrentHashMap<>();
    private final Map<String, Long> made = new ConcurrentHashMap<>(); // when each was copied, since the app started
    private final Map<String, Long> used = new ConcurrentHashMap<>(); // when each was last asked for or read: one being read stays
    private volatile int cleared = 0;

    // maxFile: the largest file copied; maxAll: what all copies may take together; keepFree: what stays free on the phone
    FileCopies(File dir, long maxFile, long maxAll, long keepFree) { this.dir = dir; this.maxFile = maxFile; this.maxAll = maxAll; this.keepFree = keepFree; }

    // The copy of a file (key: its address). mtime, size: what its app says now, 0 or less when it doesn't say. The one
    // there is, when the file is the same; else a new one; when that fails, the one there is, however old.
    // An app that doesn't say when a file changed, or how big it is (so a copy that broke off can't be told from a whole
    // one): copied anew each time it's opened, but not twice within ten minutes.
    File get(String key, long mtime, long size, Source source) throws IOException {
        String id = idOf(key);
        used.put(id, now());
        synchronized (lock(id)) {
            File had = find(id), to = new File(dir, id + "-" + Math.max(0, mtime) + "-" + Math.max(0, size));
            Long at = made.get(id);
            boolean known = mtime > 0 && size > 0, lately = at != null && now() - at < TRUST_MS;
            boolean same = had != null && (known ? had.equals(to) : lately && (mtime <= 0 || had.equals(to)));
            if (!same) {
                try { copy(source, size, to); made.put(id, now()); }
                catch (IOException e) { if (e instanceof Refused && !(e instanceof NoRoom)) throw e; if (had == null || !had.exists()) throw e; to = had; if (mtime <= 0) made.put(id, now()); }
                if (had != null && !had.equals(to)) had.delete();
            } else to = had;
            used.put(id, now());
            to.setLastModified(now()); // (when it was last used: trim)
            trim();
            return to;
        }
    }

    // The copy there is, without asking the file's app; or null
    File have(String key) { String id = idOf(key); used.put(id, now()); return find(id); }

    // The file is no longer linked, or its copy can't be opened: it goes (one being made, once it's there)
    void drop(String key) {
        String id = idOf(key);
        synchronized (lock(id)) { File f = find(id); if (f != null) f.delete(); made.remove(id); used.remove(id); }
    }

    // Every copy goes, and what is being copied now isn't kept
    void clear() { cleared++; for (File f : all()) f.delete(); made.clear(); used.clear(); }

    // (for the check: what is free on the phone, and the time)
    long free() { return dir.getUsableSpace(); }
    long now() { return System.currentTimeMillis(); }
    private Object lock(String id) { return locks.computeIfAbsent(id, (k) -> new Object()); }

    // What was left half done goes, and what wasn't used for a month (when the app starts)
    void tidy() {
        for (File f : all()) if (f.getName().endsWith(".part") || now() - f.lastModified() > KEEP_MS) f.delete();
    }

    private void copy(Source source, long size, File to) throws IOException {
        if (size > maxFile) throw tooBig();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("no folder");
        int round = cleared;
        File part = new File(dir, to.getName() + ".part");
        boolean done = false;
        try {
            long total = 0;
            try (InputStream in = source.open(); FileOutputStream out = new FileOutputStream(part)) {
                if (in == null) throw new IOException("no stream");
                byte[] buf = new byte[262144];
                int n;
                while ((n = in.read(buf)) >= 0) {
                    total += n;
                    if (total > maxFile) throw tooBig();
                    // (only once something comes: nothing goes for a file that can't be reached)
                    makeRoom(Math.max(n, size - total + n));
                    out.write(buf, 0, n);
                }
            }
            // (a connection that broke off can look like the file's end)
            if (total == 0 || total < size) throw new IOException("cut short");
            if (round != cleared) throw new IOException("signed out meanwhile");
            if (to.exists() && !to.delete()) throw new IOException("not replaced");
            if (!part.renameTo(to)) throw new IOException("not kept");
            done = true;
        } finally { if (!done) part.delete(); }
    }

    // Room for what comes next, with keepFree left: the copies used longest ago go, one by one, until there is
    private synchronized void makeRoom(long need) throws Refused {
        if (free() - need >= keepFree) return;
        for (File f : oldest()) { f.delete(); if (free() - need >= keepFree) return; }
        throw new NoRoom();
    }
    // The same, until all of them together fit in maxAll
    private synchronized void trim() {
        long sum = 0;
        for (File f : all()) sum += f.length();
        for (File f : oldest()) { if (sum <= maxAll) return; sum -= f.length(); f.delete(); }
    }
    // The copies that may go, the one used longest ago first: never one being made, just asked for, or being read
    private File[] oldest() {
        return Arrays.stream(all()).filter((f) -> !f.getName().endsWith(".part"))
            .filter((f) -> { Long at = used.get(f.getName().split("-")[0]); return at == null || now() - at > READING_MS; })
            .sorted((a, b) -> Long.compare(a.lastModified(), b.lastModified())).toArray(File[]::new);
    }

    private File find(String id) {
        for (File f : all()) if (f.getName().startsWith(id + "-") && !f.getName().endsWith(".part")) return f;
        return null;
    }
    private File[] all() { File[] l = dir.listFiles(); return l == null ? new File[0] : l; }
    private static Refused tooBig() { return new Refused("It's larger than 500 MB."); }

    private static String idOf(String key) {
        try {
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8))) s.append(String.format("%02x", b));
            return s.toString();
        } catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
