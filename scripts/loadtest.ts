// npm run loadtest
// Simulates the event: N teams log in (ramped), keep refreshing their dashboard, and submit a project + logo.
// Optional: a few projector screens polling as an admin. Run it against a STAGING / preview deployment that points at a
// STAGING Supabase project, after `npm run loadtest:seed -- --yes`. Environment:
//   LOAD_URL=https://your-preview.vercel.app   (required)     LOAD_TEAMS=200      LOAD_RAMP_S=30     LOAD_DURATION_S=120
//   LOAD_PASSWORD=...   (same as the seed)                    LOAD_SUBMIT=1       LOAD_LOGO_KB=300   LOAD_PROJECT_URL=https://example.com/
//   LOAD_ADMIN_USER / LOAD_ADMIN_PASS   (optional: adds 3 projector pollers)      LOAD_P95_MS=1500   (pass/fail threshold)
// The submission window must be open on the target (owner: set "opens" in the past), otherwise submits are 403 (reported separately).
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const env = process.env;
const BASE = (env.LOAD_URL ?? "").replace(/\/+$/, "");
if (!BASE) { console.error("Set LOAD_URL to the deployment under test."); process.exit(2); }
const TEAMS = Number(env.LOAD_TEAMS ?? 200), RAMP = Number(env.LOAD_RAMP_S ?? 30), DURATION = Number(env.LOAD_DURATION_S ?? 120);
const PASSWORD = env.LOAD_PASSWORD || "LoadTest-Pass-2026";
const DO_SUBMIT = env.LOAD_SUBMIT !== "0", LOGO_KB = Number(env.LOAD_LOGO_KB ?? 300);
const PROJECT_URL = env.LOAD_PROJECT_URL || "https://example.com/";
const P95_LIMIT = Number(env.LOAD_P95_MS ?? 1500);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (base: number, pct = 0.3) => base * (1 + (Math.random() * 2 - 1) * pct);
const t0 = Date.now(), endAt = t0 + (RAMP + DURATION) * 1000;

type Stat = { ms: number[]; status: Record<string, number> };
const stats = new Map<string, Stat>();
function record(name: string, ms: number, status: number | "neterr") {
  const s = stats.get(name) ?? { ms: [], status: {} };
  s.ms.push(ms); s.status[String(status)] = (s.status[String(status)] ?? 0) + 1; stats.set(name, s);
}
async function timed(name: string, url: string, init: RequestInit = {}): Promise<Response | null> {
  const t = performance.now();
  try {
    const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(30_000) });
    await res.arrayBuffer(); // include the body download in the timing
    record(name, performance.now() - t, res.status);
    return res;
  } catch { record(name, performance.now() - t, "neterr"); return null; }
}
const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

function fakePng(kb: number): Uint8Array {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); // the server checks the file's first bytes
  return new Uint8Array([...sig, ...randomBytes(Math.max(1, kb) * 1024)]);
}

async function team(i: number) {
  await sleep((RAMP * 1000 * i) / TEAMS);
  const code = `ZL-${String(i).padStart(4, "0")}`;
  const res = await timed("POST /api/login", `${BASE}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, email: `zzload-${i}@load.test`, password: PASSWORD }),
  });
  if (!res || res.status !== 200) return;
  const cookie = cookieOf(res);
  const submitAt = Date.now() + jitter(((endAt - Date.now()) * 0.3));
  let submitted = 0;
  while (Date.now() < endAt) {
    await timed("GET /dashboard", `${BASE}/dashboard`, { headers: { cookie } });
    if (Math.random() < 0.3) await timed("GET /api/time", `${BASE}/api/time`);
    if (DO_SUBMIT && submitted < 2 && Date.now() >= submitAt + submitted * 20_000) {
      await timed("GET /submit", `${BASE}/submit`, { headers: { cookie } });
      const form = new FormData();
      form.set("projectUrl", PROJECT_URL); form.set("logoMode", "UPLOAD");
      form.set("logoFile", new File([fakePng(LOGO_KB) as BlobPart], "logo.png", { type: "image/png" }));
      await timed("POST /api/submit", `${BASE}/api/submit`, { method: "POST", headers: { cookie }, body: form });
      submitted++;
    }
    await sleep(jitter(8000));
  }
}

async function projector(n: number) {
  const r = await timed("POST /api/staff/login", `${BASE}/api/staff/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: env.LOAD_ADMIN_USER, password: env.LOAD_ADMIN_PASS }),
  });
  if (!r || r.status !== 200) return;
  const cookie = cookieOf(r);
  await sleep(n * 700);
  while (Date.now() < endAt) { await timed("GET /api/projector/state", `${BASE}/api/projector/state`, { headers: { cookie } }); await sleep(4000); }
}

const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };

async function main() {
  console.log(`Load test: ${TEAMS} teams, ramp ${RAMP}s, hold ${DURATION}s -> ${BASE}`);
  const jobs: Promise<void>[] = [];
  for (let i = 1; i <= TEAMS; i++) jobs.push(team(i));
  if (env.LOAD_ADMIN_USER && env.LOAD_ADMIN_PASS) for (let n = 0; n < 3; n++) jobs.push(projector(n));
  await Promise.all(jobs);

  const rows = [...stats.entries()].map(([name, s]) => ({
    endpoint: name, requests: s.ms.length, p50: Math.round(pct(s.ms, 50)), p95: Math.round(pct(s.ms, 95)), p99: Math.round(pct(s.ms, 99)),
    max: Math.round(Math.max(...s.ms)), status: s.status,
  }));
  console.table(rows.map((r) => ({ ...r, status: JSON.stringify(r.status) })));

  // Failures = network errors and 5xx anywhere. 4xx are expected in places (403 window closed, 429 limiter) so they are listed, not failed.
  let total = 0, bad = 0;
  for (const r of rows) for (const [k, v] of Object.entries(r.status)) { total += v; if (k === "neterr" || Number(k) >= 500) bad += v; }
  const slow = rows.filter((r) => r.endpoint !== "POST /api/submit" && r.p95 > P95_LIMIT);
  const errRate = total ? bad / total : 1;
  console.log(`\nrequests ${total}, server/network errors ${bad} (${(errRate * 100).toFixed(2)}%), throughput ${(total / ((Date.now() - t0) / 1000)).toFixed(1)} req/s`);
  if (slow.length) console.log(`p95 over ${P95_LIMIT} ms: ${slow.map((r) => r.endpoint).join(", ")}`);
  writeFileSync("loadtest-report.json", JSON.stringify({ base: BASE, teams: TEAMS, rampS: RAMP, durationS: DURATION, errRate, rows }, null, 2));
  console.log("Report written to loadtest-report.json");
  const ok = errRate <= 0.01 && slow.length === 0;
  console.log(ok ? "PASS" : "FAIL");
  process.exit(ok ? 0 : 1);
}
main();
