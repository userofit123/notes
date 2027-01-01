package app.notes.android;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;

/** What the Android app's copies of linked files must do (run by fileCopies.test.js). Prints "ok" or stops. */
final class FileCopiesCheck {
    static int opened = 0;
    static FileCopies.Source of(int bytes, int fill) {
        return () -> { opened++; byte[] b = new byte[bytes]; java.util.Arrays.fill(b, (byte) fill); return new ByteArrayInputStream(b); };
    }
    // (a file on a server that can't be reached)
    static final FileCopies.Source AWAY = () -> { opened++; throw new IOException("offline"); };
    static void is(String what, Object got, Object want) { if (!want.equals(got)) throw new AssertionError(what + ": " + got + ", not " + want); }
    static byte first(File f) throws IOException { return Files.readAllBytes(f.toPath())[0]; }
    static String fails(FileCopies c, String key, long mtime, long size, FileCopies.Source s) {
        try { c.get(key, mtime, size, s); return "nothing"; } catch (FileCopies.Refused e) { return e.getMessage(); } catch (IOException e) { return "io"; }
    }

    public static void main(String[] a) throws Exception {
        File dir = new File(a[0], "linked");
        FileCopies c = new FileCopies(dir, 1000, 1500, 0);
        // copied once, while the file is the same; again when it changed; the old copy goes
        is("size", c.get("a", 5, 300, of(300, 1)).length(), 300L);
        c.get("a", 5, 300, of(300, 2)); is("copied once", opened, 1);
        is("changed", first(c.get("a", 6, 300, of(300, 2))), (byte) 2);
        is("one copy each", dir.list().length, 1);
        // offline: the copy there is, also when the app says nothing any more; without one it fails, and nothing is left
        is("offline", first(c.get("a", 7, 300, AWAY)), (byte) 2);
        is("offline, nothing said", first(new FileCopies(dir, 1000, 1500, 0).get("a", 0, 0, AWAY)), (byte) 2);
        is("no copy", fails(c, "b", 1, 10, AWAY), "io");
        // no size, no time: copied, not twice in a row, and anew once the app was closed
        opened = 0;
        is("no size", c.get("n", 0, 0, of(70, 3)).length(), 70L);
        c.get("n", 0, 0, of(80, 4)); is("not twice", opened, 1);
        is("anew", new FileCopies(dir, 1000, 1500, 0).get("n", 0, 0, of(80, 4)).length(), 80L);
        // broken off: not taken for the whole file, and the copy there is stays
        is("cut short", fails(c, "s", 1, 100, of(60, 1)), "io");
        is("cut short, had one", first(c.get("a", 9, 300, of(20, 9))), (byte) 2);
        // limits: too big (said, or found out), and no room
        is("too big", fails(c, "big", 1, 2000, of(1, 1)), "It's larger than 500 MB.");
        is("too big, not said", fails(c, "big", 0, 0, of(2000, 1)), "It's larger than 500 MB.");
        is("no room", fails(new FileCopies(new File(a[0], "full"), 1000, 1500, Long.MAX_VALUE), "a", 1, 10, of(10, 1)), "There isn't enough free space on this phone to open it.");
        // together they stay under their limit: the one used longest ago goes
        for (File f : dir.listFiles()) f.setLastModified(1_000_000_000_000L);
        c.get("x", 1, 900, of(900, 1)); File y = c.get("y", 1, 900, of(900, 1));
        is("trimmed", dir.list().length, 1); is("the newest stays", c.have("y"), y);
        // at the start: what was left half done goes, and what wasn't used for a month
        Files.write(new File(dir, "z.part").toPath(), new byte[5]); c.tidy(); is("half done", dir.list().length, 1);
        y.setLastModified(1_000_000_000_000L); c.tidy(); is("old", dir.list().length, 0);
        c.get("d", 1, 9, of(9, 1)); c.drop("d"); is("dropped", dir.list().length, 0);
        System.out.println("ok");
    }
}
