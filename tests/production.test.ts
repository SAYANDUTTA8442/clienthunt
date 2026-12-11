import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { buildPoolConfig, isConnectError, pickDatabaseUrl, poolerKind } from "../src/lib/dbconfig";
import { ipFromHeaders } from "../src/lib/ratelimit-ip";
import { originAllowed } from "../src/lib/security";
import { derivePassword } from "../src/lib/codes";
import { backoffSeconds, isPermanentMailError, messageIdFor, PermanentJobError } from "../src/lib/jobrules";
import { checkEnv } from "../src/lib/env";
import { redact } from "../src/lib/log";
import { LocalLogoStore, SupabaseLogoStore, safeLogoName, storageDriver } from "../src/lib/storage";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TXN = "postgresql://postgres.abcd:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";
const SESSION = "postgresql://postgres.abcd:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres";

test("database url: pooler kind, ssl and sizing", () => {
  assert.equal(poolerKind(new URL(TXN)), "transaction");
  assert.equal(poolerKind(new URL(SESSION)), "session");
  assert.equal(poolerKind(new URL("postgresql://xenith:xenith@localhost:5433/clienthunt")), "local");
  const web = buildPoolConfig(TXN + "?sslmode=require&pgbouncer=true", "web", {});
  assert.equal(web.max, 3);
  assert.deepEqual(web.ssl, { rejectUnauthorized: false });
  assert.doesNotMatch(web.connectionString, /sslmode|pgbouncer/, "pg must not re-interpret sslmode");
  assert.equal(buildPoolConfig(SESSION, "script", {}).max, 2);
  assert.equal(buildPoolConfig(TXN, "web", { DB_POOL_MAX: "5" }).max, 5);
  assert.equal(buildPoolConfig(TXN, "web", { DB_POOL_MAX: "9999" }).max, 3, "absurd value falls back");
  assert.equal(buildPoolConfig(TXN, "web", { DATABASE_SSL_CA: "PEM" }).ssl?.rejectUnauthorized, true);
  assert.equal(buildPoolConfig("postgresql://xenith:xenith@localhost:5433/clienthunt", "web", {}).ssl, undefined, "no TLS to the local docker db");
  assert.throws(() => buildPoolConfig("not a url", "web", {}), /DATABASE_URL/);
});

test("scripts prefer the session pooler url, the web app never does", () => {
  const env = { DATABASE_URL: TXN, DATABASE_URL_SESSION: SESSION };
  assert.equal(pickDatabaseUrl("script", env), SESSION);
  assert.equal(pickDatabaseUrl("web", env), TXN);
  assert.equal(pickDatabaseUrl("script", { DATABASE_URL: TXN }), TXN);
});

test("only pre-query connection errors are retried", () => {
  assert.equal(isConnectError(new Error("timeout exceeded when trying to connect")), true);
  assert.equal(isConnectError({ code: "53300" }), true);
  assert.equal(isConnectError(new Error("Max client connections reached")), true);
  assert.equal(isConnectError({ code: "23505" }), false);
  assert.equal(isConnectError(new Error("Connection terminated unexpectedly")), false, "ambiguous: the query may have run");
});

