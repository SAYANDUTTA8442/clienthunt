# Deploying Client Hunt: Vercel + Supabase (+ Cloudflare DNS)

```
 teams / projector / staff browsers
            |  HTTPS  (your custom domain; Cloudflare = DNS only, or proxied: see step 7)
            v
   Vercel: Next.js 15 (pages + /api routes)  ---- Transaction pooler :6543 ---->  Supabase Postgres
            |                                                                         ^
            +---- Storage REST (logos, private bucket) ----> Supabase Storage          |
                                                                                       |
   Your computer: mail worker (npm run worker)  ---- Session pooler :5432 ------------+
            |  SMTP
            v
   Institute mail server
```

**Why no Redis / Kubernetes / load balancer.** Vercel already load-balances and scales the web tier. The two things that
usually need Redis are covered by Postgres you already have: rate-limit counters (one atomic upsert per request; about
6,000 hits/second on a laptop-class test machine, against ~20-50 requests/second at your event) and the mail queue
(`SELECT ... FOR UPDATE SKIP LOCKED`). Adding Redis would be one more thing to run and pay for, with no benefit at
200 users.

Do the steps **in order**. Everything marked *(once)* is a one-time setup. Allow about 45 minutes, and do it **at least a
few days before the event**.

---

## 0. What you need

* A Vercel account (Pro is recommended for the event: more function time and no Hobby usage limits), a Supabase account, your domain on Cloudflare.
* Node.js 20+ and this project on your computer (for the one-time setup commands and the mail worker).
* The SMTP details from the institute.

## 1. Create the Supabase project *(once)*

1. supabase.com > **New project**. Region: **Mumbai (ap-south-1)** if your users are in India, and note it. Choose a strong database password and save it.
2. Wait until the project is ready. Then open **Project Settings > Data API** (or **API**) and copy the **Project URL** (`https://<ref>.supabase.co`) and the **`service_role`** key (the secret one; *not* `anon`).
3. Click **Connect** (top bar) and copy two connection strings: **Transaction pooler** (port 6543) and **Session pooler** (port 5432). Put your database password into both.
   *If the password contains `@ : / # ? %`, URL-encode them (`@` = `%40`). Simplest: pick a password with only letters and digits.*
4. Optional but recommended: **Project Settings > Database > SSL**: download the CA certificate, to use as `DATABASE_SSL_CA` (see ENVIRONMENT.md).

## 2. Create the tables *(once)*, from your computer

```bash
npm install
cp .env.worker.example .env      # then fill in DATABASE_URL_SESSION, SESSION_SECRET, OWNER_USERNAME/OWNER_PASSWORD, SMTP...
npm run db:init
```

`db:init` creates every table and the first owner, **using the Session pooler**. It is safe to run again at any time
(nothing is deleted). It also switches on row-level security so nobody can read your tables through Supabase's public
REST endpoint. Check in the Supabase **Table Editor** that the tables exist.

### Moving data from the existing (Docker) database *(only if you already have real data)*

1. Stop the app and the worker so nothing changes while copying.
2. Dump the old database and load it into Supabase:
   ```bash
   docker compose exec -T db pg_dump -U xenith --no-owner --no-privileges clienthunt > backup.sql
   psql "<Session pooler URL>" -f backup.sql
   ```
3. Run `npm run db:init` again. It adds the new tables/columns on top of your data. Duplicate queued mails (if any) are marked
   *CANCELLED* (kept, not deleted); everything else stays as it was.
4. Check the Admin panel shows your teams, then continue. Keep `backup.sql` safe.

## 3. Create the logo storage *(once)*

```bash
# put SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env first
npm run storage:init
```

It creates a **private** bucket named `logos` (limit 4 MB, images only) and proves upload / download / delete work.

Have existing logos in `./uploads`? Copy them (nothing is deleted locally, safe to repeat):

```bash
npm run uploads:migrate -- --dry-run   # shows what would be copied
npm run uploads:migrate                # copies, then checks every logo the database refers to exists
```

> **Logo size is now 4 MB (was 5 MB).** Vercel rejects any request body over 4.5 MB, so the limit had to drop. The form text and the server check both say 4 MB.

