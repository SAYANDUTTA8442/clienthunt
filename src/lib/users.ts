import bcrypt from "bcryptjs";
import { isUniqueViolation, q, q1, tx } from "./db";
import { genStaffPassword } from "./codes";
import { isRole, type Role } from "./permissions";

export class UserError extends Error {
  constructor(message: string, public status = 422) {
    super(message);
  }
}

export const MIN_PASSWORD = 8;
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

export function normalizeUsername(raw: unknown): string | null {
  const u = String(raw ?? "").trim().toLowerCase();
  return USERNAME_RE.test(u) ? u : null;
}

function checkPassword(pw: unknown): string {
  const s = String(pw ?? "");
  if (s.length < MIN_PASSWORD) throw new UserError(`Password must be at least ${MIN_PASSWORD} characters.`);
  if (s.length > 200) throw new UserError("Password is too long.");
  return s;
}

export type UserRow = {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
  created_at: Date;
  last_login_at: Date | null;
  created_by_name: string | null;
};

export function listUsers(): Promise<UserRow[]> {
  return q<UserRow>(
    `SELECT u.id, u.username, u.display_name, u.role, u.active, u.created_at, u.last_login_at,
            c.username AS created_by_name
     FROM staff_users u LEFT JOIN staff_users c ON c.id = u.created_by
     ORDER BY (u.role='owner') DESC, u.active DESC, u.username`,
  );
}

export async function createUser(input: {
  username: unknown;
  displayName?: unknown;
  role: unknown;
  password?: unknown; // blank => generated
  createdBy: string | null;
}): Promise<{ id: string; username: string; role: Role; password: string; generated: boolean }> {
  const username = normalizeUsername(input.username);
  if (!username) throw new UserError("Username: 3-32 characters, lowercase letters, digits, dot, dash or underscore.");
  if (!isRole(input.role)) throw new UserError("Choose a valid role.");
  const display = String(input.displayName ?? "").trim().slice(0, 60) || username;
  const given = String(input.password ?? "");
  const generated = given === "";
  const password = generated ? genStaffPassword() : checkPassword(given);

  try {
    const row = await q1<{ id: string }>(
      `INSERT INTO staff_users(username, display_name, role, password_hash, created_by)
       VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [username, display, input.role, await bcrypt.hash(password, 10), input.createdBy],
    );
    return { id: row!.id, username, role: input.role, password, generated };
  } catch (e) {
    if (isUniqueViolation(e)) throw new UserError("That username is already taken.", 409);
    throw e;
  }
}

export type UserPatch = {
  displayName?: unknown;
  role?: unknown;
  active?: unknown;
  /** `true` => generate a new password; a string => set it. */
  resetPassword?: unknown;
};

/**
 * Update an account. Rules:
 *  - the last active owner can never be demoted or deactivated (nobody could manage accounts again)
 *  - you can't deactivate your own account
 *  - changing role / active / password logs the user out everywhere (session_version bump)
 */
export async function updateUser(
  id: string,
  patch: UserPatch,
  actorId: string,
): Promise<{ newPassword: string | null }> {
  return tx(async (c) => {
    // Lock every owner row so two simultaneous edits can't both remove the last owner.
    await c.query("SELECT id FROM staff_users WHERE role='owner' AND active FOR UPDATE");
    const { rows } = await c.query<{ id: string; role: Role; active: boolean }>(
      "SELECT id, role, active FROM staff_users WHERE id=$1 FOR UPDATE",
      [id],
    );
    const cur = rows[0];
    if (!cur) throw new UserError("User not found.", 404);

    const sets: string[] = [];
    const vals: unknown[] = [];
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    let bump = false;
    let newPassword: string | null = null;

    if (patch.displayName !== undefined) {
      const d = String(patch.displayName).trim().slice(0, 60);
      if (!d) throw new UserError("Display name can't be empty.");
      add("display_name", d);
    }

    let role = cur.role;
    if (patch.role !== undefined && patch.role !== cur.role) {
      if (!isRole(patch.role)) throw new UserError("Choose a valid role.");
      role = patch.role;
      add("role", role);
      bump = true;
    }

    let active = cur.active;
    if (patch.active !== undefined && patch.active !== cur.active) {
      if (typeof patch.active !== "boolean") throw new UserError("Bad request.");
      if (!patch.active && id === actorId) throw new UserError("You can't deactivate your own account.", 409);
      active = patch.active;
      add("active", active);
      bump = true;
    }

    if (cur.role === "owner" && cur.active && (role !== "owner" || !active)) {
      const { rows: others } = await c.query("SELECT 1 FROM staff_users WHERE role='owner' AND active AND id<>$1", [id]);
      if (others.length === 0) throw new UserError("There must always be at least one active owner.", 409);
    }

    if (patch.resetPassword !== undefined && patch.resetPassword !== false) {
      newPassword = patch.resetPassword === true ? genStaffPassword() : checkPassword(patch.resetPassword);
      add("password_hash", await bcrypt.hash(newPassword, 10));
      bump = true;
    }

    if (sets.length === 0) return { newPassword: null };
    if (bump) sets.push("session_version = session_version + 1");
    vals.push(id);
    await c.query(`UPDATE staff_users SET ${sets.join(", ")} WHERE id=$${vals.length}`, vals);
    return { newPassword };
  });
}

/** A user changing their own password. Verifies the current one; returns the new session version. */
export async function changeOwnPassword(id: string, current: string, next: unknown): Promise<number> {
  const pw = checkPassword(next);
  const row = await q1<{ password_hash: string }>("SELECT password_hash FROM staff_users WHERE id=$1 AND active", [id]);
  if (!row || !(await bcrypt.compare(current, row.password_hash))) throw new UserError("Current password is wrong.", 403);
  const upd = await q1<{ session_version: number }>(
    "UPDATE staff_users SET password_hash=$2, session_version=session_version+1 WHERE id=$1 RETURNING session_version",
    [id, await bcrypt.hash(pw, 10)],
  );
  return upd!.session_version;
}

/**
 * Creates the first owner from OWNER_USERNAME / OWNER_PASSWORD (.env).
 *  - normal: only when no owner exists yet
 *  - force (npm run owner:reset): creates or resets that account and makes it an active owner
 */
export async function seedOwner(force = false): Promise<"created" | "reset" | "exists" | "skipped"> {
  const username = normalizeUsername(process.env.OWNER_USERNAME || "owner");
  const password = process.env.OWNER_PASSWORD ?? "";
  if (!username || password.length < MIN_PASSWORD) return "skipped";

  const hasOwner = await q1("SELECT 1 FROM staff_users WHERE role='owner' AND active");
  if (hasOwner && !force) return "exists";

  const hash = await bcrypt.hash(password, 10);
  const existing = await q1<{ id: string }>("SELECT id FROM staff_users WHERE username=$1", [username]);
  if (existing) {
    await q(
      "UPDATE staff_users SET role='owner', active=true, password_hash=$2, session_version=session_version+1 WHERE id=$1",
      [existing.id, hash],
    );
    return "reset";
  }
  await q("INSERT INTO staff_users(username, display_name, role, password_hash) VALUES($1,$2,'owner',$3)", [
    username, "Owner", hash,
  ]);
  return "created";
}
