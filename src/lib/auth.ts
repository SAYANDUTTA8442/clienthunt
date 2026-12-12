import { cookies } from "next/headers";
import { isHttps } from "./baseurl";
import { can, isRole, type Perm, type Role } from "./permissions";
import { SignJWT, jwtVerify } from "jose";
import { q1 } from "./db";
import { teamPasswordRequired } from "./teamlogin";

const TEAM_COOKIE = "ch_team";
const STAFF_COOKIE = "ch_staff";

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET must be set (16+ chars)");
  return new TextEncoder().encode(s);
}

async function sign(payload: Record<string, unknown>, hours: number): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${hours}h`)
    .sign(secret());
}

async function verify<T>(token: string | undefined): Promise<T | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    return payload as T;
  } catch {
    return null;
  }
}

const cookieOpts = async (hours: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: await isHttps(), // Secure only when actually on HTTPS, or the browser would drop the cookie on plain http
  path: "/",
  maxAge: hours * 3600,
});

// ---------- team sessions ----------
export async function startTeamSession(teamId: string) {
  const jar = await cookies();
  jar.set(TEAM_COOKIE, await sign({ teamId }, 24), await cookieOpts(24));
}

export async function endTeamSession() {
  (await cookies()).delete(TEAM_COOKIE);
}

export type TeamRow = {
  id: string;
  code: string;
  name: string;
  semester: string | null;
  checked_in_at: Date | null;
};

/** Returns the logged-in team, or null. Re-checks the DB so revoked/never-checked-in teams are rejected. */
export async function getTeam(): Promise<TeamRow | null> {
  const jar = await cookies();
  const p = await verify<{ teamId?: string }>(jar.get(TEAM_COOKIE)?.value);
  if (!p?.teamId) return null;
  return q1<TeamRow>(
    `SELECT id, code, name, semester, checked_in_at FROM teams
     WHERE id=$1 AND checked_in_at IS NOT NULL
       AND ($2::boolean = false OR password_hash IS NOT NULL OR source_key LIKE 'onspot:%')`,
    [p.teamId, teamPasswordRequired()],
  );
}

// ---------- staff sessions ----------
export type StaffUser = { id: string; username: string; name: string; role: Role };

/** The cookie holds only the account id + its session version; everything else is read from the DB each time. */
export async function startStaffSession(userId: string, sessionVersion: number) {
  const jar = await cookies();
  jar.set(STAFF_COOKIE, await sign({ uid: userId, sv: sessionVersion }, 14), await cookieOpts(14));
}

export async function endStaffSession() {
  (await cookies()).delete(STAFF_COOKIE);
}

/** Current staff member, or null. A deactivated account, or one whose role/password changed, is rejected at once. */
export async function getStaff(): Promise<StaffUser | null> {
  const jar = await cookies();
  const p = await verify<{ uid?: string; sv?: number }>(jar.get(STAFF_COOKIE)?.value);
  if (!p?.uid || typeof p.sv !== "number") return null;
  const u = await q1<{ id: string; username: string; display_name: string; role: string; active: boolean; session_version: number }>(
    "SELECT id, username, display_name, role, active, session_version FROM staff_users WHERE id=$1",
    [p.uid],
  );
  if (!u || !u.active || u.session_version !== p.sv || !isRole(u.role)) return null;
  return { id: u.id, username: u.username, name: u.display_name, role: u.role };
}

/** Returns the staff member if their role grants `perm`, otherwise null. */
export async function requirePerm(perm: Perm): Promise<StaffUser | null> {
  const u = await getStaff();
  return u && can(u.role, perm) ? u : null;
}
