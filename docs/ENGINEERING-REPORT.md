# Xenith ClientHunt: production build audit

Next.js 15.5.29 · Node 22.23 (Linux sandbox) · Postgres 16 · TypeScript 6.0.3. No secret values appear in this report.

## A. Initial findings

| # | Issue | Root cause | Severity |
|---|---|---|---|
| A | `next build` failed: `UnhandledSchemeError` for `node:fs/promises`, `node:path` | `env.ts` imported `storageDriver` from `storage.ts` (filesystem). `instrumentation.ts` loads `env.ts` and Next compiles it for more than one runtime. | Critical (build-blocking) |
| B | `TS2783` at `scripts/check-env.ts:6` | `{ NODE_ENV: "production", ...process.env }`: with `@types/node` 26, `ProcessEnv.NODE_ENV` is required, so the spread always overwrites | High (fails tsc and the build's type check) |
| C | e2e harness contradicted itself | The "partial attendance" step checked in Gamma Gang, while later assertions require Gamma unchecked | Medium (test-only) |
| D | SSRF guard let private IPv4 through in several IPv6 spellings (`::ffff:7f00:1`, `64:ff9b::…`, `2002:…`) | String-prefix matching on IPv6 | Medium |
| E | `/api/logo/[teamId]` and `/api/admin/teams/[id]/resend` passed unvalidated ids to Postgres (error 22P02, a 500) | Missing UUID check (sibling routes had it) | Low |
| F | JWT verification did not pin the algorithm | Defense in depth only (a symmetric key already restricts jose to HMAC) | Low |
| G | `check:env` could not enforce the Vercel storage rule on a copy of Vercel variables | `VERCEL` is unset locally | Low |

Issues A and B were claimed fixed but were present in the supplied zip.

## B. Changes

| File | Change |
|---|---|
| `src/lib/storagedriver.ts` (new) | Pure `resolveStorageDriver`, single source of truth |
| `src/lib/env.ts` | Uses it; no longer reaches `storage.ts` |
| `src/lib/storage.ts` | `storageDriver()` delegates (API unchanged) |
| `scripts/check-env.ts` | Spread order fixed; opt-in `--vercel` flag |
| `docs/ENVIRONMENT.md` | Documents `--vercel` |
| `src/lib/safefetch.ts` | `isPrivateIp` parses IPv6 into groups; handles mapped, NAT64, 6to4, Teredo, ULA, link-local, multicast |
| `src/lib/ids.ts` (new), logo route, resend route | `isUuid` check returns 404 |
| `src/lib/auth.ts` | `algorithms: ["HS256"]` |
| `tests/e2e.run.ts` | One block relocated (content unchanged) |
| `tests/boundaries.test.ts` (new) | Import-graph guard (client modules, env.ts, instrumentation, middleware) |
| `tests/hardening.test.ts` (new) | Driver resolution, env validation, check-env script, file names, storage errors, SSRF, UUIDs |

`import "server-only"` was deliberately not added: `db.ts` and `storage.ts` are also loaded by CLI scripts and tests under plain Node, where that package throws without `--conditions=react-server`. The boundary test gives the same guarantee. If a client module imported them, the build would fail rather than leak.

## C. Verification (all executed)

| Verification | Result | Evidence |
|---|---|---|
| Webpack compilation | Pass | `Compiled successfully`; both original bugs reintroduced on purpose were caught |
| TypeScript | Pass | `tsc --noEmit` exit 0 |
| Environment validation | Pass | `check:env` fails clearly on bad input, passes on good, `--vercel` enforces Supabase, no secrets echoed |
| ESLint | Not run | Not configured in the project; nothing was disabled |
| Unit tests | Pass | 53 of 53 |
| Integration / e2e | Pass | 26 of 26 groups: real Postgres, built app, worker, SMTP sink |
| Database | Pass | `db:init` twice (idempotent); pgbench: 3000 jobs claimed once, dedupe 1 job, 10,000 rate-limit hits exact, 0 failed transactions |
| Production build | Pass | 11/11 static pages, clean `.next` |
| Security checks | Pass | No secrets or `node:` modules in `.next/static`, none baked into server bundles; forged `alg=none` and wrong-key cookies 401; cross-site POST 403; headers present |

## D. Remaining risks

1. SSRF: DNS is resolved then fetched separately, so DNS rebinding is possible. The response body is not returned (blind), and pinning the resolved IP would need an HTTP agent change.
2. `npm audit`: postcss 8.4.31 is pinned by next 15.5.29. The only fix is Next 16 (major). Likely build-time only; not tested.
3. CSP has no `script-src` (by design, so inline scripts keep working).
4. Database TLS is encrypted but unverified unless `DATABASE_SSL_CA` is set.
5. The rate limiter fails open if the database errors (documented in code).
6. `SESSION_SECRET`: runtime accepts 16+ characters, env validation requires 32+ in production; startup check fails fast.
7. Minimum Node version for `--env-file-if-exists` not verified; tested on Node 22.23.

Not verified: live Supabase Storage (mock server only), bucket privacy in the dashboard, a real Vercel deploy, institute SMTP, Windows PowerShell 5.1.

## E. Deployment readiness: CONDITIONALLY READY

Required: set Vercel variables (`DATABASE_URL` transaction pooler 6543, `SESSION_SECRET` 32+ chars, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `PUBLIC_URL`) and validate with `npm run check:env -- --vercel`; run `db:init` and `storage:init` against Supabase; smoke-test a Preview deploy with real Storage and SMTP; run the mail worker on a separate always-on machine.
