import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkEnv } from "../src/lib/env";
import { resolveStorageDriver } from "../src/lib/storagedriver";
import { LocalLogoStore, StorageError, SupabaseLogoStore, safeLogoName, storageDriver } from "../src/lib/storage";
import { isUuid } from "../src/lib/ids";

const TXN = "postgresql://postgres.abcd:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";

// ---------------------------------------------------------------- storage driver resolution
test("resolveStorageDriver: explicit choice wins, otherwise Supabase only when both credentials exist", () => {
  const sb = { SUPABASE_URL: "https://a.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" };
  assert.equal(resolveStorageDriver({}), "local");
  assert.equal(resolveStorageDriver({ SUPABASE_URL: "https://a.supabase.co" }), "local", "URL alone is not enough");
  assert.equal(resolveStorageDriver({ SUPABASE_SERVICE_ROLE_KEY: "k" }), "local", "key alone is not enough");
  assert.equal(resolveStorageDriver(sb), "supabase");
  assert.equal(resolveStorageDriver({ ...sb, STORAGE_DRIVER: "local" }), "local");
  assert.equal(resolveStorageDriver({ STORAGE_DRIVER: "supabase" }), "supabase");
  assert.equal(resolveStorageDriver({ ...sb, STORAGE_DRIVER: "bogus" }), "supabase", "unknown value is ignored");
});

test("storage.ts storageDriver() and env.ts stay in agreement (single source of truth)", () => {
  for (const e of [{}, { STORAGE_DRIVER: "local" }, { STORAGE_DRIVER: "supabase" }, { SUPABASE_URL: "u", SUPABASE_SERVICE_ROLE_KEY: "k" }])
    assert.equal(storageDriver(e), resolveStorageDriver(e));
});

// ---------------------------------------------------------------- environment validation
const good = { NODE_ENV: "production", DATABASE_URL: TXN, SESSION_SECRET: "a".repeat(40), VERCEL: "1", SUPABASE_URL: "https://abcd.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k", PUBLIC_URL: "https://x.org" };

test("env check: Vercel must use Supabase storage, never the read-only disk", () => {
  const r = checkEnv({ ...good, SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined }, "web");
  assert.match(r.errors.join(), /read-only/);
  assert.match(checkEnv({ ...good, STORAGE_DRIVER: "local" }, "web").errors.join(), /read-only/, "explicit local driver on Vercel is also an error");
  assert.match(checkEnv({ ...good, STORAGE_DRIVER: "supabase", SUPABASE_URL: undefined }, "web").errors.join(), /STORAGE_DRIVER=supabase needs/);
});

test("env check: missing mandatory variables give clear messages and never echo secret values", () => {
  const r = checkEnv({ NODE_ENV: "production" }, "web");
  assert.match(r.errors.join("\n"), /DATABASE_URL is not set/);
  assert.match(r.errors.join("\n"), /SESSION_SECRET is not set/);
  const leak = checkEnv({ ...good, SESSION_SECRET: "tooshort-SECRETVALUE", SUPABASE_SERVICE_ROLE_KEY: "SERVICEKEYVALUE", DATABASE_URL: "postgresql://u:PASSWORDVALUE@@@bad" }, "web");
  const text = JSON.stringify(leak);
  for (const s of ["SECRETVALUE", "SERVICEKEYVALUE", "PASSWORDVALUE"]) assert.ok(!text.includes(s), `report leaked ${s}`);
});

test("env check: worker mode needs SMTP_HOST and MAIL_FROM", () => {
  const w = { NODE_ENV: "production", DATABASE_URL_SESSION: TXN.replace(":6543", ":5432"), SESSION_SECRET: "a".repeat(40), PUBLIC_URL: "https://x.org" };
  const errs = checkEnv(w, "worker").errors.join();
  assert.match(errs, /SMTP_HOST/);
  assert.match(errs, /MAIL_FROM/);
});

