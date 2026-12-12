"use client";

import { useEffect, useState } from "react";
import { MAX_MEMBERS } from "@/lib/teamdata";

type M = { id?: string; name: string; email: string; phone: string; isLeader: boolean; attended?: boolean | null };
type Detail = { team: { id: string; code: string; name: string; semester: string | null; checked_in_at: string | null; onspot: boolean }; members: (M & { phone: string | null })[] };

/** Edit one team's name, semester and people. Code, QR, check-in, password, submission and marks stay untouched. */
export default function TeamEditor({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const [name, setName] = useState("");
  const [semester, setSemester] = useState("");
  const [code, setCode] = useState("");
  const [members, setMembers] = useState<M[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [checkedIn, setCheckedIn] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await fetch(`/api/admin/teams/${id}`, { cache: "no-store" });
      const d: Detail | { error: string } = await r.json().catch(() => ({ error: "Could not load the team." }));
      if (!live) return;
      if (!r.ok || !("team" in d)) return void setError(("error" in d && d.error) || "Could not load the team.");
      setName(d.team.name);
      setSemester(d.team.semester ?? "");
      setCode(d.team.code);
      setCheckedIn(d.team.checked_in_at !== null);
      setMembers(d.members.map((m) => ({ id: m.id, name: m.name, email: m.email, phone: m.phone ?? "", isLeader: m.isLeader, attended: m.attended })));
      setLoaded(true);
    })();
    return () => { live = false; };
  }, [id]);

  const set = (i: number, patch: Partial<M>) => setMembers((p) => p.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const makeLeader = (i: number) => setMembers((p) => p.map((m, j) => ({ ...m, isLeader: j === i })));

  async function save() {
    setBusy(true);
    setError("");
    const r = await fetch(`/api/admin/teams/${id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, semester, members }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return void setError(d.error ?? "Could not save.");
    onSaved(d.changed?.length ? `Saved changes to ${name}.` : "Nothing changed.");
    onClose();
  }

  return (
    <div className="panel" style={{ borderColor: "var(--accent, #f0b400)" }}>
      <h2>EDIT TEAM {code && <span className="muted">&middot; {code}</span>}</h2>
      {!loaded && !error && <div className="muted">Loading...</div>}
      {loaded && (
        <>
          <label htmlFor="te-name">TEAM NAME</label>
          <input id="te-name" className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <label htmlFor="te-sem">SEMESTER</label>
          <input id="te-sem" className="input" value={semester} maxLength={40} onChange={(e) => setSemester(e.target.value)} />
          <label style={{ marginTop: 18 }}>MEMBERS</label>
          {members.map((m, i) => (
            <div key={m.id ?? `new-${i}`} className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <input className="input" style={{ flex: "1 1 160px" }} placeholder="Name" value={m.name} maxLength={80} onChange={(e) => set(i, { name: e.target.value })} aria-label={`Member ${i + 1} name`} />
              <input className="input" style={{ flex: "1 1 220px" }} type="email" placeholder="Email" value={m.email} onChange={(e) => set(i, { email: e.target.value })} aria-label={`Member ${i + 1} email`} />
              <input className="input" style={{ flex: "1 1 130px" }} placeholder="Phone" value={m.phone} maxLength={20} onChange={(e) => set(i, { phone: e.target.value })} aria-label={`Member ${i + 1} phone`} />
              <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0 }}>
                <input type="radio" name="leader" checked={m.isLeader} onChange={() => makeLeader(i)} /> LEADER
              </label>
              {checkedIn && (
                <button type="button" className={`btn small ${m.attended === true ? "" : "ghost"}`}
                  title="Whether this person is at the event (shows in the exports)"
                  onClick={() => set(i, { attended: m.attended !== true })}>
                  {m.attended === true ? "PRESENT" : m.attended === false ? "ABSENT" : "NOT RECORDED"}
                </button>
              )}
              <button type="button" className="btn small ghost" disabled={members.length <= 1 || m.isLeader}
                title={m.isLeader ? "Pick another leader first" : "Remove this member"}
                onClick={() => { if (confirm(`Remove ${m.name || "this member"} from the team?`)) setMembers((p) => p.filter((_, j) => j !== i)); }}>REMOVE</button>
            </div>
          ))}
          {members.length < MAX_MEMBERS && (
            <button type="button" className="btn small ghost" onClick={() => setMembers((p) => [...p, { name: "", email: "", phone: "", isLeader: false, attended: checkedIn ? true : undefined }])}>+ ADD MEMBER</button>
          )}
          <div className="hint">Login passwords and mails go to the leader&apos;s email. Changing the leader does not send anything automatically: use NEW PASSWORD on the team row if the new leader needs one.</div>
        </>
      )}
      {error && <div className="msg error" role="alert">{error}</div>}
      <div className="row" style={{ marginTop: 18, gap: 10 }}>
        <button className="btn" disabled={!loaded || busy} onClick={save}>{busy ? "SAVING..." : "SAVE CHANGES"}</button>
        <button className="btn ghost" onClick={onClose}>CANCEL</button>
      </div>
    </div>
  );
}

/** Opens / closes the public on-spot registration page. */
export function OnspotPanel({ registerUrl }: { registerUrl: string }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    void fetch("/api/admin/onspot", { cache: "no-store" }).then((r) => r.json()).then((d) => setOpen(!!d.open)).catch(() => setMsg("Could not load."));
  }, []);

  async function toggle() {
    if (open === null) return;
    const next = !open;
    if (next && !confirm("Open on-spot registration? Anyone who can reach the portal will be able to register a team and skip the QR check-in. Close it again when the desk is done.")) return;
    const r = await fetch("/api/admin/onspot", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: next }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { setOpen(d.open); setMsg(""); } else setMsg(d.error ?? "Could not change it.");
  }

  return (
    <div className="panel" style={{ padding: "14px 18px" }}>
      <div className="row" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <b>ON-SPOT REGISTRATION</b>
        {open === null ? <span className="muted">...</span> : open ? <span className="badge green">OPEN</span> : <span className="badge gray">CLOSED</span>}
        <button className="btn small" onClick={toggle} disabled={open === null}>{open ? "CLOSE IT" : "OPEN IT"}</button>
        <span className="muted">Page: <b>{registerUrl}</b></span>
      </div>
      <div className="hint">Teams registering here are checked in automatically and signed straight into the portal.</div>
      {msg && <div className="msg error">{msg}</div>}
    </div>
  );
}
