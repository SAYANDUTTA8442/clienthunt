// Pure (no imports, safe for browser bundles): the few rules that still apply when an ADMIN enters a submission.
// Everything team-side (open window, rate limit, "must be a live https GitHub repo or website", Drive checks,
// 4 MB image cap) is deliberately NOT applied. What remains is only what keeps the portal safe to render:
// links must be http(s) (never javascript:/data:), images must really be PNG/JPG/GIF/WebP (checked by content).
export const ADMIN_MAX_IMAGE_BYTES = 8 * 1024 * 1024; // sanity cap; hosting platforms (e.g. Vercel, 4.5 MB) may enforce less
export const MIN_TIME = Date.UTC(2000, 0, 1);
export const MAX_TIME = Date.UTC(2100, 0, 1);

type Res<T> = { ok: true; value: T } | { ok: false; error: string };

/** Any http(s) URL. GitHub repo links are recognised so the portal can label them; everything else is a "website". */
export function parseAdminLink(raw: unknown, what = "Link"): Res<{ url: string; kind: "GITHUB" | "WEBSITE" }> {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: false, error: `${what} is empty.` };
  if (s.length > 2000) return { ok: false, error: `${what} is too long (2000 characters max).` };
  let u: URL;
  try { u = new URL(s); } catch { return { ok: false, error: `${what} is not a valid URL (include http:// or https://).` }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: `${what} must start with http:// or https://.` };
  const host = u.hostname.toLowerCase();
  const gh = (host === "github.com" || host === "www.github.com") && /^\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+/.test(u.pathname);
  return { ok: true, value: { url: u.href, kind: gh ? "GITHUB" : "WEBSITE" } };
}

/** Empty / missing => null, which means "use the current time". Otherwise any real date between 2000 and 2100. */
export function parseAdminTime(raw: unknown): Res<Date | null> {
  if (raw === undefined || raw === null || String(raw).trim() === "") return { ok: true, value: null };
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return { ok: false, error: "Submission time is not a valid date." };
  if (d.getTime() < MIN_TIME || d.getTime() >= MAX_TIME) return { ok: false, error: "Submission time must be between the years 2000 and 2100." };
  return { ok: true, value: d };
}
