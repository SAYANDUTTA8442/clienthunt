import { q } from "./db";
import { errorFields, logger } from "./log";
import { ipFromHeaders } from "./ratelimit-ip";

export { ipFromHeaders };

/**
 * Shared rate limiter. The counters live in Postgres (table rate_limits), so every Vercel instance sees the
 * same numbers - the old in-memory Map was per process and would let each instance hand out a fresh quota.
 *
 * Fixed windows: one atomic upsert per call (INSERT .. ON CONFLICT DO UPDATE .. RETURNING), no read-then-write
 * race. A caller can burst up to 2x `max` across a window boundary; that is fine for brute-force protection.
 * If the database call itself fails we let the request through (and log it): the request needs the database
 * anyway, and a limiter fault must not lock every team out in the middle of the event.
 */
export async function limited(key: string, max: number, windowMs: number): Promise<boolean> {
  const seconds = Math.max(1, Math.round(windowMs / 1000));
  try {
    const rows = await q<{ hits: number }>(
      `INSERT INTO rate_limits(key, window_start, hits)
       VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2::float8) * $2::float8), 1)
       ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1
       RETURNING hits`,
      [key.slice(0, 200), seconds],
    );
    // ~1% of calls tidy up old windows. The mail worker does it every minute too, so this is only a backstop.
    if (Math.random() < 0.01) void purgeRateLimits().catch(() => {});
    return (rows[0]?.hits ?? 0) > max;
  } catch (e) {
    logger.error("rate limiter failed, allowing request", { key: key.split(":")[0], ...errorFields(e) });
    return false;
  }
}

export async function purgeRateLimits(): Promise<number> {
  const rows = await q("DELETE FROM rate_limits WHERE window_start < now() - interval '2 hours' RETURNING 1");
  return rows.length;
}

export function clientIp(req: Request): string {
  return ipFromHeaders((n) => req.headers.get(n));
}