// ---------------------------------------------------------------- `npm run check:env` script (regression: duplicate NODE_ENV)
function runCheckEnv(env: Record<string, string>, ...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/check-env.ts", ...args], {
    cwd: process.cwd(),
    env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
  });
}

test("check-env script: always evaluates as production, whatever NODE_ENV the shell has", () => {
  const base = { DATABASE_URL: TXN, PUBLIC_URL: "https://x.org", SUPABASE_URL: "https://abcd.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" };
  const weak = runCheckEnv({ ...base, NODE_ENV: "development", SESSION_SECRET: "short" });
  assert.equal(weak.status, 1, weak.stdout + weak.stderr);
  assert.match(weak.stdout, /32 characters/, "production rules apply even though NODE_ENV=development");
  const ok = runCheckEnv({ ...base, NODE_ENV: "development", SESSION_SECRET: "b".repeat(48) });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /web configuration looks good/);
  assert.ok(!ok.stdout.includes("b".repeat(48)), "secret value must not be printed");
});

test("check-env script: --vercel enforces Supabase Storage (no silent fallback to the read-only disk)", () => {
  const base = { DATABASE_URL: TXN, PUBLIC_URL: "https://x.org", SESSION_SECRET: "d".repeat(48) };
  const noStorage = runCheckEnv(base, "--vercel");
  assert.equal(noStorage.status, 1, noStorage.stdout);
  assert.match(noStorage.stdout, /read-only/);
  assert.equal(runCheckEnv(base).status, 0, "without the flag a local-disk setup stays valid (venue laptop)");
  const ok = runCheckEnv({ ...base, SUPABASE_URL: "https://abcd.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" }, "--vercel");
  assert.equal(ok.status, 0, ok.stdout);
});

test("check-env script: --worker mode and failing exit code", () => {
  const w = runCheckEnv({ DATABASE_URL_SESSION: TXN.replace(":6543", ":5432"), SESSION_SECRET: "c".repeat(48), SMTP_HOST: "h", MAIL_FROM: "a@b.c", SMTP_PASS: "p", PUBLIC_URL: "https://x.org" }, "--worker");
  assert.equal(w.status, 0, w.stdout + w.stderr);
  assert.match(w.stdout, /worker configuration looks good/);
  assert.equal(runCheckEnv({}, "--worker").status, 1);
});

// ---------------------------------------------------------------- file-name validation and storage errors
test("logo names: traversal, separators, odd characters and over-long names are neutralised or refused", () => {
  assert.equal(safeLogoName("..\\..\\secret.png") === null || !safeLogoName("..\\..\\secret.png")!.includes(".."), true);
  for (const bad of ["", ".", "..", ".env", "a/b/..", "x y.png", "a\u0000b.png", "é.png", "a".repeat(121), "%2e%2e%2fpasswd"])
    assert.equal(safeLogoName(bad), null, JSON.stringify(bad));
  assert.equal(safeLogoName("a".repeat(120)), "a".repeat(120));
  assert.equal(safeLogoName("sub/dir/CH-AAAA-1.png"), "CH-AAAA-1.png", "only the base name survives");
});

