"use client";

import { useEffect, useMemo, useState } from "react";

type TeamRef = { id: string; name: string; code: string };
type Current = {
  project_url: string | null; project_kind: string | null; logo_mode: string | null; logo_drive_url: string | null;
  has_upload: boolean; created_at: string; updated_at: string;
} | null;

const IST = "Asia/Kolkata";
const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : "");
const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "medium" });

/** Admin entry of a team's submission: link, image, or both, with an optional manual submission time. */
export default function AdminSubmission({ teams, preselect, onSaved }: { teams: TeamRef[]; preselect: string | null; onSaved: () => void }) {
  const [query, setQuery] = useState("");
  const [teamId, setTeamId] = useState<string | null>(preselect);
  const [current, setCurrent] = useState<Current>(null);
  const [url, setUrl] = useState("");
  const [imgMode, setImgMode] = useState<"UPLOAD" | "LINK">("UPLOAD");
  const [file, setFile] = useState<File | null>(null);
  const [imgLink, setImgLink] = useState("");
  const [when, setWhen] = useState(""); // datetime-local, IST; empty = now
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const team = teams.find((t) => t.id === teamId) ?? null;
  const matches = useMemo(() => {
    const s = query.trim().toLowerCase();
    return s ? teams.filter((t) => `${t.name} ${t.code}`.toLowerCase().includes(s)).slice(0, 8) : [];
  }, [query, teams]);

  async function load(id: string) {
    setCurrent(null);
    const r = await fetch(`/api/admin/teams/${id}/submission`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setCurrent(d.submission ?? null);
  }
  useEffect(() => { if (teamId) void load(teamId); }, [teamId]);
  useEffect(() => { if (preselect) setTeamId(preselect); }, [preselect]);

  function pick(t: TeamRef) {
    setTeamId(t.id); setQuery(""); setUrl(""); setFile(null); setImgLink(""); setWhen(""); setMsg(null);
  }

  async function save() {
    if (!team) return;
    setBusy(true); setMsg(null);
    const fd = new FormData();
    if (url.trim()) fd.set("projectUrl", url.trim());
    if (imgMode === "UPLOAD" && file) fd.set("logoFile", file);
    if (imgMode === "LINK" && imgLink.trim()) fd.set("driveUrl", imgLink.trim());
    if (when) fd.set("submittedAt", fromLocalInput(when));
    const r = await fetch(`/api/admin/teams/${team.id}/submission`, { method: "PUT", body: fd });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return void setMsg({ ok: false, text: d.error ?? "Could not save." });
    setMsg({ ok: true, text: `Saved for ${team.name}.` });
    setCurrent(d.submission ?? null);
    setUrl(""); setFile(null); setImgLink(""); setWhen("");
    onSaved();
  }

  return (
    <div className="panel">
      <h2>ENTER / EDIT A SUBMISSION</h2>
      <div className="hint">No time window, no link checks and no GitHub-only rule apply here. A link, an image, or both is enough.</div>

      <label htmlFor="as-search">TEAM NAME OR CODE</label>
      <input id="as-search" className="input" placeholder="Start typing..." value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      {matches.length > 0 && (
        <div className="row" style={{ flexWrap: "wrap", gap: 8, marginTop: 8 }}>
          {matches.map((t) => <button key={t.id} type="button" className="btn small ghost" onClick={() => pick(t)}>{t.name} &middot; {t.code}</button>)}
        </div>
      )}

      {team && (
        <>
          <div className="panel" style={{ marginTop: 16 }}>
            <b>{team.name}</b> <span className="muted">&middot; {team.code}</span>
            {current ? (
              <div className="muted" style={{ marginTop: 6 }}>
                Link: {current.project_url ? <a href={current.project_url} target="_blank" rel="noreferrer noopener">{current.project_url}</a> : "none"}<br />
                Image: {current.logo_mode === "UPLOAD" ? (current.has_upload ? <a href={`/api/logo/${team.id}`} target="_blank" rel="noreferrer">uploaded file</a> : "upload (missing)") : current.logo_mode === "DRIVE" ? <a href={current.logo_drive_url ?? "#"} target="_blank" rel="noreferrer noopener">link</a> : "none"}<br />
                First submitted {fmt(current.created_at)} &middot; last updated {fmt(current.updated_at)}
              </div>
            ) : <div className="muted" style={{ marginTop: 6 }}>No submission yet.</div>}
          </div>

          <label htmlFor="as-url">PROJECT LINK (ANY http/https URL)</label>
          <input id="as-url" className="input" placeholder="https://github.com/team/project  or  https://anything.example" value={url} onChange={(e) => setUrl(e.target.value)} />

          <label style={{ marginTop: 16 }}>IMAGE / LOGO</label>
          <div className="row" style={{ gap: 14, marginBottom: 8 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0 }}><input type="radio" checked={imgMode === "UPLOAD"} onChange={() => setImgMode("UPLOAD")} /> UPLOAD FILE</label>
            <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0 }}><input type="radio" checked={imgMode === "LINK"} onChange={() => setImgMode("LINK")} /> LINK</label>
          </div>
          {imgMode === "UPLOAD"
            ? <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Image file" />
            : <input className="input" placeholder="https://drive.google.com/...  or any image link" value={imgLink} onChange={(e) => setImgLink(e.target.value)} aria-label="Image link" />}

          <label htmlFor="as-when" style={{ marginTop: 16 }}>SUBMISSION TIME (IST), LEAVE EMPTY FOR NOW</label>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <input id="as-when" className="input" type="datetime-local" step={1} value={when} onChange={(e) => setWhen(e.target.value)} style={{ maxWidth: 260 }} />
            {when && <button type="button" className="btn small ghost" onClick={() => setWhen("")}>USE CURRENT TIME</button>}
          </div>
          <div className="hint">This sets the leaderboard time. Left empty on an existing submission, the original first-submitted time is kept.</div>

          {msg && <div className={`msg ${msg.ok ? "ok" : "error"}`} role="alert">{msg.text}</div>}
          <div style={{ marginTop: 18 }}>
            <button className="btn" onClick={save} disabled={busy}>{busy ? "SAVING..." : current ? "SAVE CHANGES" : "ADD SUBMISSION"}</button>
          </div>
        </>
      )}
    </div>
  );
}
