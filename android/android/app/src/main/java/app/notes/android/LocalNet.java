package app.notes.android;

import java.util.Locale;

// The owner's own network, as the server and the page count it (server/hosts.js, src/core/serverList.js homeHost):
// this phone, a home or office network, a private VPN (Tailscale and the like), and the names only such a network
// gives (one word like "nas", .local, .lan, .home.arpa, .internal, .localdomain). Plain Java, so a test can run it.
final class LocalNet {
    private LocalNet() {}

    static boolean homeHost(String hostname) {
        if (hostname == null) return false;
        String h = hostname.trim().toLowerCase(Locale.ROOT);
        if (h.startsWith("[") && h.endsWith("]")) h = h.substring(1, h.length() - 1);
        if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        if (h.isEmpty()) return false;
        int[] v4 = ipv4(h);
        if (v4 != null) {
            int a = v4[0], b = v4[1];
            return a == 127 || a == 10 || (a == 172 && b >= 16 && b < 32) || (a == 192 && b == 168)
                    || (a == 100 && b >= 64 && b < 128) || (a == 169 && b == 254);
        }
        if (h.contains(":")) {
            if (h.equals("::1")) return true;
            if (h.startsWith("::ffff:")) { // (an IPv4 address written as IPv6)
                String rest = h.substring(7);
                if (ipv4(rest) != null) return homeHost(rest);
                String[] p = rest.split(":");
                if (p.length == 2 && hex(p[0]) >= 0 && hex(p[1]) >= 0) {
                    int x = hex(p[0]), y = hex(p[1]);
                    return homeHost((x >> 8) + "." + (x & 255) + "." + (y >> 8) + "." + (y & 255));
                }
                return false;
            }
            String head = h.substring(0, h.indexOf(':'));
            int first = head.isEmpty() ? 0 : hex(head);
            if (first < 0) return false;
            return (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80; // fc00::/7 home networks, fe80::/10 this network
        }
        if (h.matches("\\d+|0x[0-9a-f]+")) return false; // a number standing for an address, not a name
        if (h.equals("localhost") || h.endsWith(".localhost")) return true;
        return !h.contains(".") || h.matches(".*\\.(local|home\\.arpa|internal|lan|localdomain)");
    }

    // Plain http that leaves the home network: refused in the app's window (MainActivity), so nothing goes over the
    // internet unencrypted. https and the app's own pages are untouched.
    static boolean refused(String scheme, String host) {
        return "http".equalsIgnoreCase(scheme) && !homeHost(host);
    }

    private static int[] ipv4(String h) {
        if (!h.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) return null;
        String[] p = h.split("\\.");
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) out[i] = Integer.parseInt(p[i]);
        return out;
    }

    private static int hex(String s) {
        if (!s.matches("[0-9a-f]{1,4}")) return -1;
        return Integer.parseInt(s, 16);
    }

    // For the test (test/localNet.test.js): one host a line in, "true" or "false" a line out.
    public static void main(String[] args) throws java.io.IOException {
        java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(System.in, "UTF-8"));
        for (String line; (line = in.readLine()) != null; ) System.out.println(homeHost(line));
    }
}
