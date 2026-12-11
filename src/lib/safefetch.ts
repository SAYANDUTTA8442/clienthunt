import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Expands an IPv6 literal to 8 16-bit groups (handles "::" and a trailing dotted IPv4). null if malformed. */
function ipv6Groups(ip: string): number[] | null {
  let v = ip.toLowerCase().replace(/%.*$/, "");
  const dotted = v.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    v = v.slice(0, v.length - dotted[0].length) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  const nums = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.length === 8 && nums.every((n) => !Number.isNaN(n)) ? nums : null;
}

const v4FromGroups = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(ip) === 6) {
    const g = ipv6Groups(ip);
    if (!g) return true;
    const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
    if (zeros(5) && g[5] === 0xffff) return isPrivateIp(v4FromGroups(g[6], g[7])); // IPv4-mapped, any spelling
    if (zeros(6)) return true; // ::, ::1 and the deprecated IPv4-compatible range
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return isPrivateIp(v4FromGroups(g[6], g[7])); // NAT64
    if (g[0] === 0x2002) return isPrivateIp(v4FromGroups(g[1], g[2])); // 6to4 embeds an IPv4
    if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
    return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
  }
  return true; // not an IP at all => treat as unsafe
}

export class BlockedHostError extends Error {}
export class NetworkError extends Error {}

async function assertPublicHost(hostname: string) {
  if (isIP(hostname)) throw new BlockedHostError("IP addresses are not allowed");
  let addrs: { address: string }[];
  try {
    addrs = await lookup(hostname, { all: true });
  } catch (e) {
    throw new NetworkError(`DNS lookup failed: ${(e as Error).message}`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new BlockedHostError("Host resolves to a non-public address");
  }
}

export type SafeResponse = {
  status: number;
  contentType: string;
  body: Buffer;
  finalUrl: string;
};

/**
 * GET a user-supplied URL without letting it reach our own network (SSRF guard):
 * every hop (including redirects) must be https/http on a public host. The body is capped.
 */
export async function safeGet(
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {},
): Promise<SafeResponse> {
  const { headers = {}, timeoutMs = 7000, maxBytes = 8192, maxRedirects = 4 } = opts;
  let current = url;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const u = new URL(current);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Unsupported protocol");
      await assertPublicHost(u.hostname);

      let res: Response;
      try {
        res = await fetch(current, {
          method: "GET",
          redirect: "manual",
          signal: ctl.signal,
          headers: { "user-agent": "XenithClientHuntBot/1.0", accept: "*/*", ...headers },
        });
      } catch (e) {
        throw new NetworkError((e as Error).message);
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, current).toString();
        await res.body?.cancel().catch(() => {});
        continue;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      if (res.body) {
        const reader = res.body.getReader();
        try {
          while (total < maxBytes) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(Buffer.from(value));
            total += value.byteLength;
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      return {
        status: res.status,
        contentType: (res.headers.get("content-type") ?? "").toLowerCase(),
        body: Buffer.concat(chunks).subarray(0, maxBytes),
        finalUrl: current,
      };
    }
    throw new NetworkError("Too many redirects");
  } finally {
    clearTimeout(timer);
  }
}
