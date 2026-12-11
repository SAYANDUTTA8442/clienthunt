"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseMarksText, type Category } from "@/lib/scoring";

type CatInfo = { key: Category; label: string; short: string; max: number; hint: string; canScore: boolean; visible: boolean };
type Team = {
  id: string; code: string; name: string; member_count: number; submitted_at: string | null;
  project_url: string | null; project_kind: string | null; project_check: string | null;
  logo_mode: string | null; logo_drive_url: string | null; has_logo_upload: boolean;
  scores: Partial<Record<Category, number | null>>; by: Partial<Record<Category, string | null>>; total: number | null;
};
type Data = {
  me: { id: string; name: string; role: string };
  categories: CatInfo[]; totalMax: number; seeAll: boolean; canViewProject: boolean; canViewLogo: boolean; teams: Team[];
};
type Sort = "SUBMITTED" | "UNMARKED" | "TOTAL" | "NAME";

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default function EvaluatePanel() {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({}); // unsaved text, key "teamId:CAT"
  const [fb, setFb] = useState<Record<string, string>>({}); // per-cell feedback
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<Sort>("SUBMITTED");
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const load = useCallback(async () => {
    const r = await fetch("/api/evaluate/teams", { cache: "no-store" });
    if (r.status === 401 || r.status === 403) return void (window.location.href = "/staff");
    setData(await r.json());
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [load]);

  async function save(t: Team, cat: CatInfo, text: string) {
    const key = `${t.id}:${cat.key}`;
    const trimmed = text.trim();
    const marks = trimmed === "" ? null : parseMarksText(trimmed, cat.max);
    if (trimmed !== "" && marks === null) return setFb((f) => ({ ...f, [key]: `0 to ${cat.max}, steps of 0.5` }));
    setFb((f) => ({ ...f, [key]: "saving" }));
    try {
      const r = await fetch(`/api/evaluate/teams/${t.id}`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ category: cat.key, marks }),
      });
      if (r.status === 401) return void (window.location.href = "/staff");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Could not save");
      setDraft((x) => { const n = { ...x }; delete n[key]; return n; });
      setFb((f) => ({ ...f, [key]: "saved" }));
      clearTimeout(timers.current[key]);
      timers.current[key] = setTimeout(() => setFb((f) => { const n = { ...f }; delete n[key]; return n; }), 2500);
      void load();
    } catch (e) {
      setFb((f) => ({ ...f, [key]: (e as Error).message }));
    }
  }

  const cats = data?.categories.filter((c) => c.visible) ?? [];
  const mine = data?.categories.filter((c) => c.canScore) ?? [];

  const shown = useMemo(() => {
    if (!data) return [];
    const f = filter.trim().toLowerCase();
    const list = data.teams.filter((t) => !f || `${t.name} ${t.code}`.toLowerCase().includes(f));
    const bySub = (a: Team, b: Team) =>
      a.submitted_at && b.submitted_at ? a.submitted_at.localeCompare(b.submitted_at)
        : a.submitted_at ? -1 : b.submitted_at ? 1 : a.name.localeCompare(b.name);
    const missing = (t: Team) => mine.filter((c) => t.scores[c.key] == null && (c.key === "DEMO" || t.submitted_at)).length;
    return [...list].sort((a, b) => {
      if (sort === "NAME") return a.name.localeCompare(b.name);
      if (sort === "TOTAL") return (b.total ?? 0) - (a.total ?? 0) || bySub(a, b);
      if (sort === "UNMARKED") return missing(b) - missing(a) || bySub(a, b);
      return bySub(a, b);
    });
  }, [data, filter, sort, mine]);

  if (!data) return <div className="panel muted">Loading...</div>;

  // progress for the categories THIS user scores (web/graphics only count teams that have submitted)
  const progress = mine.map((c) => {
    const eligible = data.teams.filter((t) => c.key === "DEMO" || t.submitted_at);
    const done = eligible.filter((t) => t.scores[c.key] != null);
    const avg = done.length ? done.reduce((s, t) => s + (t.scores[c.key] ?? 0), 0) / done.length : null;
    return { c, done: done.length, of: eligible.length, avg };
  });

  const sorts: [Sort, string][] = [["SUBMITTED", "BY SUBMISSION"], ["UNMARKED", "UNMARKED FIRST"], ...(data.seeAll ? [["TOTAL", "TOP TOTAL"] as [Sort, string]] : []), ["NAME", "A-Z"]];

  return (
    <>
      <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        <div className="panel stat"><b>{data.teams.length}</b><span className="muted">CHECKED-IN TEAMS</span></div>
        {progress.map(({ c, done, of, avg }) => (
          <div key={c.key} className="panel stat">
            <b>{done}/{of}</b>
            <span className="muted">{c.label.toUpperCase()} MARKED (OUT OF {c.max})</span>
            {avg !== null && <div className="muted" style={{ fontSize: 17 }}>average {avg.toFixed(1)}</div>}
          </div>
        ))}
      </div>

      <div className="panel">
        <h2>{mine.length === 1 ? `${mine[0].label.toUpperCase()} MARKS (OUT OF ${mine[0].max})` : "MARKS"}</h2>
        <div className="row" style={{ marginBottom: 12 }}>
          <input className="input" style={{ maxWidth: 340 }} placeholder="Search team or code" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {sorts.map(([k, label]) => (
            <button key={k} className={`btn small ${sort === k ? "" : "ghost"}`} onClick={() => setSort(k)}>{label}</button>
          ))}
        </div>
        <p className="hint" style={{ margin: "0 0 12px" }}>
          Half points allowed (7.5). Enter or SAVE stores a mark; clear the box and save to remove it.
          {!data.seeAll && " You see only your own marks."}
          {mine.some((c) => c.key !== "DEMO") && " A team can be marked once it has submitted."}
        </p>

        {shown.length === 0 && <p className="muted">No checked-in teams yet.</p>}
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>TEAM</th>
                <th>SUBMISSION</th>
                {cats.map((c) => <th key={c.key}>{c.short.toUpperCase()} / {c.max}</th>)}
                {data.seeAll && <th>TOTAL / {data.totalMax}</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td><b>{t.name}</b><br /><span className="muted">{t.code} &middot; {t.member_count} members</span></td>
                  <td>
                    {t.submitted_at ? (
                      <>
                        <span className="badge green">SUBMITTED {clock(t.submitted_at)}</span>
                        {data.canViewProject && t.project_url && (
                          <div>
                            <a href={t.project_url} target="_blank" rel="noreferrer noopener">{t.project_kind === "GITHUB" ? "GitHub repo" : "Website"}</a>{" "}
                            {t.project_check === "UNVERIFIED" && <span className="badge yellow">UNVERIFIED</span>}
                          </div>
                        )}
                        {data.canViewLogo && t.logo_mode === "UPLOAD" && t.has_logo_upload && (
                          <a href={`/api/logo/${t.id}`} target="_blank" rel="noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/api/logo/${t.id}`} alt={`${t.name} logo`} loading="lazy" width={72} height={72}
                              style={{ background: "#fff", padding: 3, border: "3px solid #000", objectFit: "contain", marginTop: 6, display: "block" }} />
                          </a>
                        )}
                        {data.canViewLogo && t.logo_mode === "DRIVE" && t.logo_drive_url && (
                          <div><a href={t.logo_drive_url} target="_blank" rel="noreferrer noopener">open logo (Drive)</a></div>
                        )}
                      </>
                    ) : <span className="badge gray">NOT SUBMITTED</span>}
                  </td>

                  {cats.map((c) => {
                    const key = `${t.id}:${c.key}`;
                    const saved = t.scores[c.key];
                    if (!c.canScore)
                      return (
                        <td key={c.key}>
                          {saved != null ? <b>{saved}</b> : <span className="muted">-</span>}
                          {saved != null && t.by[c.key] && <div className="muted" style={{ fontSize: 16 }}>by {t.by[c.key]}</div>}
                        </td>
                      );
                    const blocked = c.key !== "DEMO" && !t.submitted_at;
                    const text = draft[key] ?? (saved == null ? "" : String(saved));
                    const f = fb[key];
                    return (
                      <td key={c.key}>
                        {blocked ? <span className="muted" style={{ fontSize: 17 }}>waiting for submission</span> : (
                          <form className="row" style={{ flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); void save(t, c, text); }}>
                            <input
                              className="input" style={{ width: 96, fontSize: 26, textAlign: "center" }} inputMode="decimal"
                              aria-label={`${c.label} marks for ${t.name}`} placeholder="-" value={text}
                              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                            />
                            <button className={`btn small ${key in draft ? "" : "ghost"}`} disabled={f === "saving"}>SAVE</button>
                          </form>
                        )}
                        {f === "saved" && <div className="ok" style={{ fontSize: 17 }}>Saved</div>}
                        {f && f !== "saved" && f !== "saving" && <div className="bad" style={{ fontSize: 17, maxWidth: 190 }}>{f}</div>}
                        {!f && saved != null && !(key in draft) && t.by[c.key] && <div className="muted" style={{ fontSize: 16 }}>by {t.by[c.key]}</div>}
                      </td>
                    );
                  })}
                  {data.seeAll && <td><b style={{ fontSize: 26 }}>{t.total ?? 0}</b></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
