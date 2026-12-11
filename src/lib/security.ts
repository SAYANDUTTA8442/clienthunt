// Pure helpers (no Next.js imports) so the Edge middleware and the unit tests can both use them.

/**
 * CSRF defence in depth on top of SameSite=Lax cookies: a state-changing request that carries an Origin header
 * must come from our own host (or one listed in ALLOWED_ORIGINS, e.g. "www.example.org,example.org").
 * Requests with no Origin (curl, server-to-server, same-origin GET) are not browsers cross-posting, so they pass.
 */
export function originAllowed(origin: string | null, host: string | null, allowed: string | undefined = process.env.ALLOWED_ORIGINS): boolean {
  if (!origin) return true;
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false; // "null" (sandboxed iframe, file://) and junk
  }
  const h = (host ?? "").split(",")[0].trim().toLowerCase();
  if (h && o.host.toLowerCase() === h) return true;
  return (allowed ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(o.host.toLowerCase());
}

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
