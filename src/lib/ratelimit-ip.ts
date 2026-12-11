// Pure (no database import) so it is unit-testable.

/**
 * The visitor's address, for rate limits and the activity log. Never trust a header the platform doesn't set:
 *  - Vercel always overwrites X-Forwarded-For / X-Vercel-Forwarded-For with the real client address.
 *  - Behind a Cloudflare ORANGE-cloud proxy, Vercel only sees Cloudflare's addresses, so set
 *    TRUST_CF_CONNECTING_IP=true and the CF-Connecting-IP header is used instead.
 */
export function ipFromHeaders(get: (name: string) => string | null | undefined, env: Record<string, string | undefined> = process.env): string {
  const clean = (v: string | null | undefined) => (v ?? "").split(",")[0].trim().slice(0, 64);
  if (env.TRUST_CF_CONNECTING_IP === "true") {
    const cf = clean(get("cf-connecting-ip"));
    if (cf) return cf;
  }
  return clean(get("x-vercel-forwarded-for")) || clean(get("x-forwarded-for")) || clean(get("x-real-ip")) || "local";
}
