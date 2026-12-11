import os from "node:os";
import { getSetting, setSetting } from "./settings";

/* Works out the address the portal is being reached on, so nothing has to be configured by hand.
   No Next.js imports here: the mail worker uses this file too. */

export function isLoopback(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || h === "0.0.0.0" || /^127\./.test(h);
}

/** This machine's LAN address (what other devices on the venue WiFi would type). */
export function lanIp(): string | null {
  const found: string[] = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list ?? []) if (n.family === "IPv4" && !n.internal) found.push(n.address);
  // Typical WiFi/office ranges first; 172.x last because Docker/WSL virtual adapters live there.
  const rank = (ip: string) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 3 : 2);
  return found.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_RE = new RegExp(`^(?:${LABEL}(?:\\.${LABEL})*|\\[[0-9a-f:]+\\])(?::\\d{1,5})?$`, "i");

const first = (v: string | null | undefined) => (v ?? "").split(",")[0].trim();

/**
 * Origin ("https://portal.example.org", "http://192.168.1.10:3000") from request headers, or null.
 * - Behind a proxy/tunnel the X-Forwarded-* headers win; otherwise the Host header is used.
 * - Opened as localhost? That is useless to anyone else, so it becomes this machine's LAN address.
 * - Anything that isn't a plausible host name is ignored (headers are client-controlled).
 */
export function originFromHeaders(get: (name: string) => string | null | undefined, lan: string | null = lanIp()): string | null {
  const host = (first(get("x-forwarded-host")) || first(get("host"))).toLowerCase();
  if (!host || !HOST_RE.test(host)) return null;

  const proto = first(get("x-forwarded-proto")).toLowerCase() === "https" ? "https" : "http";
  const m = host.match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
  if (!m) return null;
  let hostname = m[1];
  let port = m[2] ?? "";
  if (isLoopback(hostname) && lan) hostname = lan;
  if ((proto === "http" && port === "80") || (proto === "https" && port === "443")) port = "";
  return `${proto}://${hostname}${port ? `:${port}` : ""}`;
}

/** Optional manual override. Leave PUBLIC_URL unset to use auto-detection. Must be a bare origin. */
export function overrideBase(): string | null {
  const v = (process.env.PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+$/i.test(v) ? v : null;
}

// ---- remembered address, for places that have no browser request (the mail worker) ----

export async function rememberBase(origin: string): Promise<void> {
  if ((await getSetting("baseUrl")) !== origin) await setSetting("baseUrl", origin);
}

/** Address to put in emails: override > last address organisers opened the portal on > this machine's LAN IP. */
export async function emailBaseUrl(): Promise<string> {
  const override = overrideBase();
  if (override) return override;
  const stored = await getSetting("baseUrl");
  if (stored) return stored;
  const lan = lanIp();
  return `http://${lan ?? "localhost"}:${process.env.PORT ?? 3000}`;
}
