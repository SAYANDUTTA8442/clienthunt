"use client";

import { useEffect, useRef, useState } from "react";
import FlipTime from "./FlipTime";
import { computePhase, nextCountdown, type Phase, type ScreenOverride } from "@/lib/schedule";

type Entry = { name: string; submittedAt: string | null };
type State = {
  phase: Phase;
  screen: ScreenOverride;
  briefTitle: string;
  problemUrl: string | null;
  problemQrSvg: string | null;
  portalUrl: string;
  qrSvg: string;
  now: string;
  revealAt: string | null;
  opensAt: string | null;
  closesAt: string | null;
  counts: { total: number; checked_in: number; submitted: number };
  leaderboard: Entry[];
};

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const hhmm = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const asDate = (iso: string | null) => (iso ? new Date(iso) : null);

/** Scrolls slowly top -> bottom, pauses, jumps back. Does nothing when everything already fits. */
function useAutoScroll(ref: React.RefObject<HTMLDivElement | null>, dep: unknown) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let pauseUntil = Date.now() + 3000;
    const id = setInterval(() => {
      if (el.scrollHeight <= el.clientHeight + 2) return;
      if (Date.now() < pauseUntil) return;
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (atEnd) {
        pauseUntil = Date.now() + 3000;
        el.scrollTop = 0;
        return;
      }
      el.scrollTop += 1;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) pauseUntil = Date.now() + 3000;
    }, 35);
    return () => clearInterval(id);
  }, [ref, dep]);
}

