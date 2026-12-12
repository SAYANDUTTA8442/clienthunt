import test from "node:test";
import assert from "node:assert/strict";
import { parseRegistrations } from "../src/lib/csv";
import { computeWindowState } from "../src/lib/settings";
import { computePhase, nextCountdown, parseProblemUrl, validateSchedule } from "../src/lib/schedule";
import { genPassword, genQrToken, genTeamCode, looksLikeToken } from "../src/lib/codes";
import { classifyProjectUrl, parseDriveFileId, sniffImage, SubmitError } from "../src/lib/submission";
import { isPrivateIp } from "../src/lib/safefetch";
import { originFromHeaders, overrideBase } from "../src/lib/siteurl";

test("CSV: maps the old registration form headers, drops bad rows, dedupes", () => {
  const csv = [
    "Timestamp,Team Name*,Team Leader Name*,Email*,Phone Number*,Semester*,Member 2 - Full Name*,Member 2 - Email*,Member 2 - Phone No*,Member 3 - Full Name,Member 3 - Email,Member 3 - Phone No",
    "x,Alpha,Asha,ASHA@iitp.ac.in,111,3rd,Bob,bob@iitp.ac.in,222,Cy,cy@iitp.ac.in,333",
    "x,Alpha,Asha,asha@iitp.ac.in,111,3rd,Bob,bob@iitp.ac.in,222,,,",
    "x,Beta,Ben,not-an-email,1,1st,,,,,,",
    "x,Gamma,Gus,gus@iitp.ac.in,1,1st,Hal,gus@iitp.ac.in,2,,,",
  ].join("\n");
  const r = parseRegistrations(csv);
  assert.equal(r.teams.length, 2);
  assert.equal(r.teams[0].leader.email, "asha@iitp.ac.in");
  assert.equal(r.teams[0].others.length, 2);
  assert.equal(r.errors.length, 2); // duplicate + bad email
  assert.equal(r.teams[1].others.length, 0); // member repeating leader email skipped
  assert.equal(r.warnings.length, 1);
});

test("CSV: missing required columns is a clear error", () => {
  const r = parseRegistrations("foo,bar\n1,2");
  assert.equal(r.teams.length, 0);
  assert.match(r.errors[0].message, /Missing required/);
});

test("submission window follows the server clock exactly", () => {
  const opens = new Date("2026-12-12T14:00:00Z"); // 19:30 IST
  assert.equal(computeWindowState(new Date("2026-12-12T13:59:59.999Z"), opens, null), "NOT_OPEN");
  assert.equal(computeWindowState(new Date("2026-12-12T14:00:00.000Z"), opens, null), "OPEN");
  const closes = new Date("2026-12-12T17:00:00Z");
  assert.equal(computeWindowState(new Date("2026-12-12T17:00:00Z"), opens, closes), "CLOSED");
  assert.equal(computeWindowState(new Date(), null, null), "NOT_OPEN");
});

test("generated secrets have the expected shape", () => {
  assert.match(genTeamCode(), /^CH-[23456789A-HJKMNP-Z]{4}$/);
  assert.ok(looksLikeToken(genQrToken()));
  assert.equal(genPassword().length, 10);
  assert.notEqual(genQrToken(), genQrToken());
});

test("image sniffing trusts bytes, rejects SVG/HTML/PDF", () => {
  assert.equal(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))?.ext, "png");
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext, "jpg");
  assert.equal(sniffImage(Buffer.from("GIF89a...."))?.ext, "gif");
  assert.equal(sniffImage(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]))?.ext, "webp");
  assert.equal(sniffImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  assert.equal(sniffImage(Buffer.from("<!DOCTYPE html><html>")), null);
  assert.equal(sniffImage(Buffer.from("%PDF-1.7")), null);
});

test("project link rules", () => {
  assert.deepEqual(classifyProjectUrl("https://github.com/team/proj.git/tree/main"), {
    url: "https://github.com/team/proj", kind: "GITHUB",
  });
  assert.equal(classifyProjectUrl("https://my-site.vercel.app/").kind, "WEBSITE");
  for (const bad of ["http://github.com/a/b", "https://github.com/onlyowner", "https://localhost:3000", "https://10.0.0.5/x", "javascript:alert(1)", "nonsense", "https://user:pw@example.com"]) {
    assert.throws(() => classifyProjectUrl(bad), SubmitError, bad);
  }
});

