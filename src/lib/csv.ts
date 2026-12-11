import Papa from "papaparse";
import { normalizeEmail } from "./codes";

export type ParsedMember = { name: string; email: string; phone: string };
export type ParsedTeam = {
  line: number; // 1-based line in the CSV (header = line 1)
  teamName: string;
  semester: string;
  leader: ParsedMember;
  others: ParsedMember[];
  sourceKey: string;
};
export type ParseResult = {
  teams: ParsedTeam[];
  errors: { line: number; message: string }[];
  warnings: { line: number; message: string }[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "Member 2 - Full Name*" -> "member2fullname" */
export function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const ALIASES = {
  team: ["teamname", "team"],
  leaderName: ["teamleadername", "leadername", "teamleader", "leader", "name", "fullname"],
  email: ["email", "emailaddress", "leaderemail", "teamleaderemail"],
  phone: ["phonenumber", "phone", "phoneno", "mobile", "leaderphone", "contactnumber"],
  semester: ["semester", "sem"],
} as const;

function findCol(headers: string[], names: readonly string[]): string | undefined {
  for (const n of names) {
    const hit = headers.find((h) => normHeader(h) === n);
    if (hit) return hit;
  }
  return undefined;
}

function memberCol(headers: string[], idx: number, kind: "name" | "email" | "phone") {
  const opts: Record<string, string[]> = {
    name: [`member${idx}fullname`, `member${idx}name`],
    email: [`member${idx}email`, `member${idx}emailaddress`],
    phone: [`member${idx}phoneno`, `member${idx}phone`, `member${idx}phonenumber`],
  };
  return findCol(headers, opts[kind]);
}

export function makeSourceKey(leaderEmail: string, teamName: string): string {
  return `${normalizeEmail(leaderEmail)}|${teamName.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

export function parseRegistrations(text: string): ParseResult {
  const clean = text.replace(/^﻿/, "");
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: "greedy",
  });
  const headers = parsed.meta.fields ?? [];
  const out: ParseResult = { teams: [], errors: [], warnings: [] };

  const cTeam = findCol(headers, ALIASES.team);
  const cLeader = findCol(headers, ALIASES.leaderName);
  const cEmail = findCol(headers, ALIASES.email);
  const cPhone = findCol(headers, ALIASES.phone);
  const cSem = findCol(headers, ALIASES.semester);

  const missing: string[] = [];
  if (!cTeam) missing.push("Team Name");
  if (!cLeader) missing.push("Team Leader Name");
  if (!cEmail) missing.push("Email");
  if (missing.length) {
    out.errors.push({ line: 1, message: `Missing required column(s): ${missing.join(", ")}` });
    return out;
  }

  const seen = new Set<string>();
  parsed.data.forEach((row, i) => {
    const line = i + 2;
    const get = (c?: string) => (c ? (row[c] ?? "").toString().trim() : "");

    const teamName = get(cTeam);
    const leaderName = get(cLeader);
    const leaderEmail = normalizeEmail(get(cEmail));
    if (!teamName) return void out.errors.push({ line, message: "Team name is empty" });
    if (!leaderName) return void out.errors.push({ line, message: `${teamName}: leader name is empty` });
    if (!EMAIL_RE.test(leaderEmail))
      return void out.errors.push({ line, message: `${teamName}: leader email "${leaderEmail}" is not valid` });

    const sourceKey = makeSourceKey(leaderEmail, teamName);
    if (seen.has(sourceKey))
      return void out.errors.push({ line, message: `${teamName}: duplicate of an earlier row in this file` });
    seen.add(sourceKey);

    const others: ParsedMember[] = [];
    for (let m = 2; m <= 12; m++) {
      const cn = memberCol(headers, m, "name");
      const ce = memberCol(headers, m, "email");
      const cp = memberCol(headers, m, "phone");
      if (!cn && !ce) break;
      const name = get(cn);
      const email = normalizeEmail(get(ce));
      if (!name && !email) continue;
      if (!EMAIL_RE.test(email)) {
        out.warnings.push({ line, message: `${teamName}: member ${m} email "${email}" is not valid - member skipped` });
        continue;
      }
      if (email === leaderEmail || others.some((o) => o.email === email)) {
        out.warnings.push({ line, message: `${teamName}: member ${m} repeats an email - skipped` });
        continue;
      }
      others.push({ name: name || email, email, phone: get(cp) });
    }

    out.teams.push({
      line,
      teamName,
      semester: get(cSem),
      leader: { name: leaderName, email: leaderEmail, phone: get(cPhone) },
      others,
      sourceKey,
    });
  });

  return out;
}
