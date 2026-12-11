// Pure helpers (no imports) so they run in the browser, the API and the unit tests alike.

/** What the event is doing right now, derived ONLY from three owner-set times. */
export type Phase = "PRE_EVENT" | "PROBLEM" | "SUBMISSION" | "CLOSED";
export const PHASES: Phase[] = ["PRE_EVENT", "PROBLEM", "SUBMISSION", "CLOSED"];

export const PHASE_LABEL: Record<Phase, string> = {
  PRE_EVENT: "Pre-event",
  PROBLEM: "Problem statement",
  SUBMISSION: "Submission window",
  CLOSED: "Portal closed",
};

/** Owner can pin the projector to one screen (rehearsal, projector hiccup). AUTO follows the clock. */
export type ScreenOverride = "AUTO" | Phase;
export const isScreenOverride = (v: unknown): v is ScreenOverride => v === "AUTO" || PHASES.includes(v as Phase);

/**
 * reveal  = problem statement released
 * opens   = submission window opens
 * closes  = portal closes
 * Closing wins, then opening, then reveal. An unset reveal time simply skips the PROBLEM screen's start
 * (it begins at `opens`); an unset `opens` never reaches SUBMISSION (same rule as the submit API).
 */
export function computePhase(now: Date | number, reveal: Date | null, opens: Date | null, closes: Date | null): Phase {
  const t = typeof now === "number" ? now : now.getTime();
  if (closes && t >= closes.getTime()) return "CLOSED";
  if (opens && t >= opens.getTime()) return "SUBMISSION";
  if (reveal && t >= reveal.getTime()) return "PROBLEM";
  return "PRE_EVENT";
}

/** The next moment the screen changes, with the words for its countdown. null when nothing is scheduled. */
export function nextCountdown(
  phase: Phase,
  reveal: Date | null,
  opens: Date | null,
  closes: Date | null,
): { label: string; target: Date } | null {
  if (phase === "PRE_EVENT") {
    if (reveal) return { label: "PROBLEM STATEMENT WILL BE RELEASED IN", target: reveal };
    if (opens) return { label: "SUBMISSION WINDOW OPENS IN", target: opens };
    return null;
  }
  if (phase === "PROBLEM") return opens ? { label: "SUBMISSION WINDOW OPENS IN", target: opens } : null;
  if (phase === "SUBMISSION") return closes ? { label: "PORTAL WILL CLOSE IN", target: closes } : null;
  return null;
}

/** Order check for the three times. Returns a message for the owner, or null when fine. */
export function validateSchedule(reveal: Date | null, opens: Date | null, closes: Date | null): string | null {
  if (reveal && opens && reveal.getTime() > opens.getTime())
    return "The problem statement must be released before (or when) the submission window opens.";
  if (opens && closes && closes.getTime() <= opens.getTime()) return "The portal must close after the submission window opens.";
  if (reveal && closes && closes.getTime() <= reveal.getTime()) return "The portal must close after the problem statement is released.";
  return null;
}

export const MAX_URL_LENGTH = 2000;

/** The owner's link to the problem-statement PDF. "" clears it. Only http(s); no credentials in the link. */
export function parseProblemUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const s = String(raw ?? "").trim();
  if (s === "") return { ok: true, url: "" };
  if (s.length > MAX_URL_LENGTH) return { ok: false, error: `The link is too long (max ${MAX_URL_LENGTH} characters).` };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "That doesn't look like a link. Paste the full address, starting with https://" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "The link must start with https:// (or http://)." };
  if (u.username || u.password) return { ok: false, error: "The link must not contain a username or password." };
  return { ok: true, url: u.toString() };
}