test("client ip: Vercel header by default, Cloudflare header only when trusted", () => {
  const h = (o: Record<string, string>) => (n: string) => o[n] ?? null;
  assert.equal(ipFromHeaders(h({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }), {}), "1.2.3.4");
  assert.equal(ipFromHeaders(h({ "x-vercel-forwarded-for": "5.6.7.8", "x-forwarded-for": "1.2.3.4" }), {}), "5.6.7.8");
  assert.equal(ipFromHeaders(h({ "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "172.64.0.1" }), {}), "172.64.0.1", "spoofable header ignored unless trusted");
  assert.equal(ipFromHeaders(h({ "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "172.64.0.1" }), { TRUST_CF_CONNECTING_IP: "true" }), "9.9.9.9");
  assert.equal(ipFromHeaders(h({}), {}), "local");
});

test("csrf: cross-site posts are refused, same-site and non-browser pass", () => {
  assert.equal(originAllowed(null, "portal.example.org", undefined), true);
  assert.equal(originAllowed("https://portal.example.org", "portal.example.org", undefined), true);
  assert.equal(originAllowed("https://evil.example", "portal.example.org", undefined), false);
  assert.equal(originAllowed("null", "portal.example.org", undefined), false);
  assert.equal(originAllowed("https://www.example.org", "portal.example.org", "www.example.org"), true);
  assert.equal(originAllowed("http://192.168.1.10:3000", "192.168.1.10:3000", undefined), true);
});

test("mail: derived passwords are stable per job, different across jobs, unbiased alphabet", () => {
  const key = "k".repeat(32);
  const a = derivePassword(key, "job-1");
  assert.equal(a, derivePassword(key, "job-1"), "a retry of the same job gets the same password");
  assert.notEqual(a, derivePassword(key, "job-2"));
  assert.notEqual(a, derivePassword("z".repeat(32), "job-1"));
  assert.match(a, /^[ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{10}$/);
  assert.throws(() => derivePassword("short", "x"));
});

test("mail: backoff, permanent errors, stable message id", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(backoffSeconds), [30, 60, 120, 240, 480, 900]);
  assert.equal(isPermanentMailError({ responseCode: 550 }), true);
  assert.equal(isPermanentMailError({ code: "EENVELOPE" }), true);
  assert.equal(isPermanentMailError(new PermanentJobError("x")), true);
  assert.equal(isPermanentMailError({ responseCode: 421 }), false);
  assert.equal(isPermanentMailError(new Error("ETIMEDOUT")), false);
  const id = messageIdFor({ id: "abc", type: "QR" }, "Xenith <admin@stciitphybrid.in>");
  assert.equal(id, "<qr-abc@stciitphybrid.in>");
  assert.equal(id, messageIdFor({ id: "abc", type: "QR" }, "Xenith <admin@stciitphybrid.in>"));
});

test("env check: production mistakes are caught", () => {
  const good = { NODE_ENV: "production", DATABASE_URL: TXN, SESSION_SECRET: "a".repeat(40), VERCEL: "1", SUPABASE_URL: "https://abcd.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k", PUBLIC_URL: "https://x.org" };
  assert.deepEqual(checkEnv(good, "web").errors, []);
  assert.match(checkEnv({ ...good, SESSION_SECRET: "replace-with-64-random-hex-chars-aaaaaaaaaaaaaaaaaaaa" }, "web").errors.join(), /SESSION_SECRET/);
  assert.match(checkEnv({ ...good, SESSION_SECRET: "short" }, "web").errors.join(), /32 characters/);
  assert.match(checkEnv({ ...good, SUPABASE_SERVICE_ROLE_KEY: undefined }, "web").errors.join(), /Supabase Storage/);
  assert.match(checkEnv({ ...good, DATABASE_URL: SESSION }, "web").warnings.join(), /TRANSACTION pooler/);
  assert.match(checkEnv({ ...good, DATABASE_URL: undefined }, "web").errors.join(), /DATABASE_URL/);
  const w = { NODE_ENV: "production", DATABASE_URL_SESSION: SESSION, SESSION_SECRET: "a".repeat(40), SMTP_HOST: "h", MAIL_FROM: "a@b.c", SMTP_PASS: "p", PUBLIC_URL: "https://x.org" };
  assert.deepEqual(checkEnv(w, "worker"), { errors: [], warnings: [] });
  assert.match(checkEnv({ ...w, DATABASE_URL_SESSION: undefined, DATABASE_URL: TXN }, "worker").warnings.join(), /SESSION pooler/);
});

test("logging never leaks secrets", () => {
  const out = redact({ user: "a", password: "p", nested: { SESSION_SECRET: "s", token: "t", ok: 1 }, list: [{ authorization: "Bearer x" }] }) as Record<string, any>;
  assert.equal(out.password, "[redacted]");
  assert.equal(out.nested.SESSION_SECRET, "[redacted]");
  assert.equal(out.nested.token, "[redacted]");
  assert.equal(out.nested.ok, 1);
  assert.equal(out.list[0].authorization, "[redacted]");
  assert.equal(out.user, "a");
});

test("logo names are path-safe", () => {
  assert.equal(safeLogoName("CH-7K2P-1733650000000.png"), "CH-7K2P-1733650000000.png");
  assert.equal(safeLogoName("../../etc/passwd"), "passwd");
  assert.equal(safeLogoName(".hidden"), null);
  assert.equal(safeLogoName("a b.png"), null);
  assert.equal(safeLogoName(""), null);
  assert.equal(storageDriver({}), "local");
  assert.equal(storageDriver({ SUPABASE_URL: "u", SUPABASE_SERVICE_ROLE_KEY: "k" }), "supabase");
  assert.equal(storageDriver({ SUPABASE_URL: "u", SUPABASE_SERVICE_ROLE_KEY: "k", STORAGE_DRIVER: "local" }), "local");
});

test("local logo store round-trips and tolerates missing files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "logos-"));
  try {
    const s = new LocalLogoStore(() => dir);
    await s.put("CH-AAAA-1.png", Buffer.from("x"), "image/png");
    assert.equal((await s.get("CH-AAAA-1.png"))?.toString(), "x");
    assert.equal(await s.get("CH-NOPE-1.png"), null);
    await s.remove("CH-AAAA-1.png");
    await s.remove("CH-AAAA-1.png"); // already gone: fine
    assert.equal(await s.get("CH-AAAA-1.png"), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("supabase logo store speaks the Storage REST API and retries", async () => {
  const objects = new Map<string, Buffer>();
  const seen: { method: string; url: string; auth?: string; upsert?: string; ctype?: string }[] = [];
  let flaky = 1; // the first upload answers 503
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, upsert: req.headers["x-upsert"] as string, ctype: req.headers["content-type"] as string });
      const m = /^\/storage\/v1\/object\/(?:authenticated\/)?logos\/(.+)$/.exec(req.url!);
      if (req.method === "POST" && m) {
        if (flaky-- > 0) { res.statusCode = 503; return res.end("busy"); }
        objects.set(m[1], Buffer.concat(chunks)); res.statusCode = 200; return res.end("{}");
      }
      if (req.method === "GET" && m) {
        const o = objects.get(m[1]);
        if (!o) { res.statusCode = 400; return res.end('{"statusCode":"404","error":"not_found"}'); }
        res.statusCode = 200; return res.end(o);
      }
      if (req.method === "DELETE" && m) { objects.delete(m[1]); res.statusCode = 200; return res.end("{}"); }
      if (req.method === "GET" && req.url === "/storage/v1/bucket/logos") { res.statusCode = 404; return res.end("{}"); }
      if (req.method === "POST" && req.url === "/storage/v1/bucket") { res.statusCode = 200; return res.end("{}"); }
      res.statusCode = 500; res.end("unexpected " + req.method + " " + req.url);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const s = new SupabaseLogoStore(`http://127.0.0.1:${port}/`, "SERVICE-KEY", "logos", fetch, 5000, 5);
    await s.put("CH-AAAA-1.png", Buffer.from([1, 2, 3]), "image/png");
    assert.deepEqual([...(await s.get("CH-AAAA-1.png"))!], [1, 2, 3]);
    assert.equal(await s.get("CH-MISSING-1.png"), null, "a missing object is null, not an error");
    await s.remove("CH-AAAA-1.png");
    await s.remove("CH-AAAA-1.png");
    assert.equal(await s.get("CH-AAAA-1.png"), null);
    assert.equal(await s.ensureBucket(4194304, ["image/png"]), "created");
    const up = seen.filter((x) => x.method === "POST" && x.url!.includes("/object/"));
    assert.equal(up.length, 2, "one 503 then one success");
    assert.equal(up[1].auth, "Bearer SERVICE-KEY");
    assert.equal(up[1].upsert, "true");
    assert.equal(up[1].ctype, "image/png");
    await assert.rejects(() => s.put("evil name.png", Buffer.from("x"), "image/png"), /Invalid logo name/);
  } finally { server.close(); }
});
