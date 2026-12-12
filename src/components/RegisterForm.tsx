"use client";

import { useState } from "react";
import { MAX_MEMBERS } from "@/lib/teamdata";

type Person = { name: string; email: string; phone: string };
const blank = (): Person => ({ name: "", email: "", phone: "" });

export default function RegisterForm() {
  const [teamName, setTeamName] = useState("");
  const [semester, setSemester] = useState("");
  const [people, setPeople] = useState<Person[]>([blank(), blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (i: number, k: keyof Person, v: string) => setPeople((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    // Skip empty extra rows; the first row is always the team leader.
    const filled = people.filter((p, i) => i === 0 || p.name.trim() || p.email.trim());
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: teamName, semester, members: filled.map((p, i) => ({ ...p, isLeader: i === 0 })) }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      window.location.href = "/dashboard";
      return;
    }
    setError(data.error ?? "Registration failed.");
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} autoComplete="off">
      <label htmlFor="teamName">TEAM NAME</label>
      <input id="teamName" className="input" value={teamName} onChange={(e) => setTeamName(e.target.value)} maxLength={80} required />
      <label htmlFor="semester">SEMESTER / YEAR (OPTIONAL)</label>
      <input id="semester" className="input" value={semester} onChange={(e) => setSemester(e.target.value)} maxLength={40} />

      {people.map((p, i) => (
        <div key={i} style={{ marginTop: 20 }}>
          <label>{i === 0 ? "TEAM LEADER (YOU)" : `MEMBER ${i + 1}`}</label>
          <input className="input" placeholder="Full name" value={p.name} onChange={(e) => set(i, "name", e.target.value)} maxLength={80} required={i === 0} aria-label={`Member ${i + 1} name`} />
          <input className="input" type="email" placeholder="Email" value={p.email} onChange={(e) => set(i, "email", e.target.value)} required={i === 0} aria-label={`Member ${i + 1} email`} />
          <input className="input" type="tel" placeholder="Phone (optional)" value={p.phone} onChange={(e) => set(i, "phone", e.target.value)} maxLength={20} aria-label={`Member ${i + 1} phone`} />
          {i > 1 && <button type="button" className="btn small ghost" onClick={() => setPeople((x) => x.filter((_, j) => j !== i))}>REMOVE</button>}
        </div>
      ))}
      {people.length < MAX_MEMBERS && (
        <div style={{ marginTop: 14 }}>
          <button type="button" className="btn small ghost" onClick={() => setPeople((x) => [...x, blank()])}>+ ADD MEMBER</button>
        </div>
      )}
      <div className="hint">Any team member&apos;s email can be used to get back into the portal later. Use emails you can access.</div>
      {error && <div className="msg error" role="alert">{error}</div>}
      <div style={{ marginTop: 22 }}>
        <button className="btn" disabled={busy}>{busy ? "REGISTERING..." : "REGISTER & ENTER PORTAL"}</button>
      </div>
    </form>
  );
}
