/**
 * Public-address checks for the URL fetcher.
 *
 * CLAUDE.md requires the server-side fetcher to block local, private,
 * link-local, metadata and loopback destinations. Everything that decides
 * "is this address safe to connect to" lives here so there is one place to
 * audit and one place to test.
 */

import net from "node:net";

/** IPv4 ranges that must never be reachable from the fetcher. */
const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // RFC1918 private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local — includes 169.254.169.254 cloud metadata
  ["172.16.0.0", 12], // RFC1918 private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // RFC1918 private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, includes 255.255.255.255 broadcast
];

function v4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function inV4Range(ip: string, base: string, bits: number): boolean {
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
}

function expandV6(ip: string): string[] {
  // Strip a zone index (fe80::1%eth0) before parsing.
  const bare = ip.split("%")[0];
  const [head, tail] = bare.split("::");
  const headGroups = head ? head.split(":").filter(Boolean) : [];
  const tailGroups = tail !== undefined ? (tail ? tail.split(":").filter(Boolean) : []) : [];

  if (tail === undefined) return headGroups;
  const fill = 8 - headGroups.length - tailGroups.length;
  return [...headGroups, ...Array(Math.max(fill, 0)).fill("0"), ...tailGroups];
}

/**
 * True when the address is safe to connect to — i.e. a routable public
 * address. Anything unparseable is treated as unsafe.
 */
export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    return !BLOCKED_V4.some(([base, bits]) => inV4Range(ip, base, bits));
  }

  if (!net.isIPv6(ip)) return false;

  const lower = ip.toLowerCase();

  // IPv4-mapped (::ffff:10.0.0.1) and IPv4-compatible forms are really IPv4.
  const embedded = lower.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (embedded && net.isIPv4(embedded[1])) return isPublicAddress(embedded[1]);

  const groups = expandV6(lower);
  if (groups.length !== 8) return false;

  const first = parseInt(groups[0] || "0", 16);
  const allZero = groups.every((g) => parseInt(g || "0", 16) === 0);

  if (allZero) return false; // ::
  if (groups.slice(0, 7).every((g) => parseInt(g || "0", 16) === 0) && parseInt(groups[7], 16) === 1) {
    return false; // ::1 loopback
  }
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (first === 0x2002) return false; // 6to4 — can tunnel to private v4
  if (first === 0x0064 && parseInt(groups[1] || "0", 16) === 0xff9b) return false; // NAT64

  return true;
}

/** Hostnames that resolve internally on most networks, blocked before DNS. */
const BLOCKED_HOST_SUFFIXES = [".local", ".localhost", ".internal", ".intranet", ".home.arpa"];

export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost") return true;
  if (BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return true;
  // A bare IP literal in the URL is checked directly — no DNS involved.
  const literal = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIP(literal)) return !isPublicAddress(literal);
  return false;
}