test("local store refuses unsafe names instead of touching the filesystem", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "logos-"));
  try {
    const s = new LocalLogoStore(() => dir);
    for (const op of [() => s.put(".hidden", Buffer.from("x"), "image/png"), () => s.get("a b"), () => s.remove("")])
      await assert.rejects(op, (e: unknown) => e instanceof StorageError && /Invalid logo name/.test(e.message));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("supabase store: 4xx is final (no retry), 5xx is retried 3 times then surfaces a StorageError, errors never include the key", async () => {
  const calls: number[] = [];
  const mk = (status: number) =>
    new SupabaseLogoStore("https://x.supabase.co", "TOPSECRETKEY", "logos", (async () => { calls.push(status); return new Response("nope", { status }); }) as typeof fetch, 1000, 1);
  await assert.rejects(() => mk(403).put("CH-AAAA-1.png", Buffer.from("x"), "image/png"), (e: unknown) => e instanceof StorageError && e.status === 403 && !e.message.includes("TOPSECRETKEY"));
  assert.equal(calls.length, 1, "403 must not be retried");
  calls.length = 0;
  await assert.rejects(() => mk(503).get("CH-AAAA-1.png"), (e: unknown) => e instanceof StorageError && e.status === 503);
  assert.equal(calls.length, 3, "503 is retried up to 3 attempts");
  calls.length = 0;
  const net = new SupabaseLogoStore("https://x.supabase.co", "TOPSECRETKEY", "logos", (async () => { calls.push(0); throw new Error("ECONNRESET"); }) as typeof fetch, 1000, 1);
  await assert.rejects(() => net.remove("CH-AAAA-1.png"), /Storage unreachable/);
  assert.equal(calls.length, 3);
});

test("isUuid accepts UUIDs only", () => {
  assert.ok(isUuid("3f2b8c1e-9a7d-4c55-8e0f-1234567890ab"));
  assert.ok(isUuid("3F2B8C1E-9A7D-4C55-8E0F-1234567890AB"));
  for (const v of ["", "abc", "3f2b8c1e-9a7d-4c55-8e0f-1234567890a", "3f2b8c1e-9a7d-4c55-8e0f-1234567890abc", "'; DROP TABLE teams;--", null, undefined, 5]) assert.equal(isUuid(v), false, String(v));
});

// ---------------------------------------------------------------- SSRF guard
import { isPrivateIp } from "../src/lib/safefetch";
test("SSRF guard: private IPv4 is blocked in every IPv6 spelling; public addresses pass", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "0:0:0:0:0:ffff:7f00:1",
    "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2002:a9fe:a9fe::", "fe80::1", "fd12::1", "fc00::1", "ff02::1", "2001:db8::1", "2001:0:4136:e378::1", "::7f00:1"])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "2a00:1450:4009:81f::200e", "::ffff:808:808", "64:ff9b::808:808", "2002:808:808::"])
    assert.equal(isPrivateIp(ip), false, ip);
  assert.equal(isPrivateIp("garbage"), true);
});

import { teamCodeRequired, teamLoginMode, teamPasswordRequired } from "../src/lib/teamlogin";
test("team login mode: default is password; explicit modes and the legacy flag are honoured; production warns when relaxed", () => {
  assert.equal(teamLoginMode({}), "password");
  for (const v of ["", "false", "1", "TRUE", "yes"]) assert.equal(teamLoginMode({ TEAM_LOGIN_NO_PASSWORD: v }), "password", v);
  assert.equal(teamLoginMode({ TEAM_LOGIN_NO_PASSWORD: "true" }), "code-email");
  assert.equal(teamLoginMode({ TEAM_LOGIN_MODE: "Email-Only" }), "email-only");
  assert.equal(teamLoginMode({ TEAM_LOGIN_MODE: "bogus" }), "password", "unknown value fails closed");
  assert.equal(teamLoginMode({ TEAM_LOGIN_MODE: "password", TEAM_LOGIN_NO_PASSWORD: "true" }), "password", "explicit mode wins");
  assert.deepEqual([teamPasswordRequired({}), teamCodeRequired({})], [true, true]);
  assert.deepEqual([teamPasswordRequired({ TEAM_LOGIN_MODE: "email-only" }), teamCodeRequired({ TEAM_LOGIN_MODE: "email-only" })], [false, false]);
  assert.match(checkEnv({ ...good, TEAM_LOGIN_MODE: "email-only" }, "web").warnings.join(), /ONE member/);
  assert.match(checkEnv({ ...good, TEAM_LOGIN_NO_PASSWORD: "true" }, "web").warnings.join(), /no password/);
  assert.doesNotMatch(checkEnv(good, "web").warnings.join(), /Team login|email-only/);
});

// ---------------------------------------------------------------- team data validation (admin editor + on-spot registration)
import { cleanMembers, cleanSemester, cleanTeamName, MAX_MEMBERS } from "../src/lib/teamdata";
const mem = (o: Record<string, unknown> = {}) => ({ name: "Asha", email: "Asha@Example.org", phone: "", isLeader: true, ...o });

