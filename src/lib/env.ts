import { buildPoolConfig, pickDatabaseUrl } from "./dbconfig";
import { resolveStorageDriver } from "./storagedriver";
import { teamLoginMode } from "./teamlogin";

// NOTE: keep this module free of node:* imports and of ./storage (filesystem). instrumentation.ts imports it and
// Next also compiles that file for a runtime without Node built-ins. tests/boundaries.test.ts enforces this.

// Pure: takes the environment as an argument so it can be unit tested and reused by `npm run check:env`.
export type EnvReport = { errors: string[]; warnings: string[] };

const PLACEHOLDER = /replace-with|change-?me|your-|example|xxxx/i;

export function checkEnv(env: Record<string, string | undefined>, mode: "web" | "worker"): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const onVercel = !!env.VERCEL;
  const prod = env.NODE_ENV === "production";

  // ---- database
  const url = pickDatabaseUrl(mode === "worker" ? "script" : "web", env);
  if (!url) errors.push(mode === "worker" ? "DATABASE_URL_SESSION (or DATABASE_URL) is not set." : "DATABASE_URL is not set.");
  else {
    try {
      const cfg = buildPoolConfig(url, mode === "worker" ? "script" : "web", env);
      if (mode === "web" && onVercel && cfg.kind !== "transaction")
        warnings.push("DATABASE_URL on Vercel should be the Supabase TRANSACTION pooler (port 6543). Other modes can exhaust database connections when many instances start.");
      if (mode === "worker" && cfg.kind === "transaction")
        warnings.push("The worker should use the SESSION pooler (port 5432): set DATABASE_URL_SESSION.");
      if (mode === "web" && cfg.kind === "direct")
        warnings.push("DATABASE_URL points at the direct database host (IPv6 only on the free plan). Use the pooler URL.");
    } catch (e) {
      errors.push((e as Error).message);
    }
  }

  // ---- secrets
  const sec = env.SESSION_SECRET ?? "";
  if (!sec) errors.push("SESSION_SECRET is not set.");
  else if (prod && (sec.length < 32 || PLACEHOLDER.test(sec)))
    errors.push("SESSION_SECRET must be a random value of at least 32 characters (try: openssl rand -hex 32).");

  if (mode === "worker") {
    for (const k of ["SMTP_HOST", "MAIL_FROM"]) if (!env[k]) errors.push(`${k} is not set.`);
    if (env.SMTP_HOST && !env.SMTP_PASS) warnings.push("SMTP_PASS is empty.");
    if (!env.PUBLIC_URL) warnings.push("PUBLIC_URL is not set: login links in emails will use whatever address staff last opened. Set it to your custom domain.");
    return { errors, warnings };
  }

  // ---- storage
  const driver = resolveStorageDriver(env);
  if (onVercel && driver !== "supabase")
    errors.push("Vercel's disk is read-only, so logos need Supabase Storage: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  if (env.STORAGE_DRIVER === "supabase" && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY))
    errors.push("STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
  if (env.SUPABASE_URL && !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(env.SUPABASE_URL))
    warnings.push("SUPABASE_URL looks unusual; expected https://<project-ref>.supabase.co");

  // ---- production hygiene
  if (prod && !env.PUBLIC_URL) warnings.push("PUBLIC_URL is not set. Auto-detection works, but setting it to your custom domain (https://...) is more robust behind Cloudflare.");
  if (prod && (env.OWNER_PASSWORD ?? "") === "change-me-owner-123") warnings.push("OWNER_PASSWORD is still the example value.");
  if (env.TRUST_CF_CONNECTING_IP === "true" && !env.PUBLIC_URL) warnings.push("TRUST_CF_CONNECTING_IP=true only makes sense when Cloudflare proxies the site (orange cloud).");
  const loginMode = teamLoginMode(env);
  if (prod && loginMode === "code-email")
    warnings.push("Team login has no password (TEAM_LOGIN_NO_PASSWORD/TEAM_LOGIN_MODE=code-email): anyone who knows a checked-in team's code and a member's email can act as that team. Turn it off after the event.");
  if (prod && loginMode === "email-only")
    warnings.push("TEAM_LOGIN_MODE=email-only: anyone who knows ONE member's email address can sign in as that team (submit, replace logo) once it has checked in. Turn it off after the event.");
  return { errors, warnings };
}