## 4. Create the Vercel project *(once)*

1. Push this project to a Git repository (GitHub/GitLab/Bitbucket). `.env` is already git-ignored; **never commit secrets**.
2. Vercel > **Add New > Project** > import the repository. Framework: **Next.js** (auto-detected). Leave build settings as they are.
3. **Settings > Functions > Function Region**: choose **Mumbai (bom1)**, the same area as Supabase (`vercel.json` also requests it). A database in another region adds 100+ ms to every query.
4. **Settings > Environment Variables**: add everything from `.env.vercel.example` (Production and Preview). At minimum:
   `DATABASE_URL` (Transaction pooler), `SESSION_SECRET`, `PUBLIC_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
   Generate the secret with `openssl rand -hex 32`. Mark the secret ones **Sensitive**.
5. **Deploy**. Then open `https://<your-project>.vercel.app/api/health`: it should answer `{"ok":true,"dbMs":...}`.
   If you get `503`, open **Logs**: the message says which setting is wrong (`configuration error`, or a database error).

## 5. Custom domain *(once)*

1. Vercel > **Settings > Domains** > add `portal.yourdomain.com`. Vercel shows the DNS record to create (normally a **CNAME**; for the bare domain an **A** record). **Use exactly the values Vercel shows.**
2. In **Cloudflare > DNS**, add that record. Set **Proxy status = DNS only (grey cloud)**. This is the setup Vercel recommends and the simplest.
3. Wait until Vercel shows the domain as *Valid* (HTTPS certificate is issued automatically).
4. Set `PUBLIC_URL=https://portal.yourdomain.com` in Vercel (and in the worker `.env`) and **redeploy** (Deployments > ... > Redeploy).

## 6. Run the mail worker on your computer

```bash
# .env must contain: DATABASE_URL_SESSION, SESSION_SECRET (same as Vercel!), PUBLIC_URL, SMTP_*, MAIL_FROM
npm run check:env -- --worker      # must say "worker configuration looks good"
npm run worker
```

Leave it running for the whole event (a laptop that will not sleep; or a small always-on machine). What it does:

* Every 10 s it claims due mail jobs **one at a time, atomically** (two workers could run and never send the same job), sends them, and marks them done.
* A failed send is retried after 30 s, 1, 2, 4, 8 minutes (5 attempts), then shows **FAILED** in the admin panel (use *Resend*). A permanent rejection (mailbox does not exist) fails immediately.
* If the worker is killed mid-send, the job's 3-minute lease expires and the next run takes it over.
* Every minute it logs queue health (`pending`, `failed`, oldest waiting job); if mails back up for 5+ minutes it logs a warning.
* `Ctrl+C` stops it cleanly after the current mail.

**Duplicate mails.** Email can never be 100% "exactly once": if the mail server accepts a message and the worker dies a moment before saving "sent", the retry sends it again.
To make that harmless, a retry carries the **same Message-ID** and the credentials mail contains the **same password** (it is derived from the job id), so the leader never ends up with two different passwords. The database also refuses a second unfinished mail of the same kind for one team, so double-clicking *Resend* cannot queue two.

## 7. Cloudflare notes

| Setting | Recommendation |
|---|---|
| Proxy status | **DNS only (grey)** is recommended. Every request goes straight to Vercel, and Vercel sees the real visitor address. |
| If you want the proxy (orange) | SSL/TLS mode **Full (strict)**. Set `TRUST_CF_CONNECTING_IP=true` in Vercel so rate limits and the activity log see real visitor addresses instead of Cloudflare's. Do **not** add "Cache Everything" rules (the app is dynamic and per-user). Turn off Rocket Loader / Auto Minify / Email Obfuscation (they rewrite pages). Expect Vercel's own DDoS features to see Cloudflare, not visitors. |
| `www` or a second hostname | Add it in Vercel Domains, and list it in `ALLOWED_ORIGINS` if people will submit from it. |
| WebSockets / long polling | Not used. The projector polls every 4 s over normal HTTPS. |