test("drive link parsing", () => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  assert.equal(parseDriveFileId(`https://drive.google.com/file/d/${id}/view?usp=sharing`), id);
  assert.equal(parseDriveFileId(`https://drive.google.com/open?id=${id}`), id);
  assert.equal(parseDriveFileId(`https://drive.google.com/uc?export=view&id=${id}`), id);
  assert.throws(() => parseDriveFileId("https://drive.google.com/drive/folders/" + id), /folder/);
  assert.throws(() => parseDriveFileId("https://evil.example.com/file/d/" + id), SubmitError);
  assert.throws(() => parseDriveFileId("https://drive.google.com/file/d/x/view"), SubmitError);
});

test("SSRF guard knows private ranges", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.9", "172.16.5.5", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "::ffff:127.0.0.1", "0.0.0.0"])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "142.250.80.46", "2606:4700:4700::1111"]) assert.equal(isPrivateIp(ip), false, ip);
});

const hdr = (h: Record<string, string>) => (n: string) => h[n] ?? null;
const LAN = "192.168.1.10";

test("site address: Host header is used as-is for a real address or domain", () => {
  assert.equal(originFromHeaders(hdr({ host: "192.168.1.55:3000" }), LAN), "http://192.168.1.55:3000");
  assert.equal(originFromHeaders(hdr({ host: "Portal.Example.org" }), LAN), "http://portal.example.org");
  assert.equal(originFromHeaders(hdr({ host: "portal.example.org:80" }), LAN), "http://portal.example.org");
});

test("site address: proxy/tunnel headers win and set https", () => {
  assert.equal(
    originFromHeaders(hdr({ host: "localhost:3000", "x-forwarded-host": "abc.trycloudflare.com", "x-forwarded-proto": "https" }), LAN),
    "https://abc.trycloudflare.com",
  );
  assert.equal(originFromHeaders(hdr({ host: "x.org", "x-forwarded-proto": "https, http", "x-forwarded-host": "a.org:443" }), LAN), "https://a.org");
});

test("site address: localhost becomes the machine's LAN address (keeps the port)", () => {
  for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "0.0.0.0:3000"])
    assert.equal(originFromHeaders(hdr({ host }), LAN), "http://192.168.1.10:3000", host);
  assert.equal(originFromHeaders(hdr({ host: "localhost:3000" }), null), "http://localhost:3000", "no LAN found: stays localhost");
});

test("site address: junk or hostile Host headers are ignored", () => {
  for (const host of ["", "evil.com/path", "a b", "x.com@evil.com", "<script>", "evil.com:99999999", "-bad.com", "a..b"])
    assert.equal(originFromHeaders(hdr({ host }), LAN), null, JSON.stringify(host));
});

