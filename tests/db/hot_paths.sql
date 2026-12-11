-- A rough "team at the event" mix of the app's real queries. Run with several clients (see run-db-load.sh).
\set tid random(1, 120)
\set pick random(1, 100)
\if :pick <= 40
-- 40%: every page load -> getTeam()
SELECT id, code, name, semester, checked_in_at FROM teams WHERE id = (SELECT id FROM teams WHERE code = 'LT-' || :tid) AND checked_in_at IS NOT NULL AND password_hash IS NOT NULL;
\elif :pick <= 70
-- 30%: dashboard / submit page / countdown -> all event settings in one query
SELECT key, value FROM settings WHERE key = ANY(ARRAY['briefTitle','problemStatementUrl','problemStatementAt','submissionOpensAt','submissionClosesAt','screenOverride','lastPhase']);
\elif :pick <= 80
-- 10%: login lookup + rate limit upsert + activity log line
SELECT t.id, t.name, t.code, t.password_hash, t.checked_in_at FROM teams t WHERE t.code = 'LT-' || :tid AND EXISTS (SELECT 1 FROM members m WHERE m.team_id = t.id AND m.email = 'lead' || :tid || '@load.test');
INSERT INTO rate_limits(key, window_start, hits) VALUES ('login:' || :tid, to_timestamp(floor(extract(epoch FROM now()) / 300.0::float8) * 300.0::float8), 1) ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1 RETURNING hits;
INSERT INTO activity_log(actor_type, actor_name, action, detail, ip) VALUES ('TEAM', 'LT-' || :tid, 'TEAM_LOGIN', '{}', '10.0.0.1');
\elif :pick <= 90
-- 10%: projector poll
SELECT count(*)::int AS total, count(checked_in_at)::int AS checked_in, (SELECT count(*)::int FROM submissions) AS submitted FROM teams;
SELECT t.name, s.created_at AS submitted_at FROM teams t LEFT JOIN submissions s ON s.team_id = t.id WHERE t.checked_in_at IS NOT NULL ORDER BY s.created_at NULLS LAST, lower(t.name);
\else
-- 10%: a team submits (upsert) + rate limit + activity line
INSERT INTO rate_limits(key, window_start, hits) VALUES ('submit:' || :tid, to_timestamp(floor(extract(epoch FROM now()) / 600.0::float8) * 600.0::float8), 1) ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1 RETURNING hits;
INSERT INTO submissions(team_id, project_url, project_kind, project_check, logo_mode, logo_path, logo_check) SELECT id, 'https://github.com/a/b', 'GITHUB', 'VERIFIED', 'UPLOAD', code || '-1.png', 'VERIFIED' FROM teams WHERE code = 'LT-' || :tid ON CONFLICT (team_id) DO UPDATE SET project_url = EXCLUDED.project_url, updated_at = now();
INSERT INTO activity_log(actor_type, actor_name, action, detail, ip) VALUES ('TEAM', 'LT-' || :tid, 'SUBMISSION_SAVED', '{"resubmission":true}', '10.0.0.1');
\endif
