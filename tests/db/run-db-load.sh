#!/usr/bin/env bash
# Database-level checks with pgbench, against ANY Postgres (local docker, or a Supabase SESSION/direct connection).
# They prove the queue/limiter SQL is correct under heavy parallelism and show how the query mix performs.
# Usage:  PGURL="postgresql://user:pass@host:5432/db" bash tests/db/run-db-load.sh
# NOTE: needs a scratch/staging database - it creates and deletes teams named MQ-*/LT-* and clears mail_jobs.
set -euo pipefail
: "${PGURL:?set PGURL to a STAGING database (never the event database)}"
HERE="$(cd "$(dirname "$0")" && pwd)"
psql "$PGURL" -v ON_ERROR_STOP=1 -q -f "$HERE/../../db/schema.sql" >/dev/null 2>&1
psql "$PGURL" -v ON_ERROR_STOP=1 -q <<'SQL'
DELETE FROM teams WHERE code LIKE 'MQ-%' OR code LIKE 'LT-%';
INSERT INTO teams(code,name,qr_token,source_key,checked_in_at,password_hash) SELECT 'LT-'||g,'LT '||g,'lt'||g||repeat('y',22),'ltsrc'||g,now(),'x' FROM generate_series(1,120) g;
INSERT INTO members(team_id,name,email,is_leader) SELECT id,'L','lead'||substr(code,4)||'@load.test',true FROM teams WHERE code LIKE 'LT-%';
INSERT INTO teams(code,name,qr_token,source_key) SELECT 'MQ-'||g,'MQ '||g,'mq'||g||repeat('z',22),'mqsrc'||g FROM generate_series(1,1500) g;
INSERT INTO teams(code,name,qr_token,source_key) VALUES ('LT-DEDUPE','d','dd'||repeat('q',24),'dedupe');
INSERT INTO mail_jobs(team_id,type) SELECT id,'QR' FROM teams WHERE code LIKE 'MQ-%';
INSERT INTO mail_jobs(team_id,type) SELECT id,'CREDENTIALS' FROM teams WHERE code LIKE 'MQ-%';
DELETE FROM rate_limits WHERE key='lt:hot';
SQL
PB="pgbench -n -M simple"
echo "== A) 40 workers claim 3000 mail jobs: each must be claimed exactly once"
$PB -f "$HERE/claim.sql" -c 40 -j 4 -t 100 "$PGURL" | grep -E "actually|tps"
psql "$PGURL" -tA -c "SELECT 'SENT='||count(*) FILTER (WHERE status='SENT')||' other='||count(*) FILTER (WHERE status<>'SENT')||' max_attempts='||max(attempts) FROM mail_jobs WHERE team_id IN (SELECT id FROM teams WHERE code LIKE 'MQ-%')"
echo "== B) 100 clients queue the same mail: exactly 1 job must exist"
$PB -f "$HERE/enqueue.sql" -c 100 -j 4 -t 5 "$PGURL" | grep -E "actually"
psql "$PGURL" -tA -c "SELECT 'jobs='||count(*) FROM mail_jobs WHERE team_id=(SELECT id FROM teams WHERE code='LT-DEDUPE')"
echo "== C) 200 clients x 50 hits on one rate-limit key: expect exactly 10000 recorded"
$PB -f "$HERE/ratelimit.sql" -c 200 -j 8 -t 50 "$PGURL" | grep -E "actually|tps"
psql "$PGURL" -tA -c "SELECT 'hits='||sum(hits) FROM rate_limits WHERE key='lt:hot'"
echo "== D) 200 clients, realistic query mix, 30 s"
$PB -f "$HERE/hot_paths.sql" -c 200 -j 8 -T 30 -r "$PGURL" | grep -E "failed|latency average|tps"
psql "$PGURL" -v ON_ERROR_STOP=1 -q -c "DELETE FROM teams WHERE code LIKE 'MQ-%' OR code LIKE 'LT-%'; DELETE FROM activity_log WHERE actor_name LIKE 'LT-%'; DELETE FROM rate_limits WHERE key LIKE 'lt:%' OR key LIKE 'login:%' OR key LIKE 'submit:%';"
echo "cleaned up."
