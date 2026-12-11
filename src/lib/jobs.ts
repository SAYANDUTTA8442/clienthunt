import { hostname } from "node:os";
import bcrypt from "bcryptjs";
import { q, q1 } from "./db";
import { derivePassword } from "./codes";
import { qrPng } from "./qr";
import { sendCredentialsMail, sendQrMail } from "./mail";
import { emailBaseUrl } from "./siteurl";
import { errorFields, logger } from "./log";
import { PermanentJobError, backoffSeconds, isPermanentMailError, messageIdFor, type JobKind } from "./jobrules";

export { PermanentJobError, backoffSeconds, isPermanentMailError, messageIdFor };

/*
 * Mail queue (table mail_jobs), processed by the local worker. Design:
 *
 *  - CLAIM is one atomic statement (UPDATE .. WHERE id = (SELECT .. FOR UPDATE SKIP LOCKED)). Two workers can
 *    never get the same job, and no transaction is held open while an email is being sent (important with a
 *    pooled database, and it means a slow SMTP server never blocks the database).
 *  - A claimed job is a LEASE: status SENDING, locked_at, locked_by. If the worker dies mid-send, the lease
 *    expires after LEASE_SECONDS and another run picks the job up again.
 *  - Every claim counts as an attempt, so a job that keeps crashing the worker can't loop forever.
 *  - Failures retry with exponential backoff (30 s, 1, 2, 4, 8 min) up to MAX_ATTEMPTS; a permanent SMTP
 *    rejection (5xx, bad recipient) fails at once.
 *  - Finishing a job is "fenced": it only succeeds for the worker that still holds the lease.
 *  - DUPLICATES: email is at-least-once - if the SMTP server accepts a message and the worker dies before it
 *    can write "SENT", the retry sends it again. To make that harmless the Message-ID is the same on every
 *    retry of one job, and the CREDENTIALS password is derived from the job id (same password each time).
 *    The database also allows only one unfinished job per team+type, so double clicks never double-queue.
 */

export const MAX_ATTEMPTS = 5;
export const LEASE_SECONDS = 180;

export type Job = { id: string; team_id: string; type: JobKind; attempts: number };
export const workerId = () => `${hostname()}-${process.pid}`;
type TeamCtx = {
  id: string; code: string; name: string; qr_token: string; checked_in_at: Date | null;
  leader_name: string; leader_email: string;
};

function passwordKey(): string {
  const k = process.env.MAIL_PASSWORD_KEY || process.env.SESSION_SECRET;
  if (!k || k.length < 16) throw new PermanentJobError("SESSION_SECRET (or MAIL_PASSWORD_KEY) must be set for the mail worker");
  return k;
}

// ---------------------------------------------------------------------------------------- queue operations

/** Atomically takes the next due job (or an expired lease) and marks it SENDING for this worker. */
export async function claimJob(worker: string): Promise<Job | null> {
  return q1<Job>(
    `WITH next AS (
       SELECT id FROM mail_jobs
        WHERE (status = 'PENDING' AND run_after <= now())
           OR (status = 'SENDING' AND locked_at < now() - make_interval(secs => $2) AND attempts < $3)
        ORDER BY (type = 'CREDENTIALS') DESC, created_at      -- gate-day credentials first
        LIMIT 1
        FOR UPDATE SKIP LOCKED)
     UPDATE mail_jobs j
        SET status = 'SENDING', locked_at = now(), locked_by = $1, attempts = j.attempts + 1
       FROM next WHERE j.id = next.id
     RETURNING j.id, j.team_id, j.type, j.attempts`,
    [worker, LEASE_SECONDS, MAX_ATTEMPTS],
  );
}

/** Expired leases whose retries are already used up become FAILED (visible in the admin panel) instead of hanging. */
export async function reapExpiredJobs(): Promise<number> {
  const rows = await q(
    `UPDATE mail_jobs SET status = 'FAILED', locked_at = NULL, locked_by = NULL,
            last_error = 'The worker stopped while sending this and no retries are left. Use Resend.'
      WHERE status = 'SENDING' AND locked_at < now() - make_interval(secs => $1) AND attempts >= $2
      RETURNING id`,
    [LEASE_SECONDS, MAX_ATTEMPTS],
  );
  if (rows.length) logger.warn("mail jobs failed after lost worker", { count: rows.length });
  return rows.length;
}

type Outcome = { kind: "sent" } | { kind: "skipped"; reason: string } | { kind: "retry"; error: string; after: number } | { kind: "failed"; error: string };

