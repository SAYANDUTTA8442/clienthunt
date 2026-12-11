// Pure connection settings (no `pg` import) so they can be unit tested.
//
// Supabase gives three ways in:
//   direct   db.<ref>.supabase.co:5432                IPv6 only on the free plan - use only if you know you have IPv6
//   session  <region>.pooler.supabase.com:5432        IPv4 ok, one backend per client: for long-lived/local programs (mail worker, db:init)
//   txn      <region>.pooler.supabase.com:6543        IPv4 ok, backend only for the length of a transaction: for Vercel
// The web app on Vercel must use `txn`. pg never uses named prepared statements unless asked to, so it is safe there.

export type DbRole = "web" | "script";
export type PoolerKind = "local" | "transaction" | "session" | "direct";

export type DbPoolConfig = {
  connectionString: string;
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  query_timeout: number;
  allowExitOnIdle: boolean;
  ssl?: { rejectUnauthorized: boolean; ca?: string };
  kind: PoolerKind;
};

const LOCAL = /^(localhost|127\.|0\.0\.0\.0|\[?::1\]?$|host\.docker\.internal|db$)/i;

export function poolerKind(url: URL): PoolerKind {
  if (LOCAL.test(url.hostname)) return "local";
  if (url.port === "6543") return "transaction";
  if (/\.pooler\.supabase\.com$/i.test(url.hostname)) return "session";
  return "direct";
}

function intEnv(v: string | undefined, dflt: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : dflt;
}

export function buildPoolConfig(rawUrl: string, role: DbRole, env: Record<string, string | undefined> = process.env): DbPoolConfig {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL. If the password has special characters (@ : / # ?), URL-encode them.");
  }
  const kind = poolerKind(url);
  const sslmode = url.searchParams.get("sslmode");
  // pg-connection-string would turn sslmode=require into a strict certificate check and override our `ssl` option.
  url.searchParams.delete("sslmode");
  url.searchParams.delete("pgbouncer");

  const wantSsl = kind !== "local" ? sslmode !== "disable" : sslmode === "require" || sslmode === "verify-full";
  const ca = env.DATABASE_SSL_CA?.replace(/\\n/g, "\n");
  return {
    connectionString: url.toString(),
    // Per process, not per user: Vercel may run many instances at once, so keep each one small.
    // 200 users x ~1 request/10 s is only ~20 queries/s; a handful of connections is plenty.
    max: role === "web" ? intEnv(env.DB_POOL_MAX, 3, 1, 20) : intEnv(env.DB_SCRIPT_POOL_MAX, 2, 1, 10),
    idleTimeoutMillis: 10_000, // hand idle connections back to the pooler quickly
    connectionTimeoutMillis: intEnv(env.DB_CONNECT_TIMEOUT_MS, 8_000, 1_000, 60_000),
    query_timeout: intEnv(env.DB_QUERY_TIMEOUT_MS, 20_000, 1_000, 120_000),
    allowExitOnIdle: true,
    // Supabase's pooler certificate chains to Supabase's own CA. Encrypted-but-unverified is the default;
    // set DATABASE_SSL_CA (the PEM from Project Settings > Database > SSL) to verify it fully.
    ...(wantSsl ? { ssl: ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: false } } : {}),
    kind,
  };
}

/** Which URL a process should use: the web app and tests use DATABASE_URL; long-lived scripts prefer the session pooler. */
export function pickDatabaseUrl(role: DbRole, env: Record<string, string | undefined> = process.env): string | undefined {
  return role === "script" ? env.DATABASE_URL_SESSION || env.DATABASE_URL : env.DATABASE_URL;
}

/** Errors that happen BEFORE a query reaches the database, so retrying cannot apply anything twice. */
export function isConnectError(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null;
  const msg = String(err?.message ?? "");
  return (
    err?.code === "ECONNREFUSED" ||
    err?.code === "53300" || // too_many_connections
    /timeout exceeded when trying to connect/i.test(msg) ||
    /max(imum)? (client )?connections|EMAXCONN|too many clients/i.test(msg)
  );
}