test("site address: PUBLIC_URL is an optional bare-origin override", () => {
  const old = process.env.PUBLIC_URL;
  try {
    process.env.PUBLIC_URL = "https://fest.example.org/";
    assert.equal(overrideBase(), "https://fest.example.org");
    process.env.PUBLIC_URL = "https://fest.example.org/some/path";
    assert.equal(overrideBase(), null);
    process.env.PUBLIC_URL = "";
    assert.equal(overrideBase(), null);
  } finally {
    if (old === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = old;
  }
});

// ---------------- roles, permissions and scoring (the spec, written out) ----------------
import { can, homePath, ROLES, type Perm, type Role } from "../src/lib/permissions";
import { CATEGORIES, TOTAL_MAX, parseMarksText, validMarks } from "../src/lib/scoring";
import { normalizeUsername } from "../src/lib/users";

const ALL_PERMS: Perm[] = ["event_admin", "checkin", "evaluate", "score_demo", "score_web", "score_graphics", "view_project", "view_logo", "see_all_scores", "manage_users"];

test("permissions: exactly what each role may do", () => {
  const allowed: Record<Role, Perm[]> = {
    owner: ALL_PERMS,                                                                           // everything
    admin: ALL_PERMS.filter((p) => p !== "manage_users"),                                        // everything except managing staff
    desk: ["checkin"],                                                                           // check teams in, nothing else
    eval_web: ["evaluate", "score_web", "view_project"],                                         // web marks only
    eval_graphics: ["evaluate", "score_graphics", "view_logo"],                                  // graphics marks only
  };
  for (const role of ROLES)
    for (const perm of ALL_PERMS)
      assert.equal(can(role, perm), allowed[role].includes(perm), `${role} / ${perm}`);
  assert.equal(can(null, "checkin"), false);
  assert.equal(can(undefined, "evaluate"), false);
});

test("permissions: only owner/admin score the demonstration; only owner manages accounts", () => {
  assert.deepEqual(ROLES.filter((r) => can(r, "score_demo")), ["owner", "admin"]);
  assert.deepEqual(ROLES.filter((r) => can(r, "manage_users")), ["owner"]);
  assert.deepEqual(ROLES.filter((r) => can(r, "checkin")), ["owner", "admin", "desk"]);
});

test("each role lands on a page it is allowed to open", () => {
  assert.equal(homePath("owner"), "/admin");
  assert.equal(homePath("admin"), "/admin");
  assert.equal(homePath("desk"), "/gate");
  assert.equal(homePath("eval_web"), "/evaluate");
  assert.equal(homePath("eval_graphics"), "/evaluate");
});

test("scoring: demo 10 + web 25 + graphics 15 = 50, half points only", () => {
  assert.equal(CATEGORIES.DEMO.max, 10);
  assert.equal(CATEGORIES.WEB.max, 25);
  assert.equal(CATEGORIES.GRAPHICS.max, 15);
  assert.equal(TOTAL_MAX, 50);
  assert.equal(validMarks(25, 25), 25);
  assert.equal(validMarks(0, 25), 0);
  assert.equal(validMarks(12.5, 25), 12.5);
  assert.equal(validMarks(null, 25), null);
  for (const bad of [25.5, -0.5, 12.3, "12", NaN, Infinity, undefined, true]) assert.equal(validMarks(bad, 25), "invalid", String(bad));
  assert.equal(validMarks(15.5, 15), "invalid");
  assert.equal(validMarks(10.5, 10), "invalid");
  assert.equal(parseMarksText("14.5", 15), 14.5);
  assert.equal(parseMarksText("16", 15), null);
  assert.equal(parseMarksText("1e1", 15), null);
});

test("usernames: lowercase, 3-32 of a-z 0-9 . _ -", () => {
  assert.equal(normalizeUsername("  Riya.Web "), "riya.web");
  for (const bad of ["ab", "has space", "x".repeat(33), "bad@name", "", null, "tab\tname"]) assert.equal(normalizeUsername(bad), null, String(bad));
});

test("schedule: the three times decide the projector screen", () => {
  const reveal = new Date("2026-12-12T13:30:00Z"), opens = new Date("2026-12-12T14:00:00Z"), closes = new Date("2026-12-12T17:00:00Z");
  const at = (iso: string) => computePhase(new Date(iso), reveal, opens, closes);
  assert.equal(at("2026-12-12T13:29:59Z"), "PRE_EVENT");
  assert.equal(at("2026-12-12T13:30:00Z"), "PROBLEM", "exactly at the release time");
  assert.equal(at("2026-12-12T13:59:59Z"), "PROBLEM");
  assert.equal(at("2026-12-12T14:00:00Z"), "SUBMISSION", "exactly at the opening time");
  assert.equal(at("2026-12-12T16:59:59Z"), "SUBMISSION");
  assert.equal(at("2026-12-12T17:00:00Z"), "CLOSED", "exactly at the close time");
  // unset times
  assert.equal(computePhase(new Date("2030-01-01"), null, null, null), "PRE_EVENT");
  assert.equal(computePhase(new Date("2026-12-12T14:00:00Z"), null, opens, null), "SUBMISSION", "no release time: opens straight into submissions");
  assert.equal(computePhase(new Date("2030-01-01"), reveal, opens, null), "SUBMISSION", "no close time: stays open");
  // agrees with the submit API's own window rule
  for (const t of ["2026-12-12T13:00:00Z", "2026-12-12T15:00:00Z", "2026-12-12T18:00:00Z"]) {
    const w = computeWindowState(new Date(t), opens, closes);
    assert.equal(at(t) === "SUBMISSION", w === "OPEN");
    assert.equal(at(t) === "CLOSED", w === "CLOSED");
  }
});

test("schedule: countdown targets per screen", () => {
  const r = new Date("2026-12-12T13:30:00Z"), o = new Date("2026-12-12T14:00:00Z"), c = new Date("2026-12-12T17:00:00Z");
  assert.equal(nextCountdown("PRE_EVENT", r, o, c)?.target, r);
  assert.equal(nextCountdown("PROBLEM", r, o, c)?.target, o);
  assert.equal(nextCountdown("SUBMISSION", r, o, c)?.target, c);
  assert.equal(nextCountdown("CLOSED", r, o, c), null);
  assert.equal(nextCountdown("PRE_EVENT", null, null, null), null);
});

test("schedule: times must be in order", () => {
  const d = (h: number) => new Date(Date.UTC(2026, 11, 12, h));
  assert.equal(validateSchedule(d(1), d(2), d(3)), null);
  assert.equal(validateSchedule(d(1), d(1), d(3)), null, "release and opening at the same moment is fine");
  assert.equal(validateSchedule(null, null, null), null);
  assert.match(validateSchedule(d(3), d(2), d(4)) ?? "", /released before/);
  assert.match(validateSchedule(d(1), d(3), d(3)) ?? "", /close after/);
  assert.match(validateSchedule(d(1), null, d(1)) ?? "", /close after/);
});

test("problem statement link: http(s) only, no credentials, '' clears", () => {
  assert.deepEqual(parseProblemUrl("  https://example.org/a.pdf "), { ok: true, url: "https://example.org/a.pdf" });
  assert.deepEqual(parseProblemUrl(""), { ok: true, url: "" });
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://x.org/a.pdf", "not a url", "https://user:pw@example.org/a.pdf", "https://x.org/" + "a".repeat(2100)])
    assert.equal(parseProblemUrl(bad).ok, false, bad.slice(0, 30));
});

import { buildStandings, type ScoreRow } from "../src/lib/leaderboard";
import { csvSafe } from "../src/lib/csvsafe";

const row = (id: string, name: string, demo: number | null, web: number | null, graphics: number | null, first: string | null = null): ScoreRow => ({
  team_id: id, code: `CH-${id}`, name, semester: null, leader_name: "L", leader_email: "l@x.in",
  member_count: 3, present_count: 2, checked_in: true, demo, web, graphics, first_submitted_at: first,
});

test("Leaderboard: ranks by total, ties share a rank, incomplete teams are unranked and listed last", () => {
  const s = buildStandings([
    row("a", "Alpha", 8, 20, 10),          // 38
    row("b", "Bravo", 10, 25, 15),         // 50
    row("c", "Charlie", 9, 19, 10, "2026-01-01T10:00:00Z"), // 38, tie with Alpha
    row("d", "Delta", 10, 25, null),       // incomplete, must NOT outrank anyone
    row("e", "Echo", 5, 10, 5),            // 20
  ]);
  assert.deepEqual(s.map((x) => x.name), ["Bravo", "Charlie", "Alpha", "Echo", "Delta"]); // Charlie submitted first
  assert.deepEqual(s.map((x) => x.rank), [1, 2, 2, 4, null]); // competition ranking: 1,2,2,4
  assert.equal(s[1].tied && s[2].tied, true);
  assert.equal(s[0].tied, false);
  assert.equal(s[4].complete, false);
  assert.equal(s[4].marked, 2);
});

test("Leaderboard: no scores at all gives no ranks; half marks add up", () => {
  const s = buildStandings([row("a", "Alpha", null, null, null), row("b", "Bravo", 7.5, 12.5, 3.5)]);
  assert.equal(s[0].name, "Bravo");
  assert.equal(s[0].total, 23.5);
  assert.equal(s[0].rank, 1);
  assert.equal(s[1].rank, null);
});

test("CSV export: formula-looking text is neutralised", () => {
  assert.equal(csvSafe("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvSafe(null), "");
  assert.equal(csvSafe("Asha"), "Asha");
});

import { cleanMembers } from "../src/lib/teamdata";
test("Team editor: attendance flag is passed through only when it is a real boolean", () => {
  const r = cleanMembers([
    { name: "A", email: "a@x.in", phone: "", isLeader: true, attended: true },
    { name: "B", email: "b@x.in", phone: "", isLeader: false, attended: "yes" },
    { name: "C", email: "c@x.in", phone: "", isLeader: false },
    { name: "D", email: "d@x.in", phone: "", isLeader: false, attended: false },
  ]);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.value.map((m) => m.attended), [true, undefined, undefined, false]);
});
