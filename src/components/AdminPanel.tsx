"use client";

import { useCallback, useEffect, useState } from "react";
import UsersPanel from "./UsersPanel";
import TeamEditor, { OnspotPanel } from "./TeamEditor";
import AdminSubmission from "./AdminSubmission";
import { PHASES, PHASE_LABEL, type Phase } from "@/lib/schedule";

type Team = {
  id: string; code: string; name: string; semester: string | null; checked_in_at: string | null; onspot: boolean;
  has_password: boolean; leader_name: string; leader_email: string; member_count: number; present_count: number;
  qr_mail: string | null; creds_mail: string | null; mail_error: string | null;
  project_url: string | null; project_check: string | null; logo_mode: string | null; logo_check: string | null;
  submitted_at: string | null;
  demo: number | null; web: number | null; graphics: number | null; total: number | null;
};
type Site = { base: string; login: string; submit: string };
type Stats = { total: number; checked_in: number; submitted: number; mail_pending: number; mail_failed: number };
type ImportResult = {
  dryRun: boolean; created: number; alreadyImported: number; rowsRead: number;
  failed: { teamName: string; message: string }[];
  rowErrors: { line: number; message: string }[];
  warnings: { line: number; message: string }[];
  error?: string;
};
type Settings = {
  briefTitle: string; problemUrl: string; revealAt: string; opensAt: string; closesAt: string;
  screen: "AUTO" | Phase; phase: Phase; now: string; canEdit: boolean;
};
type LogRow = { id: string; at: string; actorType: string; actor: string | null; action: string; detail: Record<string, unknown>; ip: string | null };

const IST = "Asia/Kolkata";
const toLocalInput = (iso: string) =>
  iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: IST }).replace(" ", "T").slice(0, 16) : "";
const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : "");
const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit" }) : "";

function MailBadge({ s }: { s: string | null }) {
  if (!s) return <span className="badge gray">-</span>;
  return <span className={`badge ${s === "SENT" ? "green" : s === "FAILED" ? "red" : s === "CANCELLED" ? "gray" : "yellow"}`}>{s}</span>;
}

