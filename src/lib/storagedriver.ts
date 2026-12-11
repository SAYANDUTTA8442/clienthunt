// Pure storage-driver selection. No imports on purpose: this file is reachable from src/lib/env.ts, which
// src/instrumentation.ts loads, and Next compiles instrumentation for more than one runtime. Anything that
// pulls in node:fs / node:path (see storage.ts) must NOT be reachable from here.

export type StorageDriver = "local" | "supabase";

export function resolveStorageDriver(env: Record<string, string | undefined>): StorageDriver {
  if (env.STORAGE_DRIVER === "local" || env.STORAGE_DRIVER === "supabase") return env.STORAGE_DRIVER;
  return env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY ? "supabase" : "local";
}
