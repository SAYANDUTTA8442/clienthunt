import { q, tx } from "./db";
import { looksLikeToken } from "./codes";

export type GateMember = { id: string; name: string; isLeader: boolean };

export type CheckinResult =
  | { ok: true; team: { id: string; code: string; name: string }; present: number; registered: number; absent: string[] }
  | { ok: false; reason: "INVALID" }
  | { ok: false; reason: "ALREADY_USED"; team: { code: string; name: string }; at: string }
  | { ok: false; reason: "BAD_SELECTION" }
  | { ok: false; reason: "NONE_PRESENT" };

export type LookupResult =
  | { ok: true; team: { code: string; name: string }; members: GateMember[] }
  | Extract<CheckinResult, { ok: false; reason: "INVALID" | "ALREADY_USED" }>;

type TeamRow = { id: string; code: string; name: string; checked_in_at: Date | null };

async function log(c: { query: (s: string, p: unknown[]) => Promise<unknown> }, teamId: string | null, result: string, hint: string) {
  await c.query("INSERT INTO checkin_log(team_id,result,token_hint) VALUES($1,$2,$3)", [teamId, result, hint]);
}

/**
 * Step 1 at the gate: scan a QR and see who is on the team. Changes nothing (except the audit rows for
 * junk / already-used QRs), so the gate volunteer can tick only the people who actually turned up.
 */
export async function lookupTeam(rawToken: string): Promise<LookupResult> {
  const token = rawToken.trim();
  const hint = token.slice(0, 6);
  if (!looksLikeToken(token)) {
    await q("INSERT INTO checkin_log(result, token_hint) VALUES('INVALID',$1)", [hint]);
    return { ok: false, reason: "INVALID" };
  }
  const t = (await q<TeamRow>("SELECT id, code, name, checked_in_at FROM teams WHERE qr_token=$1", [token]))[0];
  if (!t) {
    await q("INSERT INTO checkin_log(result, token_hint) VALUES('INVALID',$1)", [hint]);
    return { ok: false, reason: "INVALID" };
  }
  if (t.checked_in_at) {
    await q("INSERT INTO checkin_log(team_id,result,token_hint) VALUES($1,'ALREADY_USED',$2)", [t.id, hint]);
    return { ok: false, reason: "ALREADY_USED", team: { code: t.code, name: t.name }, at: t.checked_in_at.toISOString() };
  }
  const members = await q<{ id: string; name: string; is_leader: boolean }>(
    "SELECT id, name, is_leader FROM members WHERE team_id=$1 ORDER BY is_leader DESC, name",
    [t.id],
  );
  return { ok: true, team: { code: t.code, name: t.name }, members: members.map((m) => ({ id: m.id, name: m.name, isLeader: m.is_leader })) };
}

/**
 * One-time check-in. The team row is locked (FOR UPDATE) so a QR can never succeed twice even if two gates
 * scan at once. `present` = the member ids that really arrived (omit = everyone, the old behaviour).
 * The credentials mail job is queued in the same transaction, so a check-in can't happen without the
 * leader eventually being mailed - the login goes to the leader even if the leader stayed home.
 */
export async function checkIn(rawToken: string, present?: string[]): Promise<CheckinResult> {
  const token = rawToken.trim();
  const hint = token.slice(0, 6);

  if (!looksLikeToken(token)) {
    await q("INSERT INTO checkin_log(result, token_hint) VALUES('INVALID',$1)", [hint]);
    return { ok: false, reason: "INVALID" };
  }

  return tx(async (c) => {
    const t = (await c.query<TeamRow>(
      "SELECT id, code, name, checked_in_at FROM teams WHERE qr_token=$1 FOR UPDATE", [token])).rows[0];
    if (!t) {
      await log(c, null, "INVALID", hint);
      return { ok: false as const, reason: "INVALID" as const };
    }
    if (t.checked_in_at) {
      await log(c, t.id, "ALREADY_USED", hint);
      return { ok: false as const, reason: "ALREADY_USED" as const, team: { code: t.code, name: t.name }, at: t.checked_in_at.toISOString() };
    }

    const all = (await c.query<{ id: string; name: string }>(
      "SELECT id, name FROM members WHERE team_id=$1 ORDER BY is_leader DESC, name", [t.id])).rows;
    let here = all;
    if (present) {
      const want = new Set(present);
      const known = new Set(all.map((m) => m.id));
      if ([...want].some((id) => !known.has(id))) return { ok: false as const, reason: "BAD_SELECTION" as const };
      if (want.size === 0) return { ok: false as const, reason: "NONE_PRESENT" as const };
      here = all.filter((m) => want.has(m.id));
    }

    await c.query("UPDATE teams SET checked_in_at = now() WHERE id = $1", [t.id]);
    await c.query("UPDATE members SET attended = (id = ANY($2::uuid[])) WHERE team_id = $1", [t.id, here.map((m) => m.id)]);
    await c.query("INSERT INTO mail_jobs(team_id,type) VALUES($1,'CREDENTIALS') ON CONFLICT DO NOTHING", [t.id]);
    await log(c, t.id, "OK", hint);
    const hereIds = new Set(here.map((m) => m.id));
    return {
      ok: true as const,
      team: { id: t.id, code: t.code, name: t.name },
      present: here.length,
      registered: all.length,
      absent: all.filter((m) => !hereIds.has(m.id)).map((m) => m.name),
    };
  });
}
