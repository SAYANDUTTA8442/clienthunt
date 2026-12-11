"use client";

import Link from "next/link";
import { useState } from "react";

export default function StaffLogin() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    const res = await fetch("/api/staff/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: f.get("username"), password: f.get("password") }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      window.location.href = data.home ?? "/admin"; // each role lands on its own page
      return;
    }
    setError(data.error ?? "Login failed.");
    setBusy(false);
  }

  return (
    <main className="wrap" style={{ maxWidth: 480 }}>
      <div className="nav"><Link href="/" className="brand">XENITH 2.0</Link></div>
      <div className="eyebrow">ORGANISERS</div>
      <h1 className="title">STAFF LOGIN</h1>
      <form className="panel" onSubmit={onSubmit}>
        <label htmlFor="username">USERNAME</label>
        <input id="username" name="username" className="input" required autoFocus autoCapitalize="none" autoComplete="username" spellCheck={false} />
        <label htmlFor="password">PASSWORD</label>
        <input id="password" name="password" type="password" className="input" required autoComplete="current-password" />
        <div className="hint">Your account is created by the event owner.</div>
        {error && <div className="msg error" role="alert">{error}</div>}
        <div style={{ marginTop: 20 }}><button className="btn" disabled={busy}>{busy ? "..." : "ENTER"}</button></div>
      </form>
    </main>
  );
}
