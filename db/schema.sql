-- Client Hunt portal schema. Safe to run repeatedly (npm run db:init).

CREATE TABLE IF NOT EXISTS teams (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,            -- e.g. CH-7K2P
  name            text NOT NULL,
  semester        text,
  qr_token        text NOT NULL UNIQUE,            -- random secret inside the check-in QR
  checked_in_at   timestamptz,                     -- set once by the gate scan => QR is single use
  password_hash   text,
  password_set_at timestamptz,
  source_key      text NOT NULL UNIQUE,            -- dedupe key from the old portal
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS members (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id   uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name      text NOT NULL,
  email     text NOT NULL,                         -- always lower-case
  phone     text,
  is_leader boolean NOT NULL DEFAULT false
);
-- who actually walked in at the gate: NULL = team not checked in yet (or checked in before this feature)
ALTER TABLE members ADD COLUMN IF NOT EXISTS attended boolean;
CREATE INDEX IF NOT EXISTS members_team_idx  ON members(team_id);
CREATE INDEX IF NOT EXISTS members_email_idx ON members(email);

CREATE TABLE IF NOT EXISTS mail_jobs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id    uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('QR','CREDENTIALS')),
  status     text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED')),
  attempts   int  NOT NULL DEFAULT 0,
  last_error text,
  run_after  timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz
);
CREATE INDEX IF NOT EXISTS mail_jobs_pending_idx ON mail_jobs(status, run_after);

CREATE TABLE IF NOT EXISTS submissions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id        uuid NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  project_url    text NOT NULL,
  project_kind   text NOT NULL CHECK (project_kind IN ('GITHUB','WEBSITE')),
  project_check  text NOT NULL CHECK (project_check IN ('VERIFIED','UNVERIFIED')),
  logo_mode      text NOT NULL CHECK (logo_mode IN ('UPLOAD','DRIVE')),
  logo_path      text,                             -- file name inside UPLOAD_DIR/logos
  logo_drive_url text,
  logo_check     text NOT NULL CHECK (logo_check IN ('VERIFIED','UNVERIFIED')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Admin-entered submissions may carry only a project link or only an image, so these columns are nullable.
-- (Team submissions through /api/submit always fill them. The CHECK constraints still apply to non-null values.)
ALTER TABLE submissions ALTER COLUMN project_url DROP NOT NULL;
ALTER TABLE submissions ALTER COLUMN project_kind DROP NOT NULL;
ALTER TABLE submissions ALTER COLUMN project_check DROP NOT NULL;
ALTER TABLE submissions ALTER COLUMN logo_mode DROP NOT NULL;
ALTER TABLE submissions ALTER COLUMN logo_check DROP NOT NULL;

CREATE TABLE IF NOT EXISTS checkin_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id    uuid REFERENCES teams(id) ON DELETE SET NULL,
  result     text NOT NULL,                        -- OK | ALREADY_USED | INVALID
  token_hint text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);

-- Staff accounts. Roles: owner, admin, desk (check-in only), eval_web, eval_graphics.
CREATE TABLE IF NOT EXISTS staff_users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username        text NOT NULL UNIQUE CHECK (username = lower(username)),
  display_name    text NOT NULL,
  role            text NOT NULL CHECK (role IN ('owner','admin','desk','eval_web','eval_graphics')),
  password_hash   text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  session_version int NOT NULL DEFAULT 1,      -- bumped on password/role/active change => old sessions die
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  last_login_at   timestamptz
);

-- One mark per team per category. Half points allowed.
--   DEMO     demonstration, out of 10  (admin / owner only)
--   WEB      website / GitHub link, out of 25  (web evaluator)
--   GRAPHICS logo, out of 15  (graphics evaluator)
CREATE TABLE IF NOT EXISTS scores (
  team_id        uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  category       text NOT NULL CHECK (category IN ('DEMO','WEB','GRAPHICS')),
  marks          numeric(4,1) NOT NULL,
  scored_by      uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  scored_by_name text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, category),
  CONSTRAINT scores_range CHECK (
    marks >= 0 AND (marks * 2) = round(marks * 2) AND (
      (category = 'DEMO'     AND marks <= 10) OR
      (category = 'WEB'      AND marks <= 25) OR
      (category = 'GRAPHICS' AND marks <= 15))
  )
);

