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

## F. Feature additions (after the audit)

| Feature | Files | Notes |
|---|---|---|
| Team login modes (`TEAM_LOGIN_MODE=password\|code-email\|email-only`; legacy `TEAM_LOGIN_NO_PASSWORD=true`) | `src/lib/teamlogin.ts`, `src/app/api/login/route.ts`, `LoginForm.tsx`, `login/page.tsx`, `env.ts` | Default stays `password`. Every mode still needs check-in. Production warns when relaxed. |
| Admin can edit any team (name, semester, members, leader) | `src/app/api/admin/teams/[id]/route.ts`, `TeamEditor.tsx`, `AdminPanel.tsx`, `src/lib/teamdata.ts` | Exactly one leader enforced; code, QR, check-in, password, submission and marks are never touched; audited as `TEAM_UPDATED` without emails. |
| On-spot registration (no check-in) | `src/app/register/page.tsx`, `RegisterForm.tsx`, `src/app/api/register/route.ts`, `src/lib/onspot.ts`, `src/app/api/admin/onspot/route.ts` | Closed until an admin opens it. Team is created checked in, everyone present, signed in immediately; credentials mail queued. Rate limited (5 per 10 min per IP, 300 per hour overall). Duplicate name and already-registered emails refused without revealing which email. No schema change: on-spot teams are marked by `source_key LIKE 'onspot:%'`. |

**Defect found and fixed (introduced by my own earlier work):** `getTeam()` required `password_hash IS NOT NULL`, which is only set when the credentials mail is processed. In the no-password login modes, `/api/login` returned 200 but the session was rejected until then. `getTeam()` now only needs the hash in `password` mode (and never for on-spot teams). Verified live: `/dashboard` returns 200 for a checked-in team with no hash in `email-only` mode.

**Contract note:** the `site` object returned by `/api/admin/teams` is asserted exactly by the existing e2e suite, so it was left unchanged; the browser builds the register URL from `site.base`.

| Admin-entered submissions (link, image or both; manual time) | `src/app/api/admin/teams/[id]/submission/route.ts`, `src/lib/adminsubmission.ts`, `AdminSubmission.tsx`, `AdminPanel.tsx` (new ENTER SUBMISSION tab and a SUBMISSION button per team), `db/schema.sql` | Skips the open/closed window, rate limit, live-link check, GitHub-only rule, Drive verification and the 4 MB cap (8 MB here). Kept for safety: links must be http(s); images must really be PNG/JPG/GIF/WebP (checked by content; SVG refused). Time override sets both first-submitted (leaderboard order) and last-updated; left empty on an existing entry it keeps first-submitted and stamps last-updated with now. Audited as `SUBMISSION_SAVED` with `byAdmin`. Admin-entered links are stored as `VERIFIED` (the admin vouches; the server does not fetch them, so there is no SSRF surface). |

**Schema change (required by this feature, idempotent):** `submissions.project_url`, `project_kind`, `project_check`, `logo_mode`, `logo_check` are now nullable so a link-only or image-only entry is valid. **Existing databases (including Supabase) must run `npm run db:init` once after deploying.** Readers were made null-safe (admin team table, CSV export, the team's own submit page).

Verification after these additions: `tsc` clean, 58 of 58 unit tests, 28 of 28 e2e groups, production build compiles. The migration was also run twice against a database holding the old schema.

Remaining risks specific to these features: on-spot registration is an open public form while enabled (rate limiting only, no CAPTCHA); relaxed login modes depend on emails (and codes) staying private.
