// Pure (no imports, safe for browser bundles): validation shared by the admin team editor, on-spot registration
// and the forms. The server ALWAYS re-validates; the browser only uses this for friendlier messages.
export const MAX_MEMBERS = 8;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// attended: only meaningful once the team has checked in. undefined = "leave as is" (new people on a checked-in team default to present).
export type MemberInput = { id?: string; name: string; email: string; phone: string; isLeader: boolean; attended?: boolean };
type Res<T> = { ok: true; value: T } | { ok: false; error: string };

// Strip control characters and collapse whitespace, so names can't smuggle newlines into mails or logs.
const tidy = (v: unknown) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cleanTeamName(raw: unknown): Res<string> {
  const v = tidy(raw);
  if (v.length < 2) return { ok: false, error: "Team name must be at least 2 characters." };
  if (v.length > 80) return { ok: false, error: "Team name is too long (80 characters max)." };
  return { ok: true, value: v };
}

export function cleanSemester(raw: unknown): Res<string | null> {
  const v = tidy(raw);
  if (v.length > 40) return { ok: false, error: "Semester is too long (40 characters max)." };
  return { ok: true, value: v || null };
}

/** 1..MAX_MEMBERS people, exactly one leader, valid and distinct emails (lower-cased). */
export function cleanMembers(raw: unknown): Res<MemberInput[]> {
  if (!Array.isArray(raw) || raw.length < 1) return { ok: false, error: "Add at least one team member." };
  if (raw.length > MAX_MEMBERS) return { ok: false, error: `A team can have at most ${MAX_MEMBERS} members.` };
  const out: MemberInput[] = [];
  const seen = new Set<string>();
  for (const [i, m] of raw.entries()) {
    const who = `Member ${i + 1}`;
    if (!m || typeof m !== "object") return { ok: false, error: `${who} is invalid.` };
    const r = m as Record<string, unknown>;
    const name = tidy(r.name);
    const email = tidy(r.email).toLowerCase();
    const phone = tidy(r.phone);
    if (name.length < 1 || name.length > 80) return { ok: false, error: `${who}: enter a name (80 characters max).` };
    if (email.length > 254 || !EMAIL_RE.test(email)) return { ok: false, error: `${who}: "${email.slice(0, 60)}" is not a valid email.` };
    if (phone && !/^[0-9+()\-\s.]{5,20}$/.test(phone)) return { ok: false, error: `${who}: phone number looks wrong.` };
    if (seen.has(email)) return { ok: false, error: `${who}: the email ${email} is used twice in this team.` };
    seen.add(email);
    const id = typeof r.id === "string" && UUID_RE.test(r.id) ? r.id : undefined;
    out.push({ id, name, email, phone, isLeader: r.isLeader === true, attended: typeof r.attended === "boolean" ? r.attended : undefined });
  }
  const leaders = out.filter((m) => m.isLeader).length;
  if (leaders !== 1) return { ok: false, error: "Choose exactly one team leader." };
  return { ok: true, value: out };
}
