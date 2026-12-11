"use client";

import { useState } from "react";

export default function AccountForm() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (f.get("next") !== f.get("again")) return setMsg({ ok: false, text: "The two new passwords don't match." });
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/staff/password", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ current: f.get("current"), next: f.get("next") }),
    });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? { ok: true, text: "Password changed. Your other sessions were signed out." } : { ok: false, text: d.error ?? "Could not change it." });
    if (r.ok) form.reset();
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={onSubmit}>
      <h2>CHANGE PASSWORD</h2>
      <label htmlFor="current">CURRENT PASSWORD</label>
      <input id="current" name="current" type="password" className="input" required autoComplete="current-password" />
      <label htmlFor="next">NEW PASSWORD (8+ CHARACTERS)</label>
      <input id="next" name="next" type="password" className="input" required minLength={8} autoComplete="new-password" />
      <label htmlFor="again">NEW PASSWORD AGAIN</label>
      <input id="again" name="again" type="password" className="input" required minLength={8} autoComplete="new-password" />
      {msg && <div className={`msg ${msg.ok ? "success" : "error"}`} role="status">{msg.text}</div>}
      <div style={{ marginTop: 20 }}><button className="btn" disabled={busy}>SAVE PASSWORD</button></div>
    </form>
  );
}
