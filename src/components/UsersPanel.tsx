"use client";

import { useCallback, useEffect, useState } from "react";
import { ROLES, ROLE_BLURB, ROLE_LABEL, type Role } from "@/lib/permissions";

type User = {
  id: string; username: string; display_name: string; role: Role; active: boolean;
  created_at: string; last_login_at: string | null; created_by_name: string | null;
};
type Secret = { who: string; password: string; what: string };

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "never";

/** Owner-only: create staff accounts of any role, change roles, reset passwords, deactivate. */
export default function UsersPanel() {
  const [users, setUsers] = useState<User[]>([]);
  const [meId, setMeId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/admin/users", { cache: "no-store" });
    if (r.ok) { const d = await r.json(); setUsers(d.users); setMeId(d.meId); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true); setMsg(null); setSecret(null);
    const r = await fetch("/api/admin/users", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: f.get("username"), displayName: f.get("displayName"), role: f.get("role"), password: f.get("password") }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      setSecret({ who: d.user.username, password: d.password, what: d.generated ? "Generated password" : "Password you set" });
      form.reset();
      void load();
    } else setMsg({ ok: false, text: d.error ?? "Could not create the account." });
    setBusy(false);
  }

  async function patch(u: User, body: Record<string, unknown>, ask?: string) {
    if (ask && !confirm(ask)) return;
    setMsg(null); setSecret(null);
    const r = await fetch(`/api/admin/users/${u.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setMsg({ ok: false, text: d.error ?? "Could not update." });
    if (d.password) setSecret({ who: u.username, password: d.password, what: "New password" });
    else setMsg({ ok: true, text: `Updated ${u.username}.` });
    void load();
  }

  return (
    <>
      <div className="panel">
        <h2>ADD A STAFF ACCOUNT</h2>
        <form onSubmit={create}>
          <div className="grid2">
            <div>
              <label htmlFor="nu">USERNAME</label>
              <input id="nu" name="username" className="input" required autoCapitalize="none" spellCheck={false} placeholder="e.g. riya.web" />
            </div>
            <div>
              <label htmlFor="nd">DISPLAY NAME</label>
              <input id="nd" name="displayName" className="input" placeholder="Riya Sen" />
            </div>
            <div>
              <label htmlFor="nr">ROLE</label>
              <select id="nr" name="role" className="input" defaultValue="desk">
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="np">PASSWORD (BLANK = GENERATE)</label>
              <input id="np" name="password" className="input" autoComplete="off" placeholder="8+ characters" />
            </div>
          </div>
          <div className="hint">
            {ROLES.map((r) => <div key={r}><b>{ROLE_LABEL[r]}</b>: {ROLE_BLURB[r]}</div>)}
          </div>
          <div style={{ marginTop: 18 }}><button className="btn" disabled={busy}>CREATE ACCOUNT</button></div>
        </form>
      </div>

      {secret && (
        <div className="msg success" role="status">
          <b>{secret.what} for {secret.who}</b> - shown only once. Copy it now and hand it over; it can&apos;t be looked up later.
          <div style={{ fontFamily: "var(--font-pixel)", fontSize: 18, margin: "10px 0", userSelect: "all" }}>{secret.password}</div>
          <button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(secret.password)}>COPY</button>{" "}
          <button className="btn small ghost" onClick={() => setSecret(null)}>DONE</button>
        </div>
      )}
      {msg && <div className={`msg ${msg.ok ? "success" : "error"}`} role="status">{msg.text}</div>}

      <div className="panel">
        <h2>STAFF ({users.length})</h2>
        <div className="tablewrap">
          <table>
            <thead><tr><th>ACCOUNT</th><th>ROLE</th><th>STATUS</th><th>LAST LOGIN</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} style={u.active ? undefined : { opacity: 0.55 }}>
                  <td><b>{u.display_name}</b><br /><span className="muted">{u.username}{u.id === meId ? " (you)" : ""}</span></td>
                  <td>
                    <select className="input" style={{ fontSize: 18, padding: "6px 8px", minWidth: 190 }} value={u.role}
                      onChange={(e) => void patch(u, { role: e.target.value }, `Change ${u.username} to ${ROLE_LABEL[e.target.value as Role]}? They will be signed out.`)}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </td>
                  <td>{u.active ? <span className="badge green">ACTIVE</span> : <span className="badge red">DEACTIVATED</span>}</td>
                  <td className="muted">{when(u.last_login_at)}</td>
                  <td>
                    <div className="row">
                      <button className="btn small ghost" onClick={() => void patch(u, { resetPassword: true }, `Generate a new password for ${u.username}? Their old password stops working.`)}>RESET PASSWORD</button>
                      {u.active
                        ? <button className="btn small danger" disabled={u.id === meId} onClick={() => void patch(u, { active: false }, `Deactivate ${u.username}? They are signed out immediately. Their past scores are kept.`)}>DEACTIVATE</button>
                        : <button className="btn small ghost" onClick={() => void patch(u, { active: true })}>REACTIVATE</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="hint">Accounts are deactivated rather than deleted, so every score still shows who gave it.</p>
      </div>
    </>
  );
}