test("team data: names are trimmed, collapsed and length-limited", () => {
  assert.deepEqual(cleanTeamName("  Alpha \n\t Squad  "), { ok: true, value: "Alpha Squad" });
  assert.equal(cleanTeamName("A").ok, false);
  assert.equal(cleanTeamName("x".repeat(81)).ok, false);
  assert.deepEqual(cleanSemester("   "), { ok: true, value: null });
  assert.equal(cleanSemester("y".repeat(41)).ok, false);
});

test("team data: members need one leader, valid distinct emails, sane phone, at most MAX_MEMBERS", () => {
  const ok = cleanMembers([mem(), mem({ name: "Bhim", email: "bhim@example.org", isLeader: false, phone: "+91 98765-43210" })]);
  assert.ok(ok.ok);
  if (ok.ok) assert.equal(ok.value[0].email, "asha@example.org", "emails are lower-cased");
  const bad = (v: unknown) => assert.equal(cleanMembers(v).ok, false, JSON.stringify(v).slice(0, 80));
  bad([]); bad("x"); bad(null);
  bad([mem({ isLeader: false })]);                                              // no leader
  bad([mem(), mem({ email: "other@example.org" })]);                            // two leaders
  bad([mem(), mem({ isLeader: false })]);                                       // duplicate email
  bad([mem({ email: "not-an-email" })]);
  bad([mem({ name: "" })]);
  bad([mem({ phone: "call me maybe" })]);
  bad(Array.from({ length: MAX_MEMBERS + 1 }, (_, i) => mem({ email: `m${i}@example.org`, isLeader: i === 0 })));
  const evil = cleanMembers([mem({ name: "Ev\u0000il\r\nName" })]);
  assert.ok(evil.ok && evil.value[0].name === "Ev il Name", "control characters are stripped");
  const withId = cleanMembers([mem({ id: "3f2b8c1e-9a7d-4c55-8e0f-1234567890ab" }), mem({ id: "not-a-uuid", email: "b@example.org", isLeader: false })]);
  assert.ok(withId.ok && withId.value[0].id && withId.value[1].id === undefined, "only real UUIDs survive as member ids");
});

// ---------------------------------------------------------------- admin submission rules
import { parseAdminLink, parseAdminTime } from "../src/lib/adminsubmission";
test("admin submission: any http(s) link is accepted (GitHub repos are labelled), dangerous schemes are not", () => {
  const ok = (s: string) => { const r = parseAdminLink(s); assert.ok(r.ok, s); return r.ok ? r.value : null; };
  assert.deepEqual(ok("https://github.com/team/project"), { url: "https://github.com/team/project", kind: "GITHUB" });
  assert.equal(ok("https://github.com/team/project/tree/main/src")?.kind, "GITHUB");
  assert.equal(ok("https://github.com/team")?.kind, "WEBSITE", "an org page is not a repo, but is still allowed here");
  assert.equal(ok("http://192.168.1.20:3000/demo")?.kind, "WEBSITE", "LAN demos, http and IPs are fine for admins");
  assert.equal(ok("  https://example.org/a b  ")?.url, "https://example.org/a%20b");
  for (const bad of ["", "   ", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://x.org/a", "not a url", "https://" + "a".repeat(2100)])
    assert.equal(parseAdminLink(bad).ok, false, bad.slice(0, 40));
});

test("admin submission: time override is optional and sane", () => {
  for (const empty of [undefined, null, "", "   "]) assert.deepEqual(parseAdminTime(empty), { ok: true, value: null });
  const t = parseAdminTime("2026-12-12T10:30:00+05:30");
  assert.ok(t.ok && t.value?.toISOString() === "2026-12-12T05:00:00.000Z");
  for (const bad of ["yesterday", "1999-12-31T00:00:00Z", "2100-01-01T00:00:00Z", "2026-13-45"]) assert.equal(parseAdminTime(bad).ok, false, bad);
});
