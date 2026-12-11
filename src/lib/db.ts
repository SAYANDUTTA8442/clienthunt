import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { buildPoolConfig, isConnectError, pickDatabaseUrl, type DbRole } from "./dbconfig";
import { errorFields, logger } from "./log";

const g = globalThis as unknown as { __chPool?: Pool; __chRole?: DbRole };

/**
 * Long-lived programs (mail worker, db:init, owner:reset, load-test seeding) call this BEFORE their first
 * query so they use DATABASE_URL_SESSION (Supabase Session pooler, port 5432). The Next.js app never calls it
 * and uses DATABASE_URL (Transaction pooler, port 6543).
 */
export function useScriptConnection() {
  if (g.__chPool) throw new Error("useScriptConnection() must be called before the first query");
  g.__chRole = "script";
}

export function pool(): Pool {
  if (!g.__chPool) {
    const role = g.__chRole ?? "web";
    const url = pickDatabaseUrl(role);
    if (!url) throw new Error("DATABASE_URL is not set");
    const cfg = buildPoolConfig(url, role);
    const { kind, ...pgCfg } = cfg;
    const p = new Pool(pgCfg);
    // An idle connection dropped by the pooler must not crash the process.
    p.on("error", (e) => logger.warn("db idle connection error", errorFields(e)));
    g.__chPool = p;
    logger.debug("db pool created", { role, kind, max: cfg.max });
  }
  return g.__chPool;
}

const SLOW_MS = 750;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function q<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const t0 = Date.now();
  let res;
  try {
    res = await pool().query<T>(text, params);
  } catch (e) {
    // Pool exhausted / pooler at its client limit: the query was never sent, so one short retry is safe.
    if (!isConnectError(e)) throw e;
    logger.warn("db connect failed, retrying once", errorFields(e));
    await sleep(100 + Math.random() * 300);
    res = await pool().query<T>(text, params);
  }
  const ms = Date.now() - t0;
  if (ms > SLOW_MS) logger.warn("slow query", { ms, sql: text.replace(/\s+/g, " ").slice(0, 120) });
  return res.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  return (await q<T>(text, params))[0] ?? null;
}

/**
 * Run `fn` in one transaction on one connection. Keep it SHORT: with the Transaction pooler the backend
 * connection is yours until COMMIT, so never wait for the network (SMTP, fetch, storage) inside it.
 */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}

/** Cheap liveness probe for /api/health. */
export async function pingDb(): Promise<number> {
  const t0 = Date.now();
  await pool().query("SELECT 1");
  return Date.now() - t0;
}
