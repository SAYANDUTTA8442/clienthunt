import type { Category } from "./scoring";

export type Role = "owner" | "admin" | "desk" | "eval_web" | "eval_graphics";
export const ROLES: Role[] = ["owner", "admin", "desk", "eval_web", "eval_graphics"];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  desk: "Desk",
  eval_web: "Web evaluator",
  eval_graphics: "Graphics evaluator",
};

export const ROLE_BLURB: Record<Role, string> = {
  owner: "Everything, including staff accounts and the event times (the only role that can change them)",
  admin: "Everything except staff accounts and event times (can view them); the only role (besides owner) that scores the demonstration",
  desk: "Checks teams in at the gate. Nothing else",
  eval_web: "Scores the website / GitHub project out of 25",
  eval_graphics: "Scores the logo out of 15",
};

export type Perm =
  | "event_admin" // control room: import, teams, brief & times, resend mails, projector, exports
  | "checkin"
  | "evaluate" // open the evaluation page
  | "score_demo"
  | "score_web"
  | "score_graphics"
  | "view_project" // see a team's website/GitHub link
  | "view_logo" // see a team's logo
  | "see_all_scores" // see every category + totals (blind scoring for everyone else)
  | "manage_schedule" // the three event times, the problem-statement link, and pinning the projector screen
  | "manage_users";

/**
 * THE permission table - the single source of truth for who may do what.
 * Every API route and page checks one of these; nothing else decides access.
 */
const MATRIX: Record<Perm, Role[]> = {
  event_admin: ["owner", "admin"],
  checkin: ["owner", "admin", "desk"],
  evaluate: ["owner", "admin", "eval_web", "eval_graphics"],
  score_demo: ["owner", "admin"],
  score_web: ["owner", "admin", "eval_web"],
  score_graphics: ["owner", "admin", "eval_graphics"],
  view_project: ["owner", "admin", "eval_web"],
  view_logo: ["owner", "admin", "eval_graphics"],
  see_all_scores: ["owner", "admin"],
  manage_schedule: ["owner"],
  manage_users: ["owner"],
};

export function can(role: Role | null | undefined, perm: Perm): boolean {
  return !!role && MATRIX[perm].includes(role);
}

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as string[]).includes(v);
}

export function scorePerm(cat: Category): Perm {
  return cat === "DEMO" ? "score_demo" : cat === "WEB" ? "score_web" : "score_graphics";
}

/** Where each role lands after login. */
export function homePath(role: Role): string {
  if (can(role, "event_admin")) return "/admin";
  if (can(role, "checkin")) return "/gate";
  return "/evaluate";
}
