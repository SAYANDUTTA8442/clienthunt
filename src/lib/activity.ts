import { q } from "./db";
import { clientIp } from "./ratelimit";
import { errorFields, logger } from "./log";

export type Actor =
  | { type: "STAFF"; id: string; name: string }
  | { type: "TEAM"; id: string; name: string }
  | { type: "SYSTEM"; name?: string }
  | { type: "ANON"; name?: string };

/** Every action name in one place, so the log screen can filter on them and typos can't creep in. */
export const ACTIONS = [
  "STAFF_LOGIN", "STAFF_LOGIN_FAILED", "STAFF_LOGOUT", "STAFF_PASSWORD_CHANGED",
  "TEAM_LOGIN", "TEAM_LOGIN_FAILED", "TEAM_LOGOUT",
  "CHECKIN_OK", "CHECKIN_ALREADY_USED", "CHECKIN_INVALID",
  "IMPORT_CSV", "MAIL_RESEND",
  "SCHEDULE_CHANGED", "PROBLEM_URL_CHANGED", "SCREEN_CHANGED", "SETTINGS_CHANGED", "PHASE_CHANGED",
  "SUBMISSION_SAVED", "SUBMISSION_REJECTED",
  "SCORE_SAVED", "SCORE_CLEARED",
  "USER_CREATED", "USER_UPDATED",
  "TEAM_UPDATED", "TEAM_REGISTERED_ONSPOT", "ONSPOT_TOGGLED",
] as const;
export type Action = (typeof ACTIONS)[number];

type Detail = Record<string, unknown>;

/**
 * Append one line to the activity log. NEVER throws: a logging problem must not break check-in, login or
 * submission. Never pass passwords, tokens or session secrets in `detail`.
 */
export async function logActivity(actor: Actor, action: Action, detail: Detail = {}, req?: Request): Promise<void> {
  try {
    const ip = req ? clientIp(req) : null;
    await q(
      "INSERT INTO activity_log(actor_type, actor_id, actor_name, action, detail, ip) VALUES($1,$2,$3,$4,$5,$6)",
      [
        actor.type,
        "id" in actor ? actor.id : null,
        (actor.name ?? null)?.slice(0, 120) ?? null,
        action,
        JSON.stringify(detail),
        ip?.slice(0, 64) ?? null,
      ],
    );
  } catch (e) {
    logger.error("activity log write failed", { action, ...errorFields(e) });
  }
}

export const staffActor = (u: { id: string; name: string; username?: string; role?: string }): Actor => ({
  type: "STAFF",
  id: u.id,
  name: u.role ? `${u.name} (${u.role})` : u.name,
});
export const teamActor = (t: { id: string; name: string; code: string }): Actor => ({
  type: "TEAM",
  id: t.id,
  name: `${t.name} (${t.code})`,
});
