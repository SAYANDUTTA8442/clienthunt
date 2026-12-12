"use client";

import { useState } from "react";

export default function LoginForm({ mode = "password" }: { mode?: "password" | "code-email" | "email-only" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needCode, setNeedCode] = useState(false); // email-only mode: shown when one email is in several teams
  const showCode = mode !== "email-only" || needCode;

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: f.get("code") ?? "", email: f.get("email"), password: f.get("password") ?? "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      // Only ever follow a known internal page - never an arbitrary ?next= URL.
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next === "/submit" ? "/submit" : "/dashboard";
      return;
    }
    if (data.needCode) setNeedCode(true);
    setError(data.error ?? "Login failed.");
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} autoComplete="off">
      <label htmlFor="email">EMAIL OF ANY TEAM MEMBER</label>
      <input id="email" name="email" type="email" className="input" placeholder="name@iitp.ac.in" required />
      {showCode && (
        <>
          <label htmlFor="code">TEAM CODE</label>
          <input id="code" name="code" className="input" placeholder="CH-XXXX" required autoCapitalize="characters" spellCheck={false} />
        </>
      )}
      {mode !== "password" ? (
        <div className="hint">No password needed. Your team must have checked in at the gate.</div>
      ) : (
        <>
          <label htmlFor="password">PASSWORD</label>
          <input id="password" name="password" type="password" className="input" required />
          <div className="hint">Your password was emailed to the team leader right after check-in.</div>
        </>
      )}
      {error && <div className="msg error" role="alert">{error}</div>}
      <div style={{ marginTop: 22 }}>
        <button className="btn" disabled={busy}>{busy ? "ENTERING..." : "ENTER PORTAL"}</button>
      </div>
    </form>
  );
}