async function finishJob(job: Job, worker: string, o: Outcome): Promise<boolean> {
  const fence = "WHERE id = $1 AND status = 'SENDING' AND locked_by = $2";
  let rows: unknown[];
  if (o.kind === "sent")
    rows = await q(`UPDATE mail_jobs SET status='SENT', sent_at=now(), last_error=NULL, locked_at=NULL, locked_by=NULL ${fence} RETURNING 1`, [job.id, worker]);
  else if (o.kind === "skipped")
    rows = await q(`UPDATE mail_jobs SET status='CANCELLED', last_error=$3, locked_at=NULL, locked_by=NULL ${fence} RETURNING 1`, [job.id, worker, o.reason]);
  else if (o.kind === "failed")
    rows = await q(`UPDATE mail_jobs SET status='FAILED', last_error=$3, locked_at=NULL, locked_by=NULL ${fence} RETURNING 1`, [job.id, worker, o.error.slice(0, 500)]);
  else
    rows = await q(
      `UPDATE mail_jobs SET status='PENDING', last_error=$3, run_after = now() + make_interval(secs => $4), locked_at=NULL, locked_by=NULL ${fence} RETURNING 1`,
      [job.id, worker, o.error.slice(0, 500), o.after],
    );
  return rows.length === 1;
}

/** The mail is already out the door, so a transient database error here is retried a few times before giving up. */
async function finishWithRetry(job: Job, worker: string, o: Outcome) {
  for (let i = 0; i < 4; i++) {
    try {
      if (!(await finishJob(job, worker, o))) logger.warn("mail job lease was lost before it could be finished", { job: job.id, outcome: o.kind });
      return;
    } catch (e) {
      if (i === 3) {
        logger.error("MAIL SENT BUT JOB NOT MARKED - it will be re-sent when the lease expires (same Message-ID/password)", { job: job.id, ...errorFields(e) });
        return;
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}

// ---------------------------------------------------------------------------------------- doing the work

async function loadTeam(teamId: string): Promise<TeamCtx> {
  const t = await q1<TeamCtx>(
    `SELECT t.id, t.code, t.name, t.qr_token, t.checked_in_at, m.name AS leader_name, m.email AS leader_email
       FROM teams t JOIN members m ON m.team_id = t.id AND m.is_leader WHERE t.id = $1`,
    [teamId],
  );
  if (!t) throw new PermanentJobError("Team or leader not found");
  return t;
}

async function handle(job: Job): Promise<Outcome> {
  const team = await loadTeam(job.team_id);
  const messageId = messageIdFor(job);

  if (job.type === "QR") {
    if (team.checked_in_at) return { kind: "skipped", reason: "Team already checked in - a fresh QR is pointless" };
    await sendQrMail({
      to: team.leader_email, leaderName: team.leader_name, teamName: team.name, teamCode: team.code,
      qrPng: await qrPng(team.qr_token), messageId,
    });
    return { kind: "sent" };
  }

  if (!team.checked_in_at) throw new PermanentJobError("Team has not checked in");
  const password = derivePassword(passwordKey(), job.id);
  const hash = await bcrypt.hash(password, 10);
  await sendCredentialsMail({
    to: team.leader_email, leaderName: team.leader_name, teamName: team.name, teamCode: team.code,
    password, loginUrl: `${await emailBaseUrl()}/login`, messageId,
  });
  // Saved only AFTER the mail was accepted, so a failed send never replaces a password the team already has.
  // A retry re-derives the same password, so this is idempotent.
  await q("UPDATE teams SET password_hash=$2, password_set_at=now() WHERE id=$1", [team.id, hash]);
  return { kind: "sent" };
}

/** Claims and processes one due job. Returns false when the queue is empty. */
export async function runOneMailJob(worker = workerId()): Promise<boolean> {
  const job = await claimJob(worker);
  if (!job) return false;
  const t0 = Date.now();
  let outcome: Outcome;
  try {
    outcome = await handle(job);
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (isPermanentMailError(e) || job.attempts >= MAX_ATTEMPTS) outcome = { kind: "failed", error: msg };
    else outcome = { kind: "retry", error: msg, after: backoffSeconds(job.attempts) };
    logger.warn("mail job attempt failed", { job: job.id, type: job.type, attempt: job.attempts, outcome: outcome.kind, ...errorFields(e) });
  }
  await finishWithRetry(job, worker, outcome);
  if (outcome.kind === "sent") logger.info("mail sent", { job: job.id, type: job.type, attempt: job.attempts, ms: Date.now() - t0 });
  return true;
}

/** Process up to `max` jobs, pausing briefly between mails to stay under SMTP rate limits. */
export async function processMailJobs(max = 10, pauseMs = 700, shouldStop: () => boolean = () => false): Promise<number> {
  let done = 0;
  while (done < max && !shouldStop() && (await runOneMailJob())) {
    done++;
    if (!shouldStop()) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return done;
}

export async function queueStats() {
  return q1<{ pending: number; sending: number; failed: number; sent: number; oldest_pending_s: number | null }>(
    `SELECT count(*) FILTER (WHERE status='PENDING')::int AS pending,
            count(*) FILTER (WHERE status='SENDING')::int AS sending,
            count(*) FILTER (WHERE status='FAILED')::int  AS failed,
            count(*) FILTER (WHERE status='SENT')::int    AS sent,
            extract(epoch FROM now() - min(created_at) FILTER (WHERE status='PENDING'))::int AS oldest_pending_s
       FROM mail_jobs`,
  );
}
