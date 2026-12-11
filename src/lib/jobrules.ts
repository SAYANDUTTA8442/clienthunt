// Pure rules for the mail queue (no database, no SMTP) so they can be unit tested on their own.

export type JobKind = "QR" | "CREDENTIALS";

export class PermanentJobError extends Error {}

/** 30 s, 60 s, 120 s, 240 s, 480 s ... capped at 15 min. `attempts` is the number of attempts already made. */
export function backoffSeconds(attempts: number): number {
  return Math.min(900, 30 * 2 ** Math.max(0, attempts - 1));
}

/** An SMTP 5xx answer (mailbox doesn't exist, message rejected) will never succeed on retry. */
export function isPermanentMailError(e: unknown): boolean {
  if (e instanceof PermanentJobError) return true;
  const err = e as { responseCode?: number; code?: string };
  return err?.code === "EENVELOPE" || (typeof err?.responseCode === "number" && err.responseCode >= 500 && err.responseCode < 600);
}

export function messageIdFor(job: { id: string; type: JobKind }, from = process.env.MAIL_FROM): string {
  const domain = /@([A-Za-z0-9.-]+)>?\s*$/.exec(from ?? "")?.[1] ?? "clienthunt.local";
  return `<${job.type.toLowerCase()}-${job.id}@${domain}>`;
}

