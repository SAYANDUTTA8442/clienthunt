import { q, q1 } from "./db";
import { computePhase, isScreenOverride, type Phase, type ScreenOverride } from "./schedule";

export type SettingKey =
  | "brief"
  | "briefTitle"
  | "problemStatementAt"
  | "problemStatementUrl"
  | "submissionOpensAt"
  | "submissionClosesAt"
  | "screenOverride"
  | "lastPhase"
  | "baseUrl"
  | "onspotOpen";

export async function getSetting(key: SettingKey): Promise<string | null> {
  const r = await q1<{ value: string }>("SELECT value FROM settings WHERE key=$1", [key]);
  return r?.value ?? null;
}

export async function setSetting(key: SettingKey, value: string): Promise<void> {
  await q(
    "INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [key, value],
  );
}

function parseDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type WindowState = "NOT_OPEN" | "OPEN" | "CLOSED";

/** Pure so it can be unit tested. The server clock decides, never the browser. */
export function computeWindowState(now: Date, opens: Date | null, closes: Date | null): WindowState {
  if (!opens || now.getTime() < opens.getTime()) return "NOT_OPEN";
  if (closes && now.getTime() >= closes.getTime()) return "CLOSED";
  return "OPEN";
}

const EVENT_KEYS = [
  "briefTitle", "problemStatementUrl", "problemStatementAt", "submissionOpensAt", "submissionClosesAt", "screenOverride", "lastPhase",
] as const;

/** Several settings in ONE round trip (the database may be a network hop away). */
export async function getSettings<K extends SettingKey>(keys: readonly K[]): Promise<Record<K, string | null>> {
  const rows = await q<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key = ANY($1::text[])", [keys as unknown as string[]]);
  const out = Object.fromEntries(keys.map((k) => [k, null])) as Record<K, string | null>;
  for (const r of rows) out[r.key as K] = r.value;
  return out;
}

type EventSettings = Record<(typeof EVENT_KEYS)[number], string | null>;

// Pure derivations from an already-loaded settings row, so every caller costs a single query.
function windowFrom(v: EventSettings) {
  // DB value (set from the admin panel) wins; env is the initial default.
  const opens = parseDate(v.submissionOpensAt ?? process.env.SUBMISSION_OPENS_AT);
  const closes = parseDate(v.submissionClosesAt ?? process.env.SUBMISSION_CLOSES_AT);
  const now = new Date();
  return { opens, closes, now, state: computeWindowState(now, opens, closes) };
}
function briefFrom(v: EventSettings) {
  return { title: v.briefTitle || "Client Brief", url: v.problemStatementUrl ?? "" };
}
function scheduleFrom(v: EventSettings) {
  const reveal = parseDate(v.problemStatementAt ?? process.env.PROBLEM_REVEAL_AT);
  const opens = parseDate(v.submissionOpensAt ?? process.env.SUBMISSION_OPENS_AT);
  const closes = parseDate(v.submissionClosesAt ?? process.env.SUBMISSION_CLOSES_AT);
  const now = new Date();
  return { reveal, opens, closes, now, phase: computePhase(now, reveal, opens, closes) };
}
const screenFrom = (v: EventSettings): ScreenOverride => (isScreenOverride(v.screenOverride) ? v.screenOverride : "AUTO");

/** Everything the projector needs from `settings`, in one query. */
export async function getEvent() {
  const v = await getSettings(EVENT_KEYS);
  return { window: windowFrom(v), brief: briefFrom(v), schedule: scheduleFrom(v), screen: screenFrom(v), lastPhase: v.lastPhase };
}

export async function getWindow() {
  return windowFrom(await getSettings(EVENT_KEYS));
}

/** Problem statement title + the owner's PDF link ("" when none). */
export async function getBrief() {
  return briefFrom(await getSettings(EVENT_KEYS));
}

/** The three owner-set times and the phase they put the event in. DB wins over .env, as for the window. */
export async function getSchedule() {
  return scheduleFrom(await getSettings(EVENT_KEYS));
}

export async function getScreenOverride(): Promise<ScreenOverride> {
  return screenFrom(await getSettings(EVENT_KEYS));
}

/**
 * Remember the phase the event is in; returns the previous phase ONLY if this call is the one that changed it.
 * Compare-and-swap, so two pollers seeing the same change log it once.
 */
export async function recordPhase(phase: Phase, known?: { prev: string | null }): Promise<{ from: string | null } | null> {
  const prev = known ? known.prev : await getSetting("lastPhase");
  if (prev === phase) return null;
  const rows = prev === null
    ? await q("INSERT INTO settings(key,value) VALUES('lastPhase',$1) ON CONFLICT (key) DO NOTHING RETURNING key", [phase])
    : await q("UPDATE settings SET value=$1 WHERE key='lastPhase' AND value=$2 RETURNING key", [phase, prev]);
  return rows.length ? { from: prev } : null;
}

/** On-spot registration is OFF until an admin opens it. */
export async function isOnspotOpen(): Promise<boolean> {
  return (await getSetting("onspotOpen")) === "true";
}