/** Full-screen display for the venue projector. Admin-only; polls the server every 4s. */
export default function ProjectorView() {
  const [st, setSt] = useState<State | null>(null);
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useAutoScroll(listRef, st ? (st.screen === "AUTO" ? st.phase : st.screen) : null);

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const r = await fetch("/api/projector/state", { cache: "no-store" });
        if (r.status === 401) return void (window.location.href = "/staff");
        const d: State = await r.json();
        if (alive) {
          setSt(d);
          setOffset(new Date(d.now).getTime() - Date.now());
        }
      } catch { /* keep showing the last good state */ }
    }
    void poll();
    const a = setInterval(poll, 4000);
    const b = setInterval(() => setTick((t) => t + 1), 500);
    return () => { alive = false; clearInterval(a); clearInterval(b); };
  }, []);

  if (!st) return <div className="stage"><p className="muted">Loading...</p></div>;
  void tick;
  const now = Date.now() + offset;
  const reveal = asDate(st.revealAt), opens = asDate(st.opensAt), closes = asDate(st.closesAt);

  // Phase is recomputed here every half second from the server-synced clock, so a screen changes at the exact
  // second without waiting for the next poll. The owner can pin a screen from the control room.
  const phase: Phase = st.screen !== "AUTO" ? st.screen : computePhase(now, reveal, opens, closes);
  const next = nextCountdown(phase, reveal, opens, closes);
  const left = next ? next.target.getTime() - now : null;
  const countdown = next && left !== null && left > 0 ? (
    <>
      <div className="muted" style={{ fontSize: "clamp(18px, 1.8vw, 28px)" }}>{next.label}</div>
      <div className="countdown" style={{ fontSize: "clamp(30px, 4vw, 76px)" }}><FlipTime value={fmt(left)} /></div>
    </>
  ) : null;

  // ---- 1. PRE-EVENT: problem statement release countdown ----
  if (phase === "PRE_EVENT") {
    return (
      <div className="stage">
        <div className="eyebrow" style={{ fontSize: 16 }}>XENITH 2.0 &middot; CLIENT HUNT</div>
        <h1 className="title3d" style={{ fontSize: "clamp(26px, 4.6vw, 72px)", margin: "10px 0 34px", lineHeight: 1.4 }}>GET READY</h1>
        {next ? (
          <>
            <div className="muted" style={{ fontSize: "clamp(20px, 2.4vw, 38px)" }}>{next.label}</div>
            <div className="countdown" style={{ fontSize: "clamp(44px, 10vw, 170px)", margin: "10px 0" }}><FlipTime value={fmt(Math.max(0, left ?? 0))} /></div>
            <div className="muted" style={{ fontSize: "clamp(18px, 1.8vw, 28px)" }}>at {hhmm(next.target.toISOString())} IST</div>
          </>
        ) : (
          <div className="muted" style={{ fontSize: "clamp(22px, 2.6vw, 40px)" }}>The problem statement will be released shortly.</div>
        )}
        <div className="muted" style={{ marginTop: 36, fontSize: "clamp(18px, 1.8vw, 28px)" }}>
          <span className="ok pixel">{st.counts.checked_in}</span> / {st.counts.total} TEAMS CHECKED IN
        </div>
      </div>
    );
  }

  // ---- 2. PROBLEM STATEMENT: QR straight to the owner's PDF link ----
  if (phase === "PROBLEM") {
    return (
      <div className="stage">
        <div className="eyebrow" style={{ fontSize: 16 }}>XENITH 2.0 &middot; CLIENT HUNT</div>
        <h1 className="title3d" style={{ fontSize: "clamp(20px, 3.2vw, 52px)", margin: "6px 0 26px", lineHeight: 1.4 }}>
          {st.briefTitle.toUpperCase()}
        </h1>
        <div className="proj-problem">
          {st.problemQrSvg ? (
            <div className="qrbox md" dangerouslySetInnerHTML={{ __html: st.problemQrSvg }} />
          ) : (
            <div className="panel dark" style={{ padding: 40 }}>
              <p className="muted" style={{ fontSize: 28, margin: 0 }}>The problem statement link will appear here.</p>
            </div>
          )}
          <div style={{ textAlign: "left", minWidth: 0 }}>
            <div className="pixel" style={{ fontSize: "clamp(14px, 1.6vw, 26px)", lineHeight: 1.6, marginBottom: 14 }}>
              SCAN TO GET THE PROBLEM STATEMENT (PDF)
            </div>
            {st.problemUrl && (
              <p style={{ fontSize: "clamp(16px, 1.6vw, 26px)", margin: "0 0 30px", wordBreak: "break-all" }}>{st.problemUrl}</p>
            )}
            {countdown ?? <div className="ok pixel" style={{ fontSize: 18 }}>SUBMISSIONS WILL OPEN SHORTLY</div>}
            {opens && <div className="muted" style={{ fontSize: "clamp(16px, 1.5vw, 24px)", marginTop: 6 }}>at {hhmm(opens.toISOString())} IST</div>}
          </div>
        </div>
      </div>
    );
  }

  // ---- 3. SUBMISSION WINDOW (and 4. CLOSED): submit QR on the left, leaderboard on the right ----
  let rank = 0;
  const { leaderboard: board } = st;
  const closed = phase === "CLOSED";

  return (
    <div className="proj-split">
      <section className="proj-left">
       <div className="panel dark proj-card">
        <div className="eyebrow" style={{ fontSize: 13 }}>XENITH 2.0 &middot; CLIENT HUNT</div>
        {closed ? (
          <>
            <h1 className="title3d bad" style={{ fontSize: "clamp(18px, 2.4vw, 38px)", margin: "10px 0 18px", lineHeight: 1.5 }}>PORTAL CLOSED</h1>
            <p style={{ fontSize: "clamp(18px, 1.8vw, 28px)", margin: "6px 0" }}>No more submissions are accepted.</p>
            <p className="muted" style={{ fontSize: 20 }}>
              <span className="ok pixel">{st.counts.submitted}</span> of {st.counts.checked_in} teams submitted
            </p>
          </>
        ) : (
          <>
            <h1 className="title3d" style={{ fontSize: "clamp(18px, 2.4vw, 38px)", margin: "0 0 18px", lineHeight: 1.5 }}>SUBMIT HERE</h1>
            <div className="qrbox sm" dangerouslySetInnerHTML={{ __html: st.qrSvg }} />
            <p style={{ fontSize: "clamp(18px, 1.8vw, 28px)", margin: "14px 0 4px", wordBreak: "break-all" }}>{st.portalUrl}</p>
            <p className="muted" style={{ margin: "0 0 18px", fontSize: 20 }}>Log in with your team code to submit</p>
            {countdown ?? <div className="ok pixel" style={{ fontSize: 18 }}>SUBMISSIONS ARE OPEN</div>}
          </>
        )}
       </div>
      </section>

      <section className="proj-right">
        <div className="proj-head">
          <h2 style={{ margin: 0, fontSize: "clamp(14px, 1.6vw, 24px)" }}>LEADERBOARD</h2>
          <span className="pixel" style={{ fontSize: "clamp(12px, 1.3vw, 20px)" }}>
            <span className="ok">{st.counts.submitted}</span> / {st.counts.checked_in} SUBMITTED
          </span>
        </div>
        <div className="proj-cols pixel"><span>#</span><span>TEAM</span><span>STATUS</span></div>
        <div className="proj-list" ref={listRef}>
          {board.length === 0 && <p className="muted" style={{ padding: 18 }}>Teams will appear here as they check in.</p>}
          {board.map((e, i) => {
            const done = !!e.submittedAt;
            if (done) rank++;
            return (
              <div key={`${e.name}-${i}`} className={`proj-row ${done ? "done" : ""}`}>
                <span className="pixel proj-rank">{done ? rank : "-"}</span>
                <span className="proj-name">{e.name}</span>
                {done ? (
                  <span className="badge green">SUBMITTED &middot; {clock(e.submittedAt!)}</span>
                ) : (
                  <span className="badge gray">NOT SUBMITTED</span>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
