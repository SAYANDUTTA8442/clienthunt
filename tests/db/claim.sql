-- One mail worker iteration: atomically claim a job, then finish it. Same SQL as src/lib/jobs.ts.
WITH next AS (
  SELECT id FROM mail_jobs
   WHERE (status = 'PENDING' AND run_after <= now())
      OR (status = 'SENDING' AND locked_at < now() - make_interval(secs => 180) AND attempts < 5)
   ORDER BY (type = 'CREDENTIALS') DESC, created_at
   LIMIT 1 FOR UPDATE SKIP LOCKED),
c AS (
  UPDATE mail_jobs j SET status = 'SENDING', locked_at = now(), locked_by = 'w' || :client_id, attempts = j.attempts + 1
    FROM next WHERE j.id = next.id RETURNING j.id)
SELECT count(*) AS got, coalesce(max(id::text), 'none') AS jid FROM c \gset
\if :got
UPDATE mail_jobs SET status = 'SENT', sent_at = now(), locked_at = NULL, locked_by = NULL
 WHERE id = ':jid' AND status = 'SENDING' AND locked_by = 'w' || :client_id;
\endif