export default function AdminPanel({ canManageUsers }: { canManageUsers: boolean }) {
  const [tab, setTab] = useState<"teams" | "submission" | "leaderboard" | "import" | "settings" | "log" | "users">("teams");
  const [subTeam, setSubTeam] = useState<string | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [site, setSite] = useState<Site | null>(null);
  const [filter, setFilter] = useState("");
  const [toast, setToast] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/admin/teams", { cache: "no-store" });
    if (r.status === 401) return void (window.location.href = "/staff");
    const d = await r.json();
    setTeams(d.teams);
    setStats(d.stats);
    setSite(d.site);
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);

  async function resend(t: Team, type: "QR" | "CREDENTIALS") {
    if (type === "CREDENTIALS" && !confirm(`Generate a NEW password for ${t.name} and email it? The old one stops working.`)) return;
    const r = await fetch(`/api/admin/teams/${t.id}/resend`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type }),
    });
    const d = await r.json();
    setToast(d.note ?? d.error ?? "Done");
    void load();
  }

  const shown = teams.filter((t) =>
    `${t.name} ${t.code} ${t.leader_email}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <>
      {stats && (
        <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))" }}>
          {[
            ["TEAMS", stats.total], ["CHECKED IN", stats.checked_in], ["SUBMITTED", stats.submitted],
            ["MAIL QUEUED", stats.mail_pending], ["MAIL FAILED", stats.mail_failed],
          ].map(([k, v]) => (
            <div key={k} className="panel stat"><b>{v}</b><span className="muted">{k}</span></div>
          ))}
        </div>
      )}

      {site && (
        <div className="panel" style={{ padding: "14px 18px" }}>
          <span className="muted">Portal address (detected automatically): </span>
          <b>{site.login}</b> <span className="muted">&middot; submit page:</span> <b>{site.submit}</b>
          {/^https?:\/\/(localhost|127\.)/.test(site.base) && (
            <div className="warn" style={{ fontSize: 18 }}>No network address found - other devices can&apos;t reach this. Connect to the venue WiFi.</div>
          )}
        </div>
      )}

      {site && <OnspotPanel registerUrl={`${site.base}/register`} />}

      <div className="tabs">
        {(["teams", "submission", "leaderboard", "import", "settings", "log", ...(canManageUsers ? ["users"] : [])] as const).map((t) => (
          <button key={t} className={`btn small ${tab === t ? "" : "ghost"}`} onClick={() => setTab(t as typeof tab)}>
            {t === "teams" ? "TEAMS" : t === "submission" ? "ENTER SUBMISSION" : t === "leaderboard" ? "FINAL LEADERBOARD" : t === "import" ? "IMPORT CSV" : t === "settings" ? "SCHEDULE & PROBLEM" : t === "log" ? "ACTIVITY LOG" : "STAFF ACCOUNTS"}
          </button>
        ))}
        <a className="btn small ghost" href="/api/admin/submissions">EXPORT SUBMISSIONS</a>
        <a className="btn small ghost" href="/api/admin/checkins">EXPORT CHECKED-IN MEMBERS</a>
        <a className="btn small ghost" href="/api/admin/checkins?attended=1">EXPORT ATTENDEES ONLY</a>
      </div>

      {toast && <div className="msg info" onClick={() => setToast("")}>{toast}</div>}

      {tab === "teams" && (
        <>
        {editing && <TeamEditor key={editing} id={editing} onClose={() => setEditing(null)} onSaved={(m) => { setToast(m); void load(); }} />}
        <div className="panel">
          <input className="input" placeholder="Search team, code or leader email" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="tablewrap" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr><th>TEAM</th><th>LEADER</th><th>QR MAIL</th><th>CHECK-IN</th><th>LOGIN MAIL</th><th>SUBMISSION</th><th>MARKS</th><th /></tr>
              </thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    <td><b>{t.name}</b> {t.onspot && <span className="badge yellow">ON-SPOT</span>}<br /><span className="muted">{t.code} &middot; {t.checked_in_at && t.present_count > 0 ? `${t.present_count} of ${t.member_count} present` : `${t.member_count} members`}</span></td>
                    <td>{t.leader_name}<br /><span className="muted">{t.leader_email}</span></td>
                    <td><MailBadge s={t.qr_mail} /></td>
                    <td>{t.checked_in_at ? <span className="badge green">IN {time(t.checked_in_at)}</span> : <span className="badge gray">WAITING</span>}</td>
                    <td>
                      <MailBadge s={t.creds_mail} />
                      {t.mail_error && <div className="bad" style={{ fontSize: 16, maxWidth: 220 }}>{t.mail_error}</div>}
                    </td>
                    <td>
                      {t.project_url || t.logo_mode ? (
                        <>
                          {t.project_url ? <a href={t.project_url} target="_blank" rel="noreferrer noopener">link</a> : <span className="muted">no link</span>}{" "}
                          {t.project_check === "UNVERIFIED" && <span className="badge yellow">LINK UNVERIFIED</span>}
                          <br />
                          {t.logo_mode === "UPLOAD" ? (
                            <a href={`/api/logo/${t.id}`} target="_blank" rel="noreferrer">logo (upload)</a>
                          ) : t.logo_mode === "DRIVE" ? (
                            <span className="muted">logo (link)</span>
                          ) : <span className="muted">no logo</span>}
                          <br /><span className="muted">{time(t.submitted_at)}</span>
                        </>
                      ) : <span className="muted">-</span>}
                    </td>
                    <td>
                      {t.total !== null ? (
                        <>
                          <b>{t.total} / 50</b>
                          <div className="muted" style={{ fontSize: 16 }}>
                            D {t.demo ?? "-"}/10 &middot; W {t.web ?? "-"}/25 &middot; G {t.graphics ?? "-"}/15
                          </div>
                        </>
                      ) : <span className="muted">-</span>}
                    </td>
                    <td>
                      <div className="row">
                        <button className="btn small ghost" onClick={() => { setSubTeam(t.id); setTab("submission"); }}>SUBMISSION</button>
                        <button className="btn small ghost" onClick={() => { setEditing(t.id); window.scrollTo({ top: 0, behavior: "smooth" }); }}>EDIT</button>
                        {!t.checked_in_at && <button className="btn small ghost" onClick={() => resend(t, "QR")}>RESEND QR</button>}
                        {t.checked_in_at && <button className="btn small ghost" onClick={() => resend(t, "CREDENTIALS")}>NEW PASSWORD</button>}
                      </div>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={8} className="muted">No teams yet. Import your CSV first.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {tab === "submission" && <AdminSubmission teams={teams.map((t) => ({ id: t.id, name: t.name, code: t.code }))} preselect={subTeam} onSaved={load} />}
      {tab === "leaderboard" && <LeaderboardTab />}
      {tab === "import" && <ImportTab onDone={load} />}
      {tab === "settings" && <SettingsTab />}
      {tab === "log" && <LogTab />}
      {tab === "users" && canManageUsers && <UsersPanel />}
    </>
  );
}

type Standing = {
  rank: number | null; tied: boolean; complete: boolean; teamId: string; code: string; name: string; semester: string | null;
  leaderName: string; memberCount: number; presentCount: number; checkedIn: boolean;
  demo: number | null; web: number | null; graphics: number | null; total: number; marked: number;
};

function LeaderboardTab() {
  const [d, setD] = useState<{ max: number; ranked: number; pending: number; standings: Standing[] } | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const r = await fetch("/api/admin/leaderboard", { cache: "no-store" });
    if (r.status === 401) return void (window.location.href = "/staff");
    if (!r.ok) return void setErr((await r.json().catch(() => ({}))).error ?? "Could not load the leaderboard.");
    setErr("");
    setD(await r.json());
  }, []);
  useEffect(() => {
    void load();
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [load]);

  if (err) return <div className="panel"><div className="msg error">{err}</div></div>;
  if (!d) return <div className="panel muted">Loading...</div>;
  const fin = d.standings.filter((s) => s.complete);
  const wait = d.standings.filter((s) => !s.complete);
  const medal = (r: number | null) => (r === 1 ? "\u{1F947}" : r === 2 ? "\u{1F948}" : r === 3 ? "\u{1F949}" : "");
  const n = (v: number | null) => (v === null ? "-" : v);

  return (
    <div className="panel">
      <h2>FINAL LEADERBOARD</h2>
      <p className="muted">
        Ranked by total marks out of {d.max}. Only teams with all three categories marked are ranked; tied teams share a rank.
        Updates live as marks come in.
      </p>
      <div className="row">
        <a className="btn small" href="/api/admin/leaderboard?format=csv">EXPORT LEADERBOARD CSV</a>
        <span className="muted">{d.ranked} ranked &middot; {d.pending} still waiting for marks</span>
      </div>
      {fin.some((s) => s.tied && (s.rank ?? 99) <= 3) && (
        <div className="msg info" style={{ marginTop: 14 }}>There is a tie inside the top 3 - decide it before announcing winners.</div>
      )}
      <div className="tablewrap" style={{ marginTop: 14 }}>
        <table>
          <thead><tr><th>RANK</th><th>TEAM</th><th>DEMO /10</th><th>WEB /25</th><th>GRAPHICS /15</th><th>TOTAL /{d.max}</th></tr></thead>
          <tbody>
            {fin.map((s) => (
              <tr key={s.teamId}>
                <td><b>{medal(s.rank)} #{s.rank}</b> {s.tied && <span className="badge yellow">TIE</span>}</td>
                <td><b>{s.name}</b><br /><span className="muted">{s.code} &middot; {s.leaderName}{s.checkedIn && s.presentCount > 0 ? ` · ${s.presentCount} of ${s.memberCount} present` : ""}</span></td>
                <td>{n(s.demo)}</td><td>{n(s.web)}</td><td>{n(s.graphics)}</td>
                <td><b>{s.total}</b></td>
              </tr>
            ))}
            {fin.length === 0 && <tr><td colSpan={6} className="muted">No team has all three marks yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {wait.length > 0 && (
        <>
          <h2 style={{ marginTop: 26 }}>NOT RANKED YET</h2>
          <div className="tablewrap">
            <table>
              <thead><tr><th>TEAM</th><th>DEMO</th><th>WEB</th><th>GRAPHICS</th><th>MARKED</th></tr></thead>
              <tbody>
                {wait.map((s) => (
                  <tr key={s.teamId}>
                    <td><b>{s.name}</b><br /><span className="muted">{s.code}</span></td>
                    <td>{n(s.demo)}</td><td>{n(s.web)}</td><td>{n(s.graphics)}</td>
                    <td><span className="badge gray">{s.marked}/3</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function ImportTab({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(dryRun: boolean) {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("dryRun", String(dryRun));
    const r = await fetch("/api/admin/import", { method: "POST", body: fd });
    setRes(await r.json());
    setBusy(false);
    if (!dryRun) onDone();
  }

  return (
    <div className="panel">
      <h2>IMPORT data.csv</h2>
      <p className="muted">
        Export from the old registration portal. Columns are matched by name (Team Name, Team Leader Name, Email, Phone Number,
        Semester, Member 2 - Full Name, ...). Safe to re-upload: teams already imported are skipped. Each new team&apos;s leader gets
        the code + QR email automatically.
      </p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn ghost small" disabled={!file || busy} onClick={() => run(true)}>DRY RUN</button>
        <button className="btn small" disabled={!file || busy} onClick={() => run(false)}>IMPORT &amp; SEND QR MAILS</button>
      </div>

      {res?.error && <div className="msg error">{res.error}</div>}
      {res && !res.error && (
        <div className="msg success" style={{ marginTop: 16 }}>
          {res.dryRun ? "Dry run - nothing saved. " : ""}
          Rows read: {res.rowsRead} &middot; {res.dryRun ? "would create" : "created"}: <b>{res.created}</b> &middot; already imported: {res.alreadyImported}
        </div>
      )}
      {res?.rowErrors?.length ? (
        <div className="msg error"><b>Skipped rows</b>{res.rowErrors.map((e, i) => <div key={i}>line {e.line}: {e.message}</div>)}</div>
      ) : null}
      {res?.failed?.length ? (
        <div className="msg error"><b>Failed</b>{res.failed.map((e, i) => <div key={i}>{e.teamName}: {e.message}</div>)}</div>
      ) : null}
      {res?.warnings?.length ? (
        <div className="msg info"><b>Warnings</b>{res.warnings.map((e, i) => <div key={i}>line {e.line}: {e.message}</div>)}</div>
      ) : null}
    </div>
  );
}

function SettingsTab() {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setS(await (await fetch("/api/admin/settings", { cache: "no-store" })).json());
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!s) return <div className="panel muted">Loading...</div>;
  const ro = !s.canEdit; // admins can look, only the owner can change

  async function save(patch: Record<string, string>) {
    const r = await fetch("/api/admin/settings", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch),
    });
    const d = await r.json().catch(() => ({}));
    setMsg({ ok: r.ok, text: r.ok ? "Saved." : d.error ?? "Could not save." });
    setTimeout(() => setMsg(null), 4000);
    if (r.ok) void load();
  }

  const steps: { key: "revealAt" | "opensAt" | "closesAt"; n: number; title: string; screen: string }[] = [
    { key: "revealAt", n: 1, title: "PROBLEM STATEMENT RELEASED AT", screen: "Before this: PRE-EVENT screen with the countdown." },
    { key: "opensAt", n: 2, title: "SUBMISSION WINDOW OPENS AT", screen: "From the release time: PROBLEM STATEMENT screen with a QR to the PDF." },
    { key: "closesAt", n: 3, title: "PORTAL CLOSES AT", screen: "From the opening time: SUBMISSION screen (QR + leaderboard). After this: PORTAL CLOSED." },
  ];

  return (
    <div className="panel">
      <h2>SCHEDULE &amp; PROBLEM STATEMENT</h2>
      {ro ? (
        <div className="msg info">Only the owner can change times or the problem-statement link. You can see them here.</div>
      ) : (
        <p className="muted">All times are IST and decide what the projector shows, automatically, by the server clock.</p>
      )}
      <p style={{ margin: "10px 0 18px" }}>
        Right now the event is in: <b className="ok">{PHASE_LABEL[s.phase].toUpperCase()}</b>
        {s.screen !== "AUTO" && <span className="warn"> &middot; projector pinned to {PHASE_LABEL[s.screen].toUpperCase()}</span>}
      </p>

      <div className="grid2">
        {steps.map((st) => (
          <div key={st.key}>
            <label htmlFor={st.key}>{st.n}. {st.title}</label>
            <input id={st.key} type="datetime-local" className="input" disabled={ro} value={toLocalInput(s[st.key])}
              onChange={(e) => setS({ ...s, [st.key]: fromLocalInput(e.target.value) })} />
            <div className="hint">{st.screen}</div>
          </div>
        ))}
      </div>
      <div className="hint">Times follow this laptop&apos;s clock (server). Keep automatic time sync on.</div>

      <h2 style={{ marginTop: 26 }}>PROBLEM STATEMENT (PDF LINK)</h2>
      <label htmlFor="bt">TITLE SHOWN ON THE PROJECTOR</label>
      <input id="bt" className="input" disabled={ro} value={s.briefTitle} onChange={(e) => setS({ ...s, briefTitle: e.target.value })} />
      <label htmlFor="pu">LINK TO THE PDF</label>
      <input id="pu" className="input" disabled={ro} placeholder="https://..." value={s.problemUrl}
        onChange={(e) => setS({ ...s, problemUrl: e.target.value })} />
      <div className="hint">
        The projector shows a QR that opens this link, and teams see it on their dashboard once the statement is released.
        Use a short link (Drive &ldquo;Anyone with the link&rdquo;, bit.ly...) - short links make a simpler QR that scans faster from across the room.
        {s.problemUrl && <> <a href={s.problemUrl} target="_blank" rel="noreferrer noopener">Test the link</a></>}
      </div>

      {!ro && (
        <div className="row" style={{ marginTop: 22 }}>
          <button className="btn" onClick={() => save({
            briefTitle: s.briefTitle, problemUrl: s.problemUrl, revealAt: s.revealAt, opensAt: s.opensAt, closesAt: s.closesAt,
          })}>SAVE</button>
          {msg && <span className={msg.ok ? "ok" : "bad"}>{msg.text}</span>}
        </div>
      )}

      <h2 style={{ marginTop: 30 }}>PROJECTOR SCREEN</h2>
      <p className="muted">AUTO follows the times above. Pin a screen only for a rehearsal or if something needs showing early.</p>
      <div className="row">
        {(["AUTO", ...PHASES] as const).map((m) => (
          <button key={m} disabled={ro} className={`btn small ${s.screen === m ? "" : "ghost"}`}
            onClick={() => { setS({ ...s, screen: m }); void save({ screen: m }); }}>
            {m === "AUTO" ? "AUTO (BY CLOCK)" : PHASE_LABEL[m].toUpperCase()}
          </button>
        ))}
      </div>
      {ro && msg && <div className={msg.ok ? "ok" : "bad"}>{msg.text}</div>}
      <p style={{ marginTop: 14 }}><a className="btn small ghost" href="/projector" target="_blank" rel="noreferrer">OPEN PROJECTOR VIEW</a></p>
    </div>
  );
}

function LogTab() {
  const [rows, setRows] = useState<LogRow[]>([]);
  const [actions, setActions] = useState<string[]>([]);
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [search, setSearch] = useState("");
  const [live, setLive] = useState(true);

  const qs = useCallback(() => {
    const p = new URLSearchParams();
    if (actor) p.set("actor", actor);
    if (action) p.set("action", action);
    if (search.trim()) p.set("search", search.trim());
    return p;
  }, [actor, action, search]);

  const load = useCallback(async () => {
    const p = qs();
    p.set("limit", "300");
    const r = await fetch(`/api/admin/activity?${p}`, { cache: "no-store" });
    if (r.status === 401) return void (window.location.href = "/staff");
    if (!r.ok) return;
    const d = await r.json();
    setRows(d.rows);
    setActions(d.actions);
  }, [qs]);

  useEffect(() => {
    void load();
    if (!live) return;
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load, live]);

  const when = (iso: string) =>
    new Date(iso).toLocaleString("en-IN", { timeZone: IST, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const detail = (d: Record<string, unknown>) =>
    Object.entries(d).map(([k, v]) => `${k}: ${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`).join(" · ");
  const tone = (a: string) => (/FAILED|REJECTED|INVALID|ALREADY/.test(a) ? "red" : /CHANGED|UPDATED|CREATED/.test(a) ? "yellow" : "green");

  return (
    <div className="panel">
      <h2>ACTIVITY LOG</h2>
      <p className="muted">Every login, check-in, submission, score and owner change, newest first. It can&apos;t be edited.</p>
      <div className="row">
        <input className="input" style={{ maxWidth: 280 }} placeholder="Search name, action, detail" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input" style={{ maxWidth: 180 }} value={actor} onChange={(e) => setActor(e.target.value)}>
          <option value="">All actors</option>
          <option value="STAFF">Staff</option><option value="TEAM">Teams</option>
          <option value="SYSTEM">System (clock)</option><option value="ANON">Failed / anonymous</option>
        </select>
        <select className="input" style={{ maxWidth: 240 }} value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="">All actions</option>
          {actions.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <button className={`btn small ${live ? "" : "ghost"}`} onClick={() => setLive(!live)}>{live ? "LIVE" : "PAUSED"}</button>
        <a className="btn small ghost" href={`/api/admin/activity?${(() => { const p = qs(); p.set("format", "csv"); return p; })()}`}>EXPORT CSV</a>
      </div>
      <div className="tablewrap" style={{ marginTop: 14 }}>
        <table className="log-table">
          <thead><tr><th>TIME (IST)</th><th>WHO</th><th>ACTION</th><th>DETAIL</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: "nowrap" }}>{when(r.at)}</td>
                <td>{r.actor ?? "-"}<br /><span className="muted" style={{ fontSize: 14 }}>{r.actorType}{r.ip ? ` · ${r.ip}` : ""}</span></td>
                <td><span className={`badge ${tone(r.action)}`}>{r.action}</span></td>
                <td className="log-detail">{detail(r.detail)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">Nothing logged yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length >= 300 && <div className="hint">Showing the latest 300. Use the filters, or export the full log as CSV.</div>}
    </div>
  );
}
