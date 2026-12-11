// Structured logging with no dependencies. One JSON object per line in production, so Vercel's log search
// (and any drain you add later) can filter on level / msg / any field. Sensitive keys are always redacted.

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const SENSITIVE = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|service[-_]?role|hash|dsn|connection/i;

function threshold(): number {
  const v = (process.env.LOG_LEVEL ?? "").toLowerCase() as Level;
  return ORDER[v] ?? (process.env.NODE_ENV === "test" ? ORDER.error : ORDER.info);
}

/** Copy of `v` with sensitive keys replaced; depth-limited so a huge object can't flood the log. */
export function redact(v: unknown, depth = 0): unknown {
  if (v === null || typeof v !== "object") return typeof v === "string" && v.length > 500 ? v.slice(0, 500) + "…" : v;
  if (depth >= 4) return "[deep]";
  if (v instanceof Error) return errorFields(v);
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => redact(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = SENSITIVE.test(k) ? "[redacted]" : redact(val, depth + 1);
  return out;
}

/** Message + code always; the stack only outside production (it can name internal paths). */
export function errorFields(e: unknown): Record<string, unknown> {
  if (!(e instanceof Error)) return { error: String(e).slice(0, 300) };
  const code = (e as { code?: unknown }).code;
  return {
    error: e.message.slice(0, 500),
    ...(code !== undefined ? { code: String(code) } : {}),
    ...(process.env.NODE_ENV === "production" ? {} : { stack: e.stack?.split("\n").slice(0, 6).join(" | ") }),
  };
}

function emit(level: Level, msg: string, fields?: Record<string, unknown>) {
  if (ORDER[level] < threshold()) return;
  const body = fields ? (redact(fields) as Record<string, unknown>) : {};
  const line =
    process.env.NODE_ENV === "production" || process.env.LOG_JSON === "1"
      ? JSON.stringify({ t: new Date().toISOString(), level, msg, ...body })
      : `[${level}] ${msg}${fields ? " " + JSON.stringify(body) : ""}`;
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

export const logger = {
  debug: (msg: string, f?: Record<string, unknown>) => emit("debug", msg, f),
  info: (msg: string, f?: Record<string, unknown>) => emit("info", msg, f),
  warn: (msg: string, f?: Record<string, unknown>) => emit("warn", msg, f),
  error: (msg: string, f?: Record<string, unknown>) => emit("error", msg, f),
};
