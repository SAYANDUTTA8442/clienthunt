import cron from "node-cron";
import { pool, useScriptConnection } from "../src/lib/db";
import { LEASE_SECONDS, processMailJobs, queueStats, reapExpiredJobs, workerId } from "../src/lib/jobs";
import { logActivity } from "../src/lib/activity";
import { purgeRateLimits } from "../src/lib/ratelimit";
import { getSchedule, recordPhase } from "../src/lib/settings";
import { errorFields, logger } from "../src/lib/log";

// Runs on a laptop/server during the event (npm run worker). It talks to Supabase through the SESSION pooler
// (DATABASE_URL_SESSION, port 5432), because it is a long-lived process. Every 10 seconds it:
//  - claims due mail jobs one at a time (atomic lease, see src/lib/jobs.ts) and sends them
//  - recovers jobs whose worker died mid-send (lease expired)
//  - writes a PHASE_CHANGED line to the activity log when the event clock moves to the next phase
// Every minute it logs queue health and tidies old rate-limit counters.
// SIGINT/SIGTERM stop it gracefully: the job being sent is finished first.

useScriptConnection();

const missing = ["SMTP_HOST", "MAIL_FROM", "SESSION_SECRET"].filter((k) => !process.env[k]);
if (!(process.env.DATABASE_URL_SESSION || process.env.DATABASE_URL)) missing.push("DATABASE_URL_SESSION");
if (missing.length) {
  logger.error("worker cannot start: missing environment variables", { missing });
  process.exit(1);
}

let running = false;
let stopping = false;

async function tick() {
  if (running || stopping) return; // never overlap runs
  running = true;
  try {
    await reapExpiredJobs();
    const n = await processMailJobs(10, 700, () => stopping);
    if (n > 0) logger.info("worker handled mail jobs", { count: n });
    // Log phase changes (problem statement released, window opened/closed) even when no projector is open.
    const { phase } = await getSchedule();
    const changed = await recordPhase(phase);
    if (changed) await logActivity({ type: "SYSTEM", name: "clock" }, "PHASE_CHANGED", { from: changed.from, to: phase });
  } catch (e) {
    logger.error("worker tick failed", errorFields(e));
  } finally {
    running = false;
  }
}

async function heartbeat() {
  try {
    const s = await queueStats();
    logger.info("worker heartbeat", { worker: workerId(), ...s });
    if (s && s.oldest_pending_s !== null && s.oldest_pending_s > 300) logger.warn("mail queue is backing up", { oldestPendingSeconds: s.oldest_pending_s });
    await purgeRateLimits();
  } catch (e) {
    logger.warn("worker heartbeat failed", errorFields(e));
  }
}

cron.schedule("*/10 * * * * *", tick);
cron.schedule("0 * * * * *", heartbeat);
logger.info("worker started", { worker: workerId(), everySeconds: 10, leaseSeconds: LEASE_SECONDS });
void tick();

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info("worker stopping", { signal });
  const t0 = Date.now();
  while (running && Date.now() - t0 < 30_000) await new Promise((r) => setTimeout(r, 200)); // let the current mail finish
  await pool().end().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (e) => logger.error("unhandled rejection in worker", errorFields(e)));
