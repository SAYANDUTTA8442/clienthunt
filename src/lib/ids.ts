// Pure helper (no imports) shared by route handlers that take a UUID from the URL.
// A malformed id would otherwise reach Postgres and fail with "invalid input syntax for type uuid" (a 500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}