## 8. Pre-event checklist (do it the day before)

1. `https://portal.yourdomain.com/api/health` shows `ok`.
2. Sign in as the **owner** at `/staff`. In **SCHEDULE & PROBLEM**: set the three times, paste the PDF link, open `/projector`, and step through the four screens with the pin buttons. Set it back to **AUTO**.
3. Create the staff accounts (desk, evaluators). Scan a test QR at `/gate` from a phone (camera needs HTTPS: you have it).
4. Run the CSV import; confirm the QR mails arrive (worker running).
5. **Load test** (below) against a *preview/staging* deployment, never the event database.
6. Supabase: **Project Settings > Billing/Usage**: confirm the plan's connection limit and database size are comfortable (see capacity notes).
7. Optional hardening in the Supabase SQL editor: `ALTER ROLE postgres SET statement_timeout = '15s';` stops any runaway query.

## 9. Load testing

**A. Database layer (can run anywhere, needs `psql` + `pgbench`):** proves the mail queue claims every job exactly once with 40 parallel workers, that 100 simultaneous "queue this mail" calls leave exactly one job, that 200 clients never lose a rate-limit hit, and gives a 200-client mix of the app's real queries.

```bash
PGURL="<STAGING session-pooler or local url>" bash tests/db/run-db-load.sh
```

**B. Full HTTP test (200 teams logging in, refreshing, submitting logos), against a staging deployment + staging Supabase project:**

```bash
# staging env vars in .env (DATABASE_URL_SESSION etc. pointing at STAGING)
npm run loadtest:seed -- --yes --teams=200
LOAD_URL=https://<staging>.vercel.app LOAD_TEAMS=200 LOAD_RAMP_S=30 LOAD_DURATION_S=180 npm run loadtest
npm run loadtest:cleanup -- --yes
```

On staging, open the submission window first (owner sets "opens" in the past). It prints p50/p95/p99 per endpoint and fails if more than 1% of requests error or a p95 exceeds 1.5 s. Tell Vercel support or switch off *Attack Challenge Mode* first if your single test machine gets challenged. **Never seed test teams into the event database** (they would show on the projector).

## 10. Event day

* Keep the worker running; watch its log for `mail queue is backing up`.
* Vercel > **Logs** (filter on `error`): every line is JSON with `level`, `msg`, request details. Search for `slow query`, `rate limiter failed`, `unhandled request error`.
* Admin > **ACTIVITY LOG** shows all logins, check-ins, submissions, scores and owner changes live; export CSV afterwards.
* If a projector screen misbehaves, the owner can pin a screen in **SCHEDULE & PROBLEM**.

## 11. Rolling back

* **Code**: Vercel > Deployments > pick the previous one > **Promote to Production** (instant).
* **Database**: every schema change is additive and idempotent. The previous code version still works against the new schema (new columns are optional, new tables are unused by old code), except that old code would store logos on its own disk.
* **Storage**: logos are never deleted by migration; the local `uploads` folder is left untouched.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `/api/health` is 503, logs say `Invalid configuration` | A required variable is missing or `SESSION_SECRET` is short/placeholder. Fix in Vercel and redeploy. |
| `password authentication failed` | Wrong database password, or special characters not URL-encoded. User must be `postgres.<project-ref>`. |
| `timeout exceeded when trying to connect` / `Max client connections` | Too many connections for the plan. Lower `DB_POOL_MAX`, confirm you are on the **6543** URL, or upgrade the Supabase compute size. |
| Logo upload says storage failed | Run `npm run storage:init` locally with the same Supabase variables; check the bucket exists and the key is the `service_role` key. |
| Upload fails with 413 | File over 4 MB. |
| Emails say the wrong link | Set `PUBLIC_URL` in the **worker** `.env`. |
| Everyone shows the same IP in the log (Cloudflare IPs) | You proxied through Cloudflare: set `TRUST_CF_CONNECTING_IP=true`. |
| Cross-site request blocked (403) when posting from a second hostname | Add it to `ALLOWED_ORIGINS`. |
| Worker exits immediately | `npm run check:env -- --worker` lists what is missing. |
