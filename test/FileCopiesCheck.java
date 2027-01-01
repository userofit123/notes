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
    static FileCopies at(File dir, long maxAll, long[] clock, java.util.function.LongSupplier free) {
        return new FileCopies(dir, 1000, maxAll, 0) { @Override long now() { return clock[0]; } @Override long free() { return free.getAsLong(); } };
    }
    static long sizes(File dir) { long sum = 0; File[] l = dir.listFiles(); if (l != null) for (File f : l) sum += f.length(); return sum; }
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
        // a file whose size isn't said may have broken off: ten minutes at most, also when it says when it changed
        long[] clock = { System.currentTimeMillis() };
        FileCopies t = at(new File(a[0], "time"), 1500, clock, () -> Long.MAX_VALUE);
        opened = 0; t.get("h", 5, 0, of(40, 1)); t.get("h", 5, 0, of(90, 1)); is("trusted for now", opened, 1);
        clock[0] += 11 * 60_000; is("copied anew", t.get("h", 5, 0, of(90, 1)).length(), 90L);
        opened = 0; t.get("k", 5, 90, of(90, 1)); clock[0] += 11 * 60_000; t.get("k", 5, 90, of(90, 1)); is("whole: kept", opened, 1);
        t.drop("k"); t.get("k", 5, 90, of(90, 1)); is("dropped: copied anew", opened, 2);
        // room: the copies used longest ago go, one by one, until there is; with no size said too
        for (int said : new int[] { 300, 0 }) {
            File d = new File(a[0], "room" + said);
            FileCopies r = at(d, 5000, clock, () -> 1000 - sizes(d));
            r.get("one", 1, 300, of(300, 1)); clock[0] += 3_600_000; r.get("two", 1, 300, of(300, 1)); clock[0] += 3_600_000; r.get("three", 1, 300, of(300, 1)); clock[0] += 3_600_000;
            // (one that can't be reached takes nothing away, and one being read stays)
            is("away", fails(r, "four", 1, 300, AWAY), "io"); is("nothing went", d.list().length, 3);
            r.have("one"); is("fits now", r.get("four", 1, said, of(300, 1)).length(), 300L);
            is("read: stays", r.have("one") != null, true); is("the oldest went", r.have("two") == null, true); is("no more than needed", r.have("three") != null, true);
            is("offline, little room", r.get("one", 2, 300, AWAY).length(), 300L);
            is("all being read", fails(r, "five", 1, said, of(900, 1)), "There isn't enough free space on this phone to open it.");
            is("and they stay", d.list().length, 3);
            // the file changed and there is no room for the new one: the copy there is opens, as when it's away
            is("changed, no room", r.get("one", 3, said, of(900, 2)).length(), 300L); is("and it stays", first(r.have("one")), (byte) 1);
            is("changed, too big", fails(r, "one", 4, 2000, of(1, 1)), "It's larger than 500 MB.");
            r.clear(); is("cleared", d.list().length, 0);
            is("signed out meanwhile", fails(r, "six", 1, 10, () -> { r.clear(); return of(10, 1).open(); }), "io"); is("not kept", d.list().length, 0);
        }
        // limits: too big (said, or found out), and no room
        is("too big", fails(c, "big", 1, 2000, of(1, 1)), "It's larger than 500 MB.");
        is("too big, not said", fails(c, "big", 0, 0, of(2000, 1)), "It's larger than 500 MB.");
        is("no room", fails(new FileCopies(new File(a[0], "full"), 1000, 1500, Long.MAX_VALUE), "a", 1, 10, of(10, 1)), "There isn't enough free space on this phone to open it.");
        // together they stay under their limit: the one used longest ago goes
        for (File f : dir.listFiles()) f.setLastModified(1_000_000_000_000L);
        c = new FileCopies(dir, 1000, 1500, 0); c.get("x", 1, 900, of(900, 1)); c = new FileCopies(dir, 1000, 1500, 0); File y = c.get("y", 1, 900, of(900, 1));
        is("trimmed", dir.list().length, 1); is("the newest stays", c.have("y"), y);
        // at the start: what was left half done goes, and what wasn't used for a month
        Files.write(new File(dir, "z.part").toPath(), new byte[5]); c.tidy(); is("half done", dir.list().length, 1);
        y.setLastModified(1_000_000_000_000L); c.tidy(); is("old", dir.list().length, 0);
        c.get("d", 1, 9, of(9, 1)); c.drop("d"); is("dropped", dir.list().length, 0);
        System.out.println("ok");
    }
}
