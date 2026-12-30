// Which names the server answers to, and which visitors count as being on the owner's own network.
//
// DNS rebinding: a web page at http://evil.example:8080 can have its name point at the Notes server a moment later.
// The browser then sends that page's requests to the server, with "Host: evil.example:8080" and that page as their
// origin, so they look like Notes' own page. With sign-in off nothing else stops them, so the server then answers only
// to names it knows (hostAllowed): an address written as numbers (a rebinding page always has a name), localhost, this
// computer's own name, names only a private network can give (nas, nas.local, nas.home.arpa…), and the names set in
// ALLOWED_HOSTS ("notes.example.com, *.example.org"; "*" turns the check off).
import fs from "node:fs";
import os from "node:os";
import net from "node:net";

const plainIp = (a) => String(a ?? "").replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");

// "notes.example.com:8080" → "notes.example.com", "[::1]:8080" → "::1"; null when it isn't a host at all
export function hostName(header) {
  const h = String(header ?? "").trim().toLowerCase();
  if (!h) return null;
  if (h.startsWith("[")) { const end = h.indexOf("]"); return end > 1 ? h.slice(1, end) : null; }
  const name = h.replace(/:\d+$/, "").replace(/\.$/, "");
  return /^[a-z0-9.-]{1,253}$/.test(name) || net.isIP(name) ? name : null;
}

export function hostList(spec) {
  return new Set(String(spec ?? "").split(/[\s,]+/).map((s) => s.trim().toLowerCase().replace(/\.$/, "")).filter(Boolean));
}

// own: this computer's own names (its hostname, and that name on the local network)
export function ownNames(hostname = os.hostname()) {
  const n = String(hostname ?? "").trim().toLowerCase().replace(/\.$/, "");
  return n ? new Set([n, n.split(".")[0], n.split(".")[0] + ".local"]) : new Set();
}

export function hostAllowed(header, { allowed = new Set(), own = ownNames() } = {}) {
  if (allowed.has("*")) return true;
  const name = hostName(header);
  if (!name) return false;
  if (net.isIP(name)) return true;
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (own.has(name)) return true;
  // Names only a home or office network can give (a rebinding page needs a name the public DNS answers for its
  // owner): one word with no dot ("nas"), and names under the endings kept for private networks (.local from mDNS,
  // .home.arpa, .internal, .lan, .localdomain). So a server reached the usual ways at home keeps working after an
  // upgrade with nothing to set.
  if (!name.includes(".") || /\.(local|home\.arpa|internal|lan|localdomain)$/.test(name)) return true;
  for (const a of allowed) if (a === name || (a.startsWith("*.") && name.endsWith(a.slice(1)))) return true;
  return false;
}

// The owner's own network: this computer, a private network at home or work, or a private VPN (Tailscale and the like
// use 100.64.0.0/10). Everyone else on the internet is not.
const LOCAL = new net.BlockList();
for (const [ip, bits] of /** @type {[string, number][]} */ ([["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["169.254.0.0", 16]])) LOCAL.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of /** @type {[string, number][]} */ ([["::1", 128], ["fc00::", 7], ["fe80::", 10]])) LOCAL.addSubnet(ip, bits, "ipv6");
export function localAddress(addr) {
  const a = plainIp(addr);
  return net.isIPv4(a) ? LOCAL.check(a, "ipv4") : net.isIPv6(a) ? LOCAL.check(a, "ipv6") : false;
}
// Notes running in a container (the Notes image sets NOTES_IN_CONTAINER=1; Docker and Podman also leave /.dockerenv or
// /run/.containerenv). There a visitor's address says nothing about where they are: with Docker Desktop, rootless
// Docker, Podman or Docker's own port proxy every visitor, from the internet too, arrives from the container's
// gateway, a private address (review of hard1). So only this container itself counts as the owner's own network.
export const inContainer = () => process.env.NOTES_IN_CONTAINER === "1" || (process.env.NOTES_IN_CONTAINER !== "0" && (fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv") || !!process.env.container));
export function thisComputer(addr) {
  const a = plainIp(addr);
  return net.isIPv4(a) ? a.startsWith("127.") : a === "::1";
}
// A request that came through a proxy says so (a proxy in front means the visitor could be anyone on the internet).
export const throughProxy = (req) => ["x-forwarded-for", "forwarded", "x-real-ip"].some((h) => req.headers?.[h] !== undefined);
