# Environment variable reference

Three places read variables: the **web app on Vercel**, the **mail worker** on your own computer, and **local development**.
Check a set before you use it: `npm run check:env` (web) or `npm run check:env -- --worker` (worker) reads your `.env` and reports problems. Add `-- --vercel` (`npm run check:env -- --vercel`) when you are checking the variables you will paste into Vercel: it then enforces what Vercel requires, such as Supabase Storage.
The web app also checks itself at start-up and refuses to run in production with a missing database URL or a weak `SESSION_SECRET`.

| Variable | Web (Vercel) | Worker | What it is |
|---|:-:|:-:|---|
| `DATABASE_URL` | required | fallback | Postgres connection. **On Vercel: Supabase *Transaction* pooler, port 6543.** Locally: the Docker URL. Special characters in the password must be URL-encoded (`@` -> `%40`, `#` -> `%23`, `/` -> `%2F`). |
| `DATABASE_URL_SESSION` | - | required | Supabase **Session** pooler, port 5432. Used by the worker and by `db:init`, `owner:reset`, `uploads:migrate`, `loadtest:*`. Falls back to `DATABASE_URL` if unset. |
| `DATABASE_SSL_CA` | optional | optional | PEM text of Supabase's CA certificate (Project Settings > Database > SSL). If set, the database certificate is fully verified; if not, the connection is encrypted but the certificate is not verified. Use `\n` for line breaks in a one-line variable. |
| `DB_POOL_MAX` | optional (3) | - | Max database connections **per Vercel instance** (1-20). Total = instances x this. Keep it small: the pooler, not your app, multiplexes. |
| `DB_SCRIPT_POOL_MAX` | - | optional (2) | Same, for the worker and scripts. |
| `DB_CONNECT_TIMEOUT_MS` / `DB_QUERY_TIMEOUT_MS` | optional | optional | Fail fast instead of hanging: defaults 8000 / 20000. |
| `SESSION_SECRET` | required | required | Signs login cookies **and** (with the job id) derives the password in credentials emails. 32+ random characters (`openssl rand -hex 32`). **Web and worker must have the same value.** Changing it logs everyone out and changes the passwords any retried mail would carry. |
| `MAIL_PASSWORD_KEY` | optional | optional | If set (same on both), used instead of `SESSION_SECRET` for deriving mail passwords. Lets you rotate `SESSION_SECRET` without touching mail. |
| `PUBLIC_URL` | recommended | recommended | Your custom domain, origin only, e.g. `https://portal.yourdomain.com`. Used for the projector QR, admin links and the login link in emails. If unset the app auto-detects it from the request, which works but is less robust behind a proxy. **Set it on the worker too**: the worker has no request to detect from. |
| `SUPABASE_URL` | required on Vercel | for `uploads:migrate` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | required on Vercel | for `uploads:migrate` | The **secret** `service_role` key. Server-side only; never prefix it `NEXT_PUBLIC_`. It bypasses all Supabase security, so treat it like a database password. |
| `SUPABASE_STORAGE_BUCKET` | optional (`logos`) | optional | Bucket name. Private. Created by `npm run storage:init`. |
| `STORAGE_DRIVER` | optional | - | `supabase` or `local`. Default: `supabase` when both Supabase variables exist, otherwise `local`. On Vercel it must resolve to `supabase` (its disk is read-only). |
| `UPLOAD_DIR` | local only | - | Folder for the local driver (default `./uploads`). Also where `uploads:migrate` reads old logos from. |
| `OWNER_USERNAME`, `OWNER_PASSWORD` | first run only | first run only | The first owner account, created by `npm run db:init` if no owner exists. Not needed at runtime. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | - | required | Institute mail server. Only the worker sends mail. |
| `PROBLEM_REVEAL_AT`, `SUBMISSION_OPENS_AT`, `SUBMISSION_CLOSES_AT` | optional | optional | Initial event times (ISO with offset, e.g. `2026-12-12T19:30:00+05:30`). Once the owner saves times in the admin panel, those win. |
| `TRUST_CF_CONNECTING_IP` | optional | - | `true` only when Cloudflare **proxies** the site (orange cloud). Then the visitor address for rate limits and the activity log is read from `CF-Connecting-IP`. Never set it otherwise: the header could then be forged. |
| `ALLOWED_ORIGINS` | optional | - | Comma-separated extra hostnames allowed to make state-changing requests (e.g. `www.yourdomain.com`). The primary host is always allowed. |
| `LOG_LEVEL` | optional (`info`) | optional | `debug`, `info`, `warn`, `error`. |
| `LOG_JSON` | optional | optional | `1` forces JSON log lines outside production. In production they are always JSON. |

## Which URL goes where (Supabase connection strings)

| Connection | Host : port | Used by | Why |
|---|---|---|---|
| **Transaction pooler** | `...pooler.supabase.com:6543` | Vercel (`DATABASE_URL`) | Hundreds of short-lived serverless instances share a small pool of real connections. A connection is lent only for the length of one transaction. |
| **Session pooler** | `...pooler.supabase.com:5432` | worker, scripts (`DATABASE_URL_SESSION`) | A long-running process keeps one connection per client; works over IPv4. |
| Direct | `db.<ref>.supabase.co:5432` | not used | IPv6-only on the free plan, and no pooling. |

The user name in both pooler URLs is `postgres.<project-ref>` (with the dot). Always connect as that owner role: the tables are protected with row-level security that the owner bypasses, but any other role would be locked out.

## Variables the app sets itself (do not set)

`VERCEL`, `NODE_ENV`, `NEXT_RUNTIME`, `x-vercel-*` headers. The start-up check uses `VERCEL` to know it must have Supabase Storage.