-- Upgrade path: earlier versions kept demonstration marks in "evaluations".
DO $$
BEGIN
  IF to_regclass('public.evaluations') IS NOT NULL THEN
    INSERT INTO scores(team_id, category, marks, scored_by_name, updated_at)
      SELECT team_id, 'DEMO', marks, evaluated_by, updated_at FROM evaluations
      ON CONFLICT DO NOTHING;
    DROP TABLE evaluations;
  END IF;
END $$;

-- Activity log: one row per thing that happens (logins, check-ins, submissions, scoring, owner changes,
-- projector phase changes...). Append-only; the app never updates or deletes rows.
CREATE TABLE IF NOT EXISTS activity_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  actor_type text NOT NULL CHECK (actor_type IN ('STAFF','TEAM','SYSTEM','ANON')),
  actor_id   text,
  actor_name text,
  action     text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip         text
);
CREATE INDEX IF NOT EXISTS activity_log_at_idx ON activity_log(at DESC);
CREATE INDEX IF NOT EXISTS activity_log_action_idx ON activity_log(action);

-- =====================================================================================================
-- Production hardening (Vercel + Supabase). Everything below is additive and safe to re-run; no row is
-- deleted and no existing column is changed.
-- =====================================================================================================

-- ---- mail queue: leases, so a job is claimed atomically and a crashed worker's job is recovered ----
ALTER TABLE mail_jobs ADD COLUMN IF NOT EXISTS locked_at timestamptz;   -- when the current attempt started
ALTER TABLE mail_jobs ADD COLUMN IF NOT EXISTS locked_by text;          -- which worker holds it

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'mail_jobs_status_check' AND conrelid = 'public.mail_jobs'::regclass
                   AND pg_get_constraintdef(oid) LIKE '%SENDING%') THEN
    ALTER TABLE mail_jobs DROP CONSTRAINT IF EXISTS mail_jobs_status_check;
    ALTER TABLE mail_jobs ADD CONSTRAINT mail_jobs_status_check
      CHECK (status IN ('PENDING','SENDING','SENT','FAILED','CANCELLED'));
  END IF;
END $$;

-- At most ONE unfinished job per team and mail type, so a double-click on "resend" or a repeated scan can
-- never queue two mails. Older duplicate PENDING rows are marked CANCELLED (kept, never deleted).
UPDATE mail_jobs SET status = 'CANCELLED', last_error = 'duplicate of an earlier queued job'
 WHERE status = 'PENDING'
   AND id NOT IN (SELECT DISTINCT ON (team_id, type) id FROM mail_jobs
                   WHERE status IN ('PENDING','SENDING') ORDER BY team_id, type, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS mail_jobs_active_uniq ON mail_jobs(team_id, type) WHERE status IN ('PENDING','SENDING');
CREATE INDEX IF NOT EXISTS mail_jobs_team_type_idx ON mail_jobs(team_id, type, created_at DESC);
CREATE INDEX IF NOT EXISTS mail_jobs_lease_idx ON mail_jobs(locked_at) WHERE status = 'SENDING';

-- ---- distributed rate limiting (replaces the per-process Map; works across any number of Vercel instances) ----
-- UNLOGGED = no write-ahead log, so it is fast; losing it in a database crash only resets the counters.
CREATE UNLOGGED TABLE IF NOT EXISTS rate_limits (
  key          text        NOT NULL,
  window_start timestamptz NOT NULL,
  hits         int         NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits(window_start);

-- ---- lock the tables away from Supabase's public REST API (PostgREST) ----
-- The app talks to Postgres directly as the table owner, which ignores RLS, so it is unaffected. Without
-- this, anyone holding your project's public "anon" key could read these tables over the REST endpoint.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['teams','members','mail_jobs','submissions','checkin_log','settings',
                           'staff_users','scores','activity_log','rate_limits'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated';
  END IF;
END $$;
