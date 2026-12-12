// Pure (no imports): shared by the login route, the login page, env validation and tests.
//   password    (default) team code + member email + emailed password
//   code-email  team code + member email            (also selected by the older TEAM_LOGIN_NO_PASSWORD=true)
//   email-only  any member's email; the team code is only asked for if that email is in more than one team
// Every mode still requires the team to have checked in at the gate.
export type TeamLoginMode = "password" | "code-email" | "email-only";

export function teamLoginMode(env: Record<string, string | undefined> = process.env): TeamLoginMode {
  const m = (env.TEAM_LOGIN_MODE ?? "").trim().toLowerCase();
  if (m === "email-only" || m === "code-email" || m === "password") return m;
  return env.TEAM_LOGIN_NO_PASSWORD === "true" ? "code-email" : "password";
}
export const teamPasswordRequired = (env: Record<string, string | undefined> = process.env) => teamLoginMode(env) === "password";
export const teamCodeRequired = (env: Record<string, string | undefined> = process.env) => teamLoginMode(env) !== "email-only";
