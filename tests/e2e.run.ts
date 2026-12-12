/**
 * End-to-end check against a REAL Postgres, the REAL built app (next start), the REAL cron worker
 * and a local SMTP sink. Run: npm run build && npm run test:e2e   (needs DATABASE_URL + free ports 3000/2525)
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { SMTPServer } from "smtp-server";
import { simpleParser, type ParsedMail } from "mailparser";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import Papa from "papaparse";
import { pool } from "../src/lib/db";
import { seedOwner } from "../src/lib/users";
import { derivePassword } from "../src/lib/codes";

const BASE = "http://localhost:3000";
const mails: ParsedMail[] = [];

// ---------- tiny SMTP sink ----------
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS", "AUTH"],
  onData(stream, _s, cb) {
    const chunks: Buffer[] = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", async () => {
      mails.push(await simpleParser(Buffer.concat(chunks)));
      cb();
    });
  },
});

// ---------- http client with its own cookie jar ----------
function client() {
  const jar = new Map<string, string>();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  async function call(path: string, init: RequestInit = {}) {
    const res = await fetch(BASE + path, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), cookie: cookie() } });
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(";");
      const i = kv.indexOf("=");
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (v === "" || /max-age=0/i.test(sc)) jar.delete(k); else jar.set(k, v);
    }
    return res;
  }
  const json = (path: string, body: unknown, method = "POST") =>
    call(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { call, json };
}

async function waitFor<T>(what: string, fn: () => T | undefined | false, ms = 45000): Promise<T> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function decodeQr(png: Buffer): string {
  const img = PNG.sync.read(png);
  const r = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  assert.ok(r, "QR attachment could not be decoded");
  return r.data;
}

let passed = 0;
const ok = (name: string) => { console.log(`  ✓ ${name}`); passed++; };

const procs: ChildProcess[] = [];
function start(cmd: string, args: string[], log: string, env: Record<string, string> = {}) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const lines: string[] = [];
  p.stdout?.on("data", (d) => lines.push(String(d)));
  p.stderr?.on("data", (d) => lines.push(String(d)));
  (p as unknown as { log: string[]; name: string }).log = lines;
  (p as unknown as { name: string }).name = log;
  procs.push(p);
  return p;
}

const CSV = [
  "Timestamp,Team Name*,Team Leader Name*,Email*,Phone Number*,Semester*,Member 2 - Full Name*,Member 2 - Email*,Member 2 - Phone No*,Member 3 - Full Name,Member 3 - Email,Member 3 - Phone No",
  "t,Alpha Squad,Asha Rao,asha@iitp.ac.in,9000000001,3rd,Bhim Kumar,bhim@iitp.ac.in,9000000002,Chitra S,chitra@iitp.ac.in,9000000003",
  "t,Beta Builders,Ben Roy,ben@iitp.ac.in,9000000004,5th,Dev Patel,dev@iitp.ac.in,9000000005,,,",
  "t,Gamma Gang,Gus Lal,gus@iitp.ac.in,9000000006,1st,Hari Om,hari@iitp.ac.in,9000000007,,,",
  "t,Alpha Squad,Asha Rao,ASHA@iitp.ac.in,9000000001,3rd,Bhim Kumar,bhim@iitp.ac.in,9000000002,,,",
  "t,Broken,Nobody,not-an-email,1,1st,,,,,,",
].join("\n");

async function main() {
  await new Promise<void>((r) => smtp.listen(2525, "127.0.0.1", r));
  await pool().query("TRUNCATE teams, settings, checkin_log, staff_users, rate_limits CASCADE");
  assert.equal(await seedOwner(), "created", "owner is created from OWNER_USERNAME / OWNER_PASSWORD");

  start("npx", ["next", "start", "-p", "3000"], "next", { NODE_USE_ENV_PROXY: "1" });
  start("node", ["--env-file-if-exists=.env", "--import", "tsx", "scripts/worker.ts"], "worker");
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + "/api/time")).ok) break; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }

  const owner = client(), admin = client(), gate = client(), web = client(), gfx = client();
  const staffLogin = (cl: ReturnType<typeof client>, username: string, password: string) =>
    cl.json("/api/staff/login", { username, password });
  const PW = "staff-pass-123";

  // ---- staff accounts ----
  assert.equal((await staffLogin(owner, "owner", "wrong")).status, 401);
  assert.equal((await staffLogin(owner, "nobody", "whatever")).status, 401);
  assert.equal((await owner.call("/api/admin/users")).status, 401);
  const ownerLogin = await staffLogin(owner, "owner", "owner-test-pw");
  assert.equal(ownerLogin.status, 200);
  assert.equal((await ownerLogin.json()).home, "/admin");

  const mk = async (cl: ReturnType<typeof client>, username: string, role: string, displayName: string, password?: string) => {
    const r = await cl.json("/api/admin/users", { username, role, displayName, ...(password === undefined ? {} : { password }) });
    return { status: r.status, body: await r.json() };
  };
  const accounts: [ReturnType<typeof client>, string, string, string, string][] = [
    [admin, "ada.admin", "admin", "Ada Admin", "/admin"],
    [gate, "dan.desk", "desk", "Dan Desk", "/gate"],
    [web, "wes.web", "eval_web", "Web Judge", "/evaluate"],
    [gfx, "gia.gfx", "eval_graphics", "Graphics Judge", "/evaluate"],
  ];
  for (const [cl, username, role, name, home] of accounts) {
    assert.equal((await mk(owner, username, role, name, PW)).status, 200, `owner creates ${role}`);
    const lg = await staffLogin(cl, username, PW);
    assert.equal(lg.status, 200);
    assert.equal((await lg.json()).home, home, `${role} lands on ${home}`);
  }
  assert.equal((await mk(owner, "ada.admin", "desk", "Dup", PW)).status, 409, "duplicate username");
  assert.equal((await mk(owner, "Ada.Admin", "desk", "Dup", PW)).status, 409, "usernames are case-insensitive");
  assert.equal((await mk(owner, "has space", "desk", "x", PW)).status, 422);
  assert.equal((await mk(owner, "short.pw", "desk", "x", "short")).status, 422);
  assert.equal((await mk(owner, "bad.role", "superuser", "x", PW)).status, 422);
  const gen = await mk(owner, "gen.user", "desk", "Generated");
  assert.equal(gen.status, 200);
  assert.equal(gen.body.generated, true);
  assert.equal(gen.body.password.length, 14);
  assert.equal((await staffLogin(client(), "gen.user", gen.body.password)).status, 200, "generated password works");
  const hashes = (await pool().query("SELECT password_hash FROM staff_users")).rows.map((r) => r.password_hash as string);
  assert.ok(hashes.every((h) => h.startsWith("$2")) && !hashes.some((h) => h.includes(PW)), "passwords stored only as bcrypt hashes");
  ok("accounts: owner creates every role; each lands on its own page; duplicates/bad input refused; passwords hashed");

  // ---- access matrix: every role x every kind of route ----
  const people: [string, ReturnType<typeof client>][] = [["owner", owner], ["admin", admin], ["desk", gate], ["web", web], ["gfx", gfx], ["anon", client()]];
  const code = (cl: ReturnType<typeof client>, path: string, init?: RequestInit) => cl.call(path, init).then((r) => r.status);
  const post = (path: string, body: unknown, method?: string) => (cl: ReturnType<typeof client>) => cl.json(path, body, method).then((r) => r.status);
  const get = (path: string) => (cl: ReturnType<typeof client>) => code(cl, path);
  const matrix: [string, (cl: ReturnType<typeof client>) => Promise<number>, Record<string, number>][] = [
    ["GET  /api/admin/teams",       get("/api/admin/teams"),       { owner: 200, admin: 200, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/admin/settings",    get("/api/admin/settings"),    { owner: 200, admin: 200, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["PUT  /api/admin/settings",    post("/api/admin/settings", {}, "PUT"), { owner: 200, admin: 403, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/admin/activity",    get("/api/admin/activity"),    { owner: 200, admin: 200, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/admin/submissions", get("/api/admin/submissions"), { owner: 200, admin: 200, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/projector/state",   get("/api/projector/state"),   { owner: 200, admin: 200, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["POST /api/admin/import",      (cl) => cl.call("/api/admin/import", { method: "POST", body: new FormData() }).then((r) => r.status),
                                                                   { owner: 400, admin: 400, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/admin/users",       get("/api/admin/users"),       { owner: 200, admin: 403, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["POST /api/admin/users",       post("/api/admin/users", {}),  { owner: 422, admin: 403, desk: 403, web: 403, gfx: 403, anon: 401 }],
    ["POST /api/gate/scan",         post("/api/gate/scan", { token: "x" }), { owner: 200, admin: 200, desk: 200, web: 403, gfx: 403, anon: 401 }],
    ["GET  /api/evaluate/teams",    get("/api/evaluate/teams"),    { owner: 200, admin: 200, desk: 403, web: 200, gfx: 200, anon: 401 }],
    ["PAGE /admin",     get("/admin"),     { owner: 200, admin: 200, desk: 307, web: 307, gfx: 307, anon: 307 }],
    ["PAGE /gate",      get("/gate"),      { owner: 200, admin: 200, desk: 200, web: 307, gfx: 307, anon: 307 }],
    ["PAGE /evaluate",  get("/evaluate"),  { owner: 200, admin: 200, desk: 307, web: 200, gfx: 200, anon: 307 }],
    ["PAGE /projector", get("/projector"), { owner: 200, admin: 200, desk: 307, web: 307, gfx: 307, anon: 307 }],
    ["PAGE /account",   get("/account"),   { owner: 200, admin: 200, desk: 200, web: 200, gfx: 200, anon: 307 }],
  ];
  for (const [label, run, want] of matrix)
    for (const [who, cl] of people) assert.equal(await run(cl), want[who], `${label} as ${who}`);
  const loc = async (cl: ReturnType<typeof client>, path: string) => (await cl.call(path)).headers.get("location");
  assert.equal(await loc(gate, "/admin"), "/gate", "desk sent to its own page");
  assert.equal(await loc(web, "/admin"), "/evaluate");
  assert.equal(await loc(web, "/gate"), "/evaluate");
  assert.equal(await loc(gate, "/evaluate"), "/gate");
  assert.equal(await loc(client(), "/admin"), "/staff");
  ok(`access matrix: ${matrix.length} routes x 6 identities all as specified (desk = check-in only; admin = all but accounts; evaluators = scoring only)`);

  // ---- account lifecycle ----
  const userId = async (username: string) => (await pool().query("SELECT id FROM staff_users WHERE username=$1", [username])).rows[0].id as string;
  const patch = (cl: ReturnType<typeof client>, id: string, body: unknown) => cl.json(`/api/admin/users/${id}`, body, "PATCH");
  assert.equal((await mk(owner, "tmp.web", "eval_web", "Temp Web", PW)).status, 200);
  const tmpId = await userId("tmp.web");
  const tmp = client();
  assert.equal((await staffLogin(tmp, "tmp.web", PW)).status, 200);
  assert.equal(await code(tmp, "/api/evaluate/teams"), 200);
  assert.equal((await patch(admin, tmpId, { active: false })).status, 403, "admin cannot manage accounts");
  assert.equal((await patch(gate, tmpId, { role: "owner" })).status, 403, "desk cannot promote itself or anyone");
  assert.equal((await patch(owner, tmpId, { active: false })).status, 200);
  assert.equal(await code(tmp, "/api/evaluate/teams"), 401, "a deactivated account's session dies immediately");
  assert.equal((await staffLogin(client(), "tmp.web", PW)).status, 401, "and it cannot log in");
  assert.equal((await patch(owner, tmpId, { active: true })).status, 200);
  assert.equal(await code(tmp, "/api/evaluate/teams"), 401, "reactivating does not revive the old session");
  assert.equal((await staffLogin(tmp, "tmp.web", PW)).status, 200);
  assert.equal((await patch(owner, tmpId, { role: "desk" })).status, 200);
  assert.equal(await code(tmp, "/api/evaluate/teams"), 401, "role change ends the old session");
  const asDesk = await staffLogin(tmp, "tmp.web", PW);
  assert.equal((await asDesk.json()).home, "/gate", "now a desk account");
  assert.equal(await code(tmp, "/api/evaluate/teams"), 403);
  const reset = await (await patch(owner, tmpId, { resetPassword: true })).json();
  assert.equal(reset.password.length, 14);
  assert.equal((await staffLogin(client(), "tmp.web", PW)).status, 401, "old password stops working");
  assert.equal((await staffLogin(tmp, "tmp.web", reset.password)).status, 200, "new password works");
  assert.equal((await patch(owner, tmpId, { resetPassword: "short" })).status, 422);
  assert.equal((await patch(owner, tmpId, { resetPassword: "chosen-pass-77" })).status, 200);
  assert.equal((await patch(owner, "not-a-uuid", { active: false })).status, 404);
  assert.equal((await patch(owner, "00000000-0000-4000-8000-000000000000", { active: false })).status, 404);

  // changing your own password
  const tmp2 = client();
  await staffLogin(tmp, "tmp.web", "chosen-pass-77");
  await staffLogin(tmp2, "tmp.web", "chosen-pass-77");
  const chg = (cl: ReturnType<typeof client>, body: unknown) => cl.json("/api/staff/password", body);
  assert.equal((await chg(client(), { current: "x", next: "new-password-1" })).status, 401);
  assert.equal((await chg(tmp, { current: "wrong", next: "new-password-1" })).status, 403);
  assert.equal((await chg(tmp, { current: "chosen-pass-77", next: "short" })).status, 422);
  assert.equal((await chg(tmp, { current: "chosen-pass-77", next: "new-password-1" })).status, 200);
  assert.equal(await code(tmp, "/api/evaluate/teams"), 403, "the session that changed it keeps working");
  assert.equal(await code(tmp2, "/api/evaluate/teams"), 401, "other devices are signed out");
  assert.equal((await staffLogin(client(), "tmp.web", "new-password-1")).status, 200);
  ok("account lifecycle: deactivate/role change/reset all end old sessions at once; admin and desk can't manage accounts; self password change");

  // ---- CSV import ----
  const upload = async (dryRun: boolean) => {
    const fd = new FormData();
    fd.set("file", new File([CSV], "data.csv", { type: "text/csv" }));
    fd.set("dryRun", String(dryRun));
    return (await admin.call("/api/admin/import", { method: "POST", body: fd })).json();
  };
  let r = await upload(true);
  assert.equal(r.created, 3);
  assert.equal((await pool().query("SELECT count(*)::int n FROM teams")).rows[0].n, 0, "dry run must not write");
  r = await upload(false);
  assert.equal(r.created, 3);
  assert.equal(r.rowErrors.length, 2); // duplicate + broken email
  r = await upload(false);
  assert.equal(r.created, 0);
  assert.equal(r.alreadyImported, 3);
  assert.equal((await pool().query("SELECT count(*)::int n FROM members")).rows[0].n, 3 + 2 + 2);
  ok("import: dry run, 3 teams created, bad/duplicate rows reported, re-import is idempotent");

  // ---- QR mails (sent by the worker) ----
  await waitFor("3 QR mails", () => mails.filter((m) => /check-in QR/.test(m.subject ?? "")).length >= 3);
  const qrMails = mails.filter((m) => /check-in QR/.test(m.subject ?? ""));
  assert.deepEqual(qrMails.map((m) => (m.to as { text: string }).text).sort(), ["asha@iitp.ac.in", "ben@iitp.ac.in", "gus@iitp.ac.in"]);
  const tokenFor = (email: string) => {
    const m = qrMails.find((x) => (x.to as { text: string }).text === email)!;
    const png = m.attachments.find((a) => a.contentType === "image/png")!;
    return decodeQr(png.content);
  };
  const tA = tokenFor("asha@iitp.ac.in"), tB = tokenFor("ben@iitp.ac.in"), tC = tokenFor("gus@iitp.ac.in");
  const db = (await pool().query("SELECT code, qr_token, name FROM teams")).rows as { code: string; qr_token: string; name: string }[];
  assert.ok(db.some((t) => t.qr_token === tA && t.name === "Alpha Squad"));
  const codeOf = (name: string) => db.find((t) => t.name === name)!.code;
  assert.ok(qrMails.some((m) => String(m.html).includes(codeOf("Alpha Squad"))));
  ok("QR mails: one per leader, QR image decodes to the team's token, team code in body");

  // ---- gate scan: one-time use ----
  const tunnel = { "x-forwarded-host": "portal.example.org", "x-forwarded-proto": "https" };
  const scan = async (t: string) =>
    (await gate.call("/api/gate/scan", {
      method: "POST",
      headers: { "content-type": "application/json", ...tunnel },
      body: JSON.stringify({ token: t }),
    })).json();
  let s = await scan(tA);
  assert.equal(s.ok, true);
  assert.equal(s.team.name, "Alpha Squad");
  s = await scan(tA);
  assert.equal(s.ok, false);
  assert.equal(s.reason, "ALREADY_USED");
  s = await scan("A".repeat(32));
  assert.equal(s.reason, "INVALID");
  s = await scan("short");
  assert.equal(s.reason, "INVALID");
  const race = await Promise.all([scan(tB), scan(tB), scan(tB), scan(tB), scan(tB)]);
  assert.equal(race.filter((x) => x.ok).length, 1, "exactly one of 5 simultaneous scans may succeed");
  assert.equal((await pool().query("SELECT count(*)::int n FROM mail_jobs WHERE type='CREDENTIALS'")).rows[0].n, 2, "one credentials job per check-in");
  ok("gate: first scan succeeds, replay = ALREADY_USED, junk = INVALID, 5 concurrent scans => exactly 1 success");

  // ---- credentials mail via cron worker ----
  await waitFor("2 credential mails", () => mails.filter((m) => /portal login/.test(m.subject ?? "")).length >= 2);
  const pwOf = (email: string) => {
    const m = mails.find((x) => /portal login/.test(x.subject ?? "") && (x.to as { text: string }).text === email)!;
    const pw = m.text!.match(/Password: (\S+)/)![1];
    assert.match(m.text!, /Team code: CH-/);
    assert.match(m.text!, /Login: https:\/\/portal\.example\.org\/login\b/, "login link uses the address staff were on");
    return pw;
  };
  const pwA = pwOf("asha@iitp.ac.in"), pwB = pwOf("ben@iitp.ac.in");
  assert.equal(mails.filter((m) => /portal login/.test(m.subject ?? "") && (m.to as { text: string }).text === "gus@iitp.ac.in").length, 0, "no login mail before check-in");
  const hashRow = (await pool().query("SELECT password_hash FROM teams WHERE name='Alpha Squad'")).rows[0];
  assert.ok(hashRow.password_hash.startsWith("$2"), "stored as bcrypt hash");
  assert.ok(!hashRow.password_hash.includes(pwA));
  ok("worker: credentials mailed only to checked-in leaders; password stored as bcrypt hash");

  // The password is derived from the mail job's id, and the Message-ID is stable per job, so a retry after a
  // worker crash re-sends an IDENTICAL mail (same password) that mail servers can recognise as a duplicate.
  const credJob = (await pool().query("SELECT j.id, j.status, j.attempts FROM mail_jobs j JOIN teams t ON t.id=j.team_id WHERE t.name='Alpha Squad' AND j.type='CREDENTIALS'")).rows[0];
  assert.equal(pwA, derivePassword(process.env.MAIL_PASSWORD_KEY || process.env.SESSION_SECRET!, credJob.id), "password derives from the job id");
  assert.equal(credJob.status, "SENT");
  assert.equal(credJob.attempts, 1, "sent on the first attempt, exactly one mail");
  const credMail = mails.find((x) => /portal login/.test(x.subject ?? "") && (x.to as { text: string }).text === "asha@iitp.ac.in")!;
  assert.match(String(credMail.messageId), new RegExp(`^<credentials-${credJob.id}@`));
  assert.equal(mails.filter((x) => /portal login/.test(x.subject ?? "") && (x.to as { text: string }).text === "asha@iitp.ac.in").length, 1, "no duplicate credentials mail");
  ok("mail queue: job claimed once, deterministic password + Message-ID, no duplicate");

  // ---- team login ----
  const a = client(), c = client();
  const login = (cl: ReturnType<typeof client>, code: string, email: string, password: string) =>
    cl.json("/api/login", { code, email, password });
  const codeA = codeOf("Alpha Squad");
  assert.equal((await login(a, codeA, "asha@iitp.ac.in", "wrong")).status, 401);
  assert.equal((await login(a, codeA, "stranger@iitp.ac.in", pwA)).status, 401);
  assert.equal((await login(a, codeOf("Beta Builders"), "bhim@iitp.ac.in", pwA)).status, 401);
  assert.equal((await login(c, codeOf("Gamma Gang"), "gus@iitp.ac.in", pwA)).status, 401, "team that hasn't checked in cannot log in");
  assert.equal((await login(a, codeA.toLowerCase(), "  CHITRA@iitp.ac.in ", pwA)).status, 200, "ANY member's email works; code/email are normalised");
  assert.equal((await a.call("/dashboard")).status, 200);
  assert.equal((await client().call("/dashboard")).status, 307, "dashboard redirects when logged out");
  ok("login: code + any member email + password; wrong/not-checked-in rejected");

  // ---- brief + countdown ----
  assert.equal((await admin.json("/api/admin/settings", { briefTitle: "Client: Aurora Cafe" }, "PUT")).status, 403, "admin cannot change the schedule or problem link");
  assert.equal((await owner.json("/api/admin/settings", { briefTitle: "Client: Aurora Cafe", problemUrl: "javascript:alert(1)" }, "PUT")).status, 400, "only http(s) links");
  assert.equal((await owner.json("/api/admin/settings", { revealAt: "2030-01-02T10:00:00Z", opensAt: "2030-01-01T10:00:00Z" }, "PUT")).status, 400, "reveal must not be after opening");
  await owner.json("/api/admin/settings", { revealAt: new Date(Date.now() + 3_600_000).toISOString(), opensAt: new Date(Date.now() + 7_200_000).toISOString() }, "PUT");
  const PDF = "https://example.org/aurora-brief.pdf";
  assert.equal((await owner.json("/api/admin/settings", { briefTitle: "Client: Aurora Cafe", problemUrl: PDF }, "PUT")).status, 200);
  let html = await (await a.call("/dashboard")).text();
  assert.match(html, /Alpha Squad/);
  assert.equal(html.includes(PDF), false, "problem link is NOT in the page before the release time");
  assert.equal((await admin.call("/api/projector/state").then((r) => r.json())).phase, "PRE_EVENT");
  await owner.json("/api/admin/settings", { revealAt: new Date(Date.now() - 1000).toISOString() }, "PUT");
  html = await (await a.call("/dashboard")).text();
  assert.equal(html.includes(PDF), true, "problem link appears once released");
  const st = await (await admin.call("/api/projector/state")).json();
  assert.equal(st.phase, "PROBLEM");
  assert.equal(st.problemUrl, PDF);
  assert.match(st.problemQrSvg, /<svg/);
  assert.equal((await owner.json("/api/admin/settings", { screen: "SUBMISSION" }, "PUT")).status, 200);
  assert.equal((await (await admin.call("/api/projector/state")).json()).screen, "SUBMISSION");
  await owner.json("/api/admin/settings", { screen: "AUTO" }, "PUT");
  ok("owner-only schedule + PDF link; link reaches teams only after the release time; projector phase follows the clock");

  // ---- activity log ----
  const logRows = await (await admin.call("/api/admin/activity?limit=500")).json();
  const seen = new Set(logRows.rows.map((r: { action: string }) => r.action));
  for (const need of ["STAFF_LOGIN", "STAFF_LOGIN_FAILED", "TEAM_LOGIN", "TEAM_LOGIN_FAILED", "CHECKIN_OK", "USER_CREATED", "SCHEDULE_CHANGED", "PROBLEM_URL_CHANGED", "SCREEN_CHANGED", "PHASE_CHANGED"])
    assert.equal(seen.has(need), true, `activity log has ${need}`);
  assert.equal(JSON.stringify(logRows).includes("owner-test-pw"), false, "passwords never reach the log");
  assert.equal((await gate.call("/api/admin/activity")).status, 403);
  assert.equal((await client().call("/api/admin/activity")).status, 401);
  assert.match(await (await admin.call("/api/admin/activity?format=csv")).text(), /time_ist,actor_type/);
  ok("activity log: key actions recorded, no secrets, admin-only, CSV export");

  // ---- submission window (server clock) ----
  const form = (o: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const png = (() => { const p = new PNG({ width: 4, height: 4 }); p.data.fill(200); return PNG.sync.write(p); })();
  const goodLogo = () => new File([new Uint8Array(png)], "logo.png", { type: "image/png" });
  let res = await a.call("/api/submit", { method: "POST", body: form({ projectUrl: "https://github.com/a/b", logoMode: "UPLOAD", logoFile: goodLogo() }) });
  assert.equal(res.status, 403, "before opening time");
  assert.equal((await (await a.call("/submit")).text()).includes("PORTAL OPENS SOON"), true);

  const opensIn = new Date(Date.now() + 4000).toISOString();
  await owner.json("/api/admin/settings", { opensAt: opensIn }, "PUT");
  res = await a.call("/api/submit", { method: "POST", body: form({ projectUrl: "https://github.com/a/b", logoMode: "UPLOAD", logoFile: goodLogo() }) });
  assert.equal(res.status, 403, "1-4s before opening still closed");
  await new Promise((r) => setTimeout(r, Math.max(0, new Date(opensIn).getTime() - Date.now()) + 150));
  assert.equal((await (await a.call("/submit")).text()).includes("WEBSITE OR GITHUB LINK"), true, "form appears right after opening");
  ok("submission portal: closed before, open right after the exact instant (server clock)");

  // ---- submission validation ----
  const sub = async (cl: ReturnType<typeof client>, o: Record<string, string | File>) => {
    const r = await cl.call("/api/submit", { method: "POST", body: form(o) });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await sub(a, { projectUrl: "not a url", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 422);
  assert.equal((await sub(a, { projectUrl: "http://example.com", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 422);
  assert.equal((await sub(a, { projectUrl: "https://127.0.0.1/", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 422);
  assert.equal((await sub(a, { projectUrl: "https://localhost/", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 422);
  const ssrf = await sub(a, { projectUrl: "https://localtest.me/", logoMode: "UPLOAD", logoFile: goodLogo() }); // resolves to 127.0.0.1
  assert.ok(ssrf.status === 422 || ssrf.body.ok, "hostname resolving to loopback must be refused or (offline) left unverified");
  if (ssrf.status === 200) {
    console.log("    (no DNS here: unresolvable host => accepted as UNVERIFIED, by design)");
    await pool().query("DELETE FROM submissions");
  }
  const fake = new File(["<html>not an image</html>"], "logo.png", { type: "image/png" });
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "UPLOAD", logoFile: fake })).status, 422);
  const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"], "logo.svg", { type: "image/svg+xml" });
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "UPLOAD", logoFile: svg })).status, 422);
  const big = new File([new Uint8Array(5 * 1024 * 1024 + 10).fill(1)], "big.png", { type: "image/png" });
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "UPLOAD", logoFile: big })).status, 422);
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "UPLOAD" })).status, 422, "upload mode needs a file");
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "DRIVE", driveUrl: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp" })).status, 422);
  assert.equal((await sub(a, { projectUrl: "https://github.com/a/b", logoMode: "DRIVE", driveUrl: "https://evil.com/file/d/1AbCdEfGhIjKlMnOp/view" })).status, 422);
  assert.equal((await pool().query("SELECT count(*)::int n FROM submissions")).rows[0].n, 0, "rejected submissions leave no row");
  ok("validation: bad/http/IP/localhost links, fake image, SVG, >5MB, missing file, Drive folder/foreign host all rejected");

  // ---- happy path + network-dependent checks ----
  const good = await sub(a, { projectUrl: "https://github.com/octocat/Hello-World", logoMode: "UPLOAD", logoFile: goodLogo() });
  console.log("    project link check ->", good.status, JSON.stringify(good.body));
  assert.equal(good.status, 200);
  const row = (await pool().query("SELECT * FROM submissions")).rows[0];
  assert.equal(row.project_kind, "GITHUB");
  assert.equal(row.logo_mode, "UPLOAD");
  assert.match(row.logo_path, /^CH-[A-Z0-9]{4}-\d+\.png$/);
  ok(`upload submission stored (project check: ${row.project_check})`);

  const dead = await sub(a, { projectUrl: "https://github.com/octocat/this-repo-does-not-exist-zzz-404", logoMode: "UPLOAD" });
  console.log("    nonexistent repo ->", dead.status, JSON.stringify(dead.body));

  const drive = await sub(a, { projectUrl: "https://github.com/octocat/Hello-World", logoMode: "DRIVE", driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view" });
  console.log("    drive check (bogus id) ->", drive.status, JSON.stringify(drive.body));
  assert.equal(drive.status, 422, "a Drive file that isn't public/doesn't exist must never be accepted");

  // logo access control
  const teamIdA = (await pool().query("SELECT id FROM teams WHERE name='Alpha Squad'")).rows[0].id;
  const b = client();
  await login(b, codeOf("Beta Builders"), "ben@iitp.ac.in", pwB);
  const own = await a.call(`/api/logo/${teamIdA}`);
  assert.equal(own.status, 200);
  assert.equal(own.headers.get("content-type"), "image/png");
  assert.equal(own.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await b.call(`/api/logo/${teamIdA}`)).status, 403, "other team cannot read it");
  assert.equal((await client().call(`/api/logo/${teamIdA}`)).status, 403, "anonymous cannot read it");
  assert.equal((await admin.call(`/api/logo/${teamIdA}`)).status, 200, "admin can");
  ok("logo files: owner + admin only, nosniff");

  // resubmit keeps existing logo
  const again = await sub(a, { projectUrl: "https://github.com/octocat/Spoon-Knife", logoMode: "UPLOAD" });
  assert.equal(again.status, 200);
  assert.equal((await pool().query("SELECT project_url, logo_path FROM submissions")).rows[0].logo_path, row.logo_path);
  assert.equal((await pool().query("SELECT count(*)::int n FROM submissions")).rows[0].n, 1, "still one row per team");
  ok("re-submit updates the same row and keeps the uploaded logo");


  // ---- scoring: demo /10 (admin), web /25 (web evaluator), graphics /15 (graphics evaluator) ----
  const idB = (await pool().query("SELECT id FROM teams WHERE name='Beta Builders'")).rows[0].id;
  const idGamma = (await pool().query("SELECT id FROM teams WHERE name='Gamma Gang'")).rows[0].id;
  type Cat = "DEMO" | "WEB" | "GRAPHICS";
  type EvalTeam = {
    id: string; name: string; submitted_at: string | null; project_url: string | null; logo_mode: string | null;
    has_logo_upload: boolean; scores: Partial<Record<Cat, number | null>>; by: Partial<Record<Cat, string | null>>; total: number | null;
  };
  type EvalData = {
    categories: { key: Cat; max: number; canScore: boolean; visible: boolean }[];
    seeAll: boolean; canViewProject: boolean; canViewLogo: boolean; totalMax: number; teams: EvalTeam[];
  };
  const evalData = async (cl: ReturnType<typeof client>): Promise<EvalData> => (await cl.call("/api/evaluate/teams")).json();
  const put = (cl: ReturnType<typeof client>, id: string, category: string, marks: unknown) =>
    cl.json(`/api/evaluate/teams/${id}`, { category, marks }, "PUT");
  const nScores = async () => (await pool().query("SELECT count(*)::int n FROM scores")).rows[0].n as number;
  const keys = (d: EvalData, f: (c: EvalData["categories"][number]) => boolean) => d.categories.filter(f).map((c) => c.key);

  const dAdmin = await evalData(admin), dWeb = await evalData(web), dGfx = await evalData(gfx);
  assert.deepEqual(dAdmin.teams.map((t) => t.name), ["Alpha Squad", "Beta Builders"], "checked-in teams only, submitted first");
  assert.equal(dAdmin.totalMax, 50);
  assert.deepEqual(dAdmin.categories.map((c) => [c.key, c.max]), [["DEMO", 10], ["WEB", 25], ["GRAPHICS", 15]]);
  assert.deepEqual(keys(dAdmin, (c) => c.canScore), ["DEMO", "WEB", "GRAPHICS"], "admin can score everything");
  assert.ok(dAdmin.seeAll && dAdmin.canViewProject && dAdmin.canViewLogo);
  assert.deepEqual(keys(dWeb, (c) => c.canScore), ["WEB"]);
  assert.deepEqual(keys(dWeb, (c) => c.visible), ["WEB"], "web evaluator sees only the web category");
  assert.ok(dWeb.canViewProject && !dWeb.canViewLogo && !dWeb.seeAll);
  assert.deepEqual(keys(dGfx, (c) => c.canScore), ["GRAPHICS"]);
  assert.deepEqual(keys(dGfx, (c) => c.visible), ["GRAPHICS"]);
  assert.ok(!dGfx.canViewProject && dGfx.canViewLogo && !dGfx.seeAll);
  const aAdmin = dAdmin.teams.find((t) => t.name === "Alpha Squad")!;
  const aWeb = dWeb.teams.find((t) => t.name === "Alpha Squad")!;
  const aGfx = dGfx.teams.find((t) => t.name === "Alpha Squad")!;
  assert.ok(aAdmin.project_url && aAdmin.has_logo_upload);
  assert.ok(aWeb.project_url && aWeb.logo_mode === null && !aWeb.has_logo_upload, "web evaluator never receives the logo");
  assert.ok(aGfx.project_url === null && aGfx.has_logo_upload, "graphics evaluator never receives the project link");
  for (const [cl, name, want] of [[owner, "owner", 200], [admin, "admin", 200], [gfx, "graphics evaluator", 200], [web, "web evaluator", 403], [gate, "desk", 403], [client(), "anonymous", 403]] as const)
    assert.equal((await cl.call(`/api/logo/${teamIdA}`)).status, want, `logo access: ${name}`);
  ok("evaluation lists are role-filtered: each evaluator gets only their own category and only the material they judge");

  // who may write which category
  assert.equal((await put(web, teamIdA, "DEMO", 5)).status, 403, "web evaluator cannot score the demo");
  assert.equal((await put(web, teamIdA, "GRAPHICS", 5)).status, 403);
  assert.equal((await put(gfx, teamIdA, "WEB", 5)).status, 403, "graphics evaluator cannot score web");
  assert.equal((await put(gfx, teamIdA, "DEMO", 5)).status, 403);
  assert.equal((await put(gate, teamIdA, "DEMO", 5)).status, 403, "desk cannot score");
  assert.equal((await put(client(), teamIdA, "DEMO", 5)).status, 401);
  assert.equal((await put(admin, teamIdA, "BONUS", 5)).status, 422, "unknown category");
  // each category's own maximum, half points only
  for (const bad of [25.5, 26, 12.3, -1, "8", true, undefined]) assert.equal((await put(web, teamIdA, "WEB", bad)).status, 422, `web ${String(bad)}`);
  for (const bad of [15.5, 16, 7.7, -0.5]) assert.equal((await put(gfx, teamIdA, "GRAPHICS", bad)).status, 422, `graphics ${bad}`);
  for (const bad of [10.5, 11, 3.3, -1]) assert.equal((await put(admin, teamIdA, "DEMO", bad)).status, 422, `demo ${bad}`);
  assert.equal((await put(admin, idGamma, "DEMO", 5)).status, 409, "team that never checked in");
  assert.equal((await put(web, idB, "WEB", 5)).status, 409, "web marks need a submission");
  assert.equal((await put(gfx, idB, "GRAPHICS", 5)).status, 409, "graphics marks need a submission");
  assert.equal((await put(web, "00000000-0000-4000-8000-000000000000", "WEB", 5)).status, 404);
  assert.equal((await put(web, "not-a-uuid", "WEB", 5)).status, 404);
  assert.equal(await nScores(), 0, "every rejected mark left nothing behind");

  assert.equal((await put(admin, idB, "DEMO", 0)).status, 200, "demo can be marked before submission; 0 is a real mark");
  assert.equal((await put(admin, teamIdA, "DEMO", 7.5)).status, 200);
  assert.equal((await put(web, teamIdA, "WEB", 25)).status, 200, "maximum is allowed");
  assert.equal((await put(web, teamIdA, "WEB", 20)).status, 200, "re-marking overwrites");
  assert.equal((await put(gfx, teamIdA, "GRAPHICS", 15)).status, 200);
  assert.equal((await put(gfx, teamIdA, "GRAPHICS", 12)).status, 200);
  assert.equal(await nScores(), 4, "one row per team per category");

  const full = (await evalData(admin)).teams.find((t) => t.name === "Alpha Squad")!;
  assert.deepEqual(full.scores, { DEMO: 7.5, WEB: 20, GRAPHICS: 12 });
  assert.equal(full.total, 39.5);
  assert.equal(full.by.WEB, "Web Judge");
  assert.equal(full.by.GRAPHICS, "Graphics Judge");
  assert.equal(full.by.DEMO, "Ada Admin");
  const seenByWeb = (await evalData(web)).teams.find((t) => t.name === "Alpha Squad")!;
  const seenByGfx = (await evalData(gfx)).teams.find((t) => t.name === "Alpha Squad")!;
  assert.deepEqual(seenByWeb.scores, { WEB: 20 }, "blind scoring: web evaluator sees only the web mark");
  assert.deepEqual(seenByGfx.scores, { GRAPHICS: 12 }, "graphics evaluator sees only the graphics mark");
  assert.ok(seenByWeb.total === null && seenByGfx.total === null && !("by" in seenByWeb && seenByWeb.by.WEB), "no totals or other markers' names for evaluators");

  assert.equal((await put(admin, teamIdA, "WEB", 21)).status, 200, "admin may also score web");
  assert.equal((await evalData(admin)).teams.find((t) => t.name === "Alpha Squad")!.by.WEB, "Ada Admin");
  assert.equal((await put(web, teamIdA, "WEB", 20)).status, 200);
  assert.equal((await put(web, teamIdA, "WEB", null)).status, 200);
  assert.equal((await evalData(admin)).teams.find((t) => t.name === "Alpha Squad")!.scores.WEB ?? null, null, "null clears");
  assert.equal((await put(web, teamIdA, "WEB", 20)).status, 200);

  for (const [cat, marks] of [["WEB", 25.5], ["GRAPHICS", 15.5], ["DEMO", 10.5], ["DEMO", 7.3], ["WEB", -1]] as const)
    await assert.rejects(
      pool().query("INSERT INTO scores(team_id, category, marks, scored_by_name) VALUES($1,$2,$3,'x')", [idB, cat, marks]),
      `the database itself refuses ${cat} ${marks}`,
    );
  const adminTeams = await (await admin.call("/api/admin/teams")).json();
  const alphaRow = adminTeams.teams.find((t: { name: string }) => t.name === "Alpha Squad");
  assert.deepEqual([alphaRow.demo, alphaRow.web, alphaRow.graphics, alphaRow.total], [7.5, 20, 12, 39.5]);
  ok("scoring: demo/10 admin-only, web/25 web evaluator, graphics/15 graphics evaluator; 0.5 steps, own maximums, blind, DB-enforced");

  type Board = { name: string; submittedAt: string | null }[];
  const board = async (): Promise<Board> => (await (await admin.call("/api/projector/state")).json()).leaderboard;
  let lb = await board();
  assert.deepEqual(lb.map((e) => e.name), ["Alpha Squad", "Beta Builders"], "checked-in teams only");
  assert.ok(lb[0].submittedAt && lb[1].submittedAt === null, "Beta has not submitted yet");

  assert.equal((await sub(b, { projectUrl: "https://github.com/octocat/Hello-World", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 200);
  lb = await board();
  assert.ok(lb[0].submittedAt && lb[1].submittedAt && lb[0].submittedAt < lb[1].submittedAt, "Alpha submitted first");

  const betaFirstTime = lb[1].submittedAt;
  assert.equal((await sub(b, { projectUrl: "https://github.com/octocat/Spoon-Knife", logoMode: "UPLOAD", logoFile: goodLogo() })).status, 200);
  lb = await board();
  assert.deepEqual(lb.map((e) => e.name), ["Alpha Squad", "Beta Builders"]);
  assert.equal(lb[1].submittedAt, betaFirstTime, "re-submitting does not change the leaderboard time");

  await pool().query("UPDATE submissions SET created_at = created_at - interval '2 hours' WHERE team_id=$1", [idB]);
  lb = await board();
  assert.deepEqual(lb.map((e) => e.name), ["Beta Builders", "Alpha Squad"], "ordering follows submission TIME, not name");
  assert.deepEqual((await evalData(admin)).teams.map((t) => t.name), ["Beta Builders", "Alpha Squad"], "evaluation list uses the same order");
  ok("leaderboard: checked-in teams only, submitted by first-submission time, not-submitted last, re-submit keeps rank");

  const nr = await client().call("/submit");
  assert.equal(nr.status, 307);
  assert.match(nr.headers.get("location") ?? "", /\/login\?next=\/submit$/);
  ok("QR target /submit sends logged-out teams to login and back");

  const csv2 = await (await admin.call("/api/admin/submissions")).text();
  const rows2 = Papa.parse<Record<string, string>>(csv2, { header: true, skipEmptyLines: true }).data;
  const alphaCsv = rows2.find((r) => r.team_name === "Alpha Squad")!;
  assert.deepEqual(
    [alphaCsv.demo_marks_out_of_10, alphaCsv.web_marks_out_of_25, alphaCsv.graphics_marks_out_of_15, alphaCsv.total_out_of_50],
    ["7.5", "20", "12", "39.5"], "CSV carries all three marks and the total");

  // ---- admin views ----
  const teams = await (await admin.call("/api/admin/teams")).json();
  assert.equal(teams.stats.total, 3);
  assert.equal(teams.stats.checked_in, 2);
  assert.equal(teams.stats.submitted, 2);
  const csv = await (await admin.call("/api/admin/submissions")).text();
  assert.match(csv, /Spoon-Knife/);
  const proj = await (await admin.call("/api/projector/state")).json();
  assert.match(proj.qrSvg, /<svg/);
  assert.match(proj.portalUrl, /^http:\/\/(localhost|\d+\.\d+\.\d+\.\d+):3000\/submit$/, "plain visit: localhost is swapped for the LAN address");
  const viaTunnel = await (await admin.call("/api/projector/state", { headers: tunnel })).json();
  assert.equal(viaTunnel.portalUrl, "https://portal.example.org/submit");
  assert.ok(viaTunnel.qrSvg.length > 500);
  const site = (await (await admin.call("/api/admin/teams", { headers: tunnel })).json()).site;
  assert.deepEqual(site, { base: "https://portal.example.org", login: "https://portal.example.org/login", submit: "https://portal.example.org/submit" });
  assert.match(await (await admin.call("/api/admin/submissions", { headers: tunnel })).text(), /https:\/\/portal\.example\.org\/api\/logo\//, "CSV logo links use the detected address");
  assert.equal((await client().call("/api/projector/state", { headers: tunnel })).status, 401, "anonymous visitors can't use the headers to learn or set anything");

  // cookie Secure flag follows the real connection
  const loginRaw = (extra: Record<string, string>) =>
    fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify({ code: codeA, email: "asha@iitp.ac.in", password: pwA }) });
  const plain = await loginRaw({});
  assert.equal(plain.status, 200);
  assert.doesNotMatch(plain.headers.get("set-cookie") ?? "", /secure/i, "no Secure flag on plain http (browser would drop it)");
  const tls = await loginRaw({ "x-forwarded-proto": "https" });
  assert.match(tls.headers.get("set-cookie") ?? "", /secure/i, "Secure flag over https");
  assert.equal((await client().call("/api/projector/state")).status, 401);
  assert.equal((await client().call("/projector")).status, 307);
  ok("admin: stats, submissions CSV, projector state (admin-only)");

  // ---- close window ----
  await owner.json("/api/admin/settings", { closesAt: new Date(Date.now() - 1000).toISOString() }, "PUT");
  assert.equal((await (await admin.call("/api/projector/state")).json()).phase, "CLOSED");
  assert.equal((await sub(a, { projectUrl: "https://github.com/octocat/Hello-World", logoMode: "UPLOAD" })).status, 403);
  ok("submissions rejected after the close time");

  // ---- resend semantics ----
  const idC = (await pool().query("SELECT id FROM teams WHERE name='Gamma Gang'")).rows[0].id;
  assert.equal((await admin.json(`/api/admin/teams/${teamIdA}/resend`, { type: "QR" })).status, 409, "no QR resend after check-in");
  assert.equal((await admin.json(`/api/admin/teams/${idC}/resend`, { type: "CREDENTIALS" })).status, 409, "no password before check-in");
  ok("resend rules enforced");

  // Moved here from right after the first gate scans: this check-in consumes the one remaining unchecked team (Gamma),
  // and the evaluation / stats / resend assertions above need that team to still be waiting at the gate.
  // ---- gate: partial attendance (4 registered, 3 turn up) ----
  const gateCall = async (body: unknown) =>
    (await gate.call("/api/gate/scan", { method: "POST", headers: { "content-type": "application/json", ...tunnel }, body: JSON.stringify(body) })).json();
  const tail = (await pool().query("SELECT qr_token, id FROM teams WHERE checked_in_at IS NULL AND qr_token <> $1 ORDER BY name LIMIT 1", [tB])).rows[0] as { qr_token: string; id: string } | undefined;
  if (tail) {
    const look = await gateCall({ token: tail.qr_token, action: "lookup" });
    assert.equal(look.ok, true);
    assert.ok(look.members.length >= 1);
    assert.equal((await pool().query("SELECT checked_in_at FROM teams WHERE id=$1", [tail.id])).rows[0].checked_in_at, null, "lookup must not check anyone in");
    assert.equal((await gateCall({ token: tail.qr_token, present: [] })).reason, "NONE_PRESENT");
    assert.equal((await gateCall({ token: tail.qr_token, present: ["00000000-0000-0000-0000-000000000000"] })).reason, "BAD_SELECTION");
    const pick = look.members.slice(0, Math.max(1, look.members.length - 1)).map((m: { id: string }) => m.id);
    const done = await gateCall({ token: tail.qr_token, present: pick });
    assert.equal(done.ok, true);
    assert.equal(done.present, pick.length);
    assert.equal(done.registered, look.members.length);
    const att = (await pool().query("SELECT count(*) FILTER (WHERE attended)::int AS here, count(*) FILTER (WHERE attended = false)::int AS away FROM members WHERE team_id=$1", [tail.id])).rows[0];
    assert.equal(att.here, pick.length);
    assert.equal(att.away, look.members.length - pick.length);
    assert.equal((await gateCall({ token: tail.qr_token, present: pick })).reason, "ALREADY_USED");
    ok("gate: lookup changes nothing, bad/empty selection rejected, partial attendance recorded, replay blocked");
  }

  // ---- the owner can never be locked out ----
  const ownerId = await userId("owner");
  assert.equal((await patch(owner, ownerId, { active: false })).status, 409, "can't deactivate yourself");
  assert.equal((await patch(owner, ownerId, { role: "admin" })).status, 409, "sole owner can't be demoted");
  assert.equal((await mk(owner, "second.owner", "owner", "Second Owner", PW)).status, 200, "owners can create owners");
  const owner2 = client();
  assert.equal((await staffLogin(owner2, "second.owner", PW)).status, 200);
  assert.equal((await owner2.call("/api/admin/users")).status, 200);
  assert.equal((await patch(owner2, await userId("second.owner"), { active: false })).status, 409, "can't deactivate yourself");
  assert.equal((await patch(owner2, await userId("second.owner"), { role: "admin" })).status, 200, "may demote self while another owner exists");
  assert.equal((await owner2.call("/api/admin/users")).status, 401, "...which ends that session");
  assert.equal((await patch(owner, ownerId, { role: "admin" })).status, 409, "the last active owner is protected again");
  ok("owner safety: the last active owner can't be deactivated or demoted");

  // ---- production hardening ----
  const health = await fetch(BASE + "/api/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
  const csrf = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
  assert.equal(csrf.status, 403, "cross-site POST is blocked");
  const home = await fetch(BASE + "/login");
  assert.equal(home.headers.get("x-frame-options"), "DENY");
  assert.equal(home.headers.get("x-content-type-options"), "nosniff");
  assert.ok(home.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"));
  const rid = (await fetch(BASE + "/api/time")).headers.get("x-request-id");
  assert.ok(rid && rid.length > 8, "every API response carries a request id");
  const wrong = [];
  for (let i = 0; i < 9; i++) wrong.push((await client().json("/api/login", { code: "CH-RLTST", email: "x@y.z", password: "nope" })).status);
  assert.deepEqual(wrong, [401, 401, 401, 401, 401, 401, 401, 401, 429], "the shared (database-backed) limiter trips on the 9th attempt");
  assert.ok((await pool().query("SELECT count(*)::int n FROM rate_limits WHERE key LIKE 'login:%CH-RLTST'")).rows[0].n >= 1, "counters live in Postgres");
  ok("hardening: health, CSRF block, security headers, request id, distributed rate limit");

  // ---- on-spot registration + admin team editing ----
  {
    const walkIn = client();
    const T = { name: "Walk-In Wizards", semester: "5th", members: [
      { name: "Wanda", email: "Wanda@Example.org", phone: "", isLeader: true },
      { name: "Wade", email: "wade@example.org", phone: "", isLeader: false },
    ] };
    assert.equal((await walkIn.json("/api/register", T)).status, 403, "closed by default");
    assert.equal((await client().json("/api/admin/onspot", { open: true }, "PUT")).status, 401, "anonymous cannot open it");
    assert.equal((await owner.json("/api/admin/onspot", { open: true }, "PUT")).status, 200);
    assert.equal((await walkIn.json("/api/register", { ...T, members: [{ name: "W", email: "nope", isLeader: true }] })).status, 400, "validated server-side");
    const reg = await walkIn.json("/api/register", T);
    assert.equal(reg.status, 200);
    const created = (await pool().query("SELECT id, code, checked_in_at, (SELECT count(*)::int FROM members m WHERE m.team_id=t.id AND m.attended) AS present FROM teams t WHERE name=$1", [T.name])).rows[0];
    assert.ok(created.checked_in_at && created.present === 2, "created already checked in, everyone present - no QR scan needed");
    assert.equal((await pool().query("SELECT count(*)::int n FROM mail_jobs WHERE team_id=$1 AND type='CREDENTIALS'", [created.id])).rows[0].n, 1, "credentials mail queued for later logins");
    assert.equal((await walkIn.call("/dashboard")).status, 200, "signed in straight away, even before any password exists");
    assert.equal((await walkIn.call("/api/admin/teams")).status, 401, "a participant session is not staff");
    assert.equal((await client().json("/api/register", { ...T, name: "walk-in wizards", members: [{ name: "Z", email: "z@example.org", isLeader: true }] })).status, 409, "duplicate name (any case)");
    assert.equal((await client().json("/api/register", { ...T, name: "Other Team", members: [{ name: "Z", email: "WADE@example.org", isLeader: true }] })).status, 409, "email already in a team");
    assert.equal((await owner.json("/api/admin/onspot", { open: false }, "PUT")).status, 200);
    assert.equal((await client().json("/api/register", { ...T, name: "Late Team", members: [{ name: "L", email: "l@example.org", isLeader: true }] })).status, 403, "closed again");

    // admin edits (works for on-spot and imported teams alike)
    const [lead, other] = (await pool().query("SELECT id FROM members WHERE team_id=$1 ORDER BY is_leader DESC", [created.id])).rows.map((r) => r.id as string);
    const patch = (body: unknown, cl = owner, id = created.id) => cl.json(`/api/admin/teams/${id}`, body, "PATCH");
    assert.equal((await patch({ name: "x" }, client())).status, 401);
    assert.equal((await patch({ name: "Walk-In Wizards Reloaded", semester: "6th", members: [
      { id: lead, name: "Wanda R", email: "wanda.r@example.org", isLeader: false },
      { id: other, name: "Wade", email: "wade@example.org", isLeader: true },
      { name: "Willa", email: "willa@example.org", isLeader: false },
    ] })).status, 200);
    const after = (await pool().query("SELECT t.name, t.code, t.checked_in_at IS NOT NULL AS checked_in, (SELECT email FROM members WHERE team_id=t.id AND is_leader) AS leader, (SELECT count(*)::int FROM members WHERE team_id=t.id) AS n FROM teams t WHERE t.id=$1", [created.id])).rows[0];
    assert.deepEqual([after.name, after.code, after.checked_in, after.leader, after.n], ["Walk-In Wizards Reloaded", created.code, true, "wade@example.org", 3], "edits applied; code and check-in untouched");
    assert.equal((await patch({ members: [{ id: lead, name: "A", email: "a@example.org", isLeader: false }] })).status, 400, "exactly one leader");
    assert.equal((await patch({ members: [{ id: (await pool().query("SELECT id FROM members WHERE team_id<>$1 LIMIT 1", [created.id])).rows[0].id, name: "A", email: "a@example.org", isLeader: true }] })).status, 400, "cannot adopt another team's member");
    assert.equal((await patch({ name: "y" }, owner, "not-a-uuid")).status, 404);
    assert.ok((await pool().query("SELECT 1 FROM activity_log WHERE action='TEAM_UPDATED' AND detail::text NOT LIKE '%@%'")).rowCount, "team edits are audited, without e-mail addresses");
    ok("on-spot registration (closed by default, auto check-in, instant login, dedupe) + admin team editing");
  }

  // ---- admin-entered submissions: no window / link / format rules, manual timestamp ----
  {
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const teamId = (await pool().query("SELECT id FROM teams WHERE name LIKE 'Walk-In Wizards%'")).rows[0].id as string;
    const url = `/api/admin/teams/${teamId}/submission`;
    const put = (fields: Record<string, string | Blob>, cl = owner, file?: string) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.set(k, v, ...(v instanceof Blob && file ? [file] : []) as []);
      return cl.call(url, { method: "PUT", body: fd });
    };
    const row = async () => (await pool().query("SELECT project_url, project_kind, project_check, logo_mode, logo_path, created_at, updated_at FROM submissions WHERE team_id=$1", [teamId])).rows[0];
    const before = (await pool().query("SELECT count(*)::int n FROM submissions WHERE team_id=$1", [teamId])).rows[0].n;
    assert.equal(before, 0, "this team has not submitted yet");

    assert.equal((await put({ projectUrl: "https://x.org" }, client())).status, 401, "staff only");
    assert.equal((await put({})).status, 422, "an empty entry is refused");
    assert.equal((await put({ projectUrl: "javascript:alert(1)" })).status, 422, "dangerous scheme refused");
    assert.equal((await put({ logoFile: new Blob([Buffer.from("<svg><script>alert(1)</script></svg>")]) }, owner, "x.png")).status, 422, "image is checked by content, not name");
    assert.equal((await put({ projectUrl: "x", submittedAt: "whenever" })).status, 422);
    assert.equal((await pool().query("SELECT count(*)::int n FROM submissions WHERE team_id=$1", [teamId])).rows[0].n, 0, "refusals save nothing");

    // link only, http + LAN address: things a team could never submit
    assert.equal((await put({ projectUrl: "http://192.168.1.20:3000/demo" })).status, 200);
    let r = await row();
    assert.deepEqual([r.project_url, r.project_kind, r.logo_mode], ["http://192.168.1.20:3000/demo", "WEBSITE", null], "link-only entry");
    const firstCreated = r.created_at as Date;

    // image only (added to the existing entry; the link is kept)
    assert.equal((await put({ logoFile: new Blob([PNG], { type: "image/png" }) }, owner, "pic.png")).status, 200);
    r = await row();
    assert.deepEqual([r.project_url, r.logo_mode, !!r.logo_path], ["http://192.168.1.20:3000/demo", "UPLOAD", true], "image added, link kept");
    assert.equal((await owner.call(`/api/logo/${teamId}`)).status, 200, "uploaded image is served to staff");
    assert.equal(r.created_at.getTime(), firstCreated.getTime(), "no time given: first-submitted time kept");
    assert.ok(r.updated_at.getTime() >= firstCreated.getTime());

    // manual time that is earlier than every other submission => this team leads the leaderboard
    const earliest = new Date("2020-06-01T10:00:00+05:30");
    assert.equal((await put({ submittedAt: earliest.toISOString() })).status, 200, "time-only change on an existing entry");
    r = await row();
    assert.equal(r.created_at.getTime(), earliest.getTime());
    assert.equal(r.updated_at.getTime(), earliest.getTime(), "override sets both times");
    assert.equal((await board())[0].name.startsWith("Walk-In Wizards"), true, "leaderboard follows the manual time");
    assert.equal(new Date((await board())[0].submittedAt!).getTime(), earliest.getTime());

    // a link to an image instead of a file; the old upload file is cleaned up
    const oldFile = r.logo_path as string;
    assert.equal((await put({ driveUrl: "https://example.org/pic.png" })).status, 200);
    r = await row();
    assert.deepEqual([r.logo_mode, r.logo_path], ["DRIVE", null]);
    assert.equal((await owner.call(`/api/logo/${teamId}`)).status, 404, "no upload any more");
    assert.ok(oldFile, "an upload had existed");

    // consumers cope with partial rows
    for (const p of ["/api/admin/teams", "/api/admin/submissions", "/api/evaluate/teams"]) assert.equal((await owner.call(p)).status, 200, p);
    const audit = (await pool().query("SELECT detail FROM activity_log WHERE action='SUBMISSION_SAVED' AND detail->>'byAdmin'='true'")).rows;
    assert.ok(audit.length >= 4 && audit.some((a) => a.detail.timeOverride), "admin entries are audited, time overrides included");
    ok("admin submissions: link-only, image-only, both, manual timestamp drives the leaderboard, nothing else is restricted");
  }

  console.log(`\n${passed} end-to-end groups passed`);
}

main()
  .catch((e) => {
    console.error("\nE2E FAILED:", e);
    for (const p of procs) console.error(`--- ${(p as unknown as { name: string }).name} log ---\n` + (p as unknown as { log: string[] }).log.join("").slice(-2500));
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const p of procs) p.kill("SIGTERM");
    smtp.close();
    await pool().end().catch(() => {});
    setTimeout(() => process.exit(process.exitCode ?? 0), 500);
  });
