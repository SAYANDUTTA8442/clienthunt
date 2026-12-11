"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Member = { id: string; name: string; isLeader: boolean };
type Result =
  | { kind: "ok"; team: string; code: string; present: number; registered: number; absent: string[] }
  | { kind: "used"; team: string; code: string; at: string }
  | { kind: "invalid" }
  | { kind: "error"; message: string };

const SCANNER_ID = "qr-reader";

export default function GateScanner() {
  const [result, setResult] = useState<Result | null>(null);
  const [manual, setManual] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [count, setCount] = useState(0);
  // Set while a team is waiting for the volunteer to tick who actually arrived; camera repeats are ignored meanwhile.
  const [choose, setChoose] = useState<{ token: string; team: string; code: string; members: Member[] } | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const chooseRef = useRef(false);
  const busyRef = useRef(false);
  const lastRef = useRef<{ token: string; at: number }>({ token: "", at: 0 });

  const submit = useCallback(async (token: string) => {
    // Camera fires many times per second for one QR; ignore repeats and overlapping calls.
    const now = Date.now();
    if (busyRef.current || chooseRef.current || (token === lastRef.current.token && now - lastRef.current.at < 4000)) return;
    busyRef.current = true;
    lastRef.current = { token, at: now };
    try {
      const res = await fetch("/api/gate/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, action: "lookup" }),
      });
      if (res.status === 401) {
        window.location.href = "/staff";
        return;
      }
      const d = await res.json();
      if (d.ok) {
        // Everyone starts ticked: the common case is a full team, so it is one tap to check them in.
        chooseRef.current = true;
        setChoose({ token, team: d.team.name, code: d.team.code, members: d.members });
        setTicked(new Set(d.members.map((m: Member) => m.id)));
        setResult(null);
        navigator.vibrate?.(60);
      } else if (d.reason === "ALREADY_USED") {
        setResult({ kind: "used", team: d.team.name, code: d.team.code, at: d.at });
        navigator.vibrate?.([200, 100, 200]);
      } else {
        setResult({ kind: "invalid" });
        navigator.vibrate?.([200, 100, 200]);
      }
    } catch {
      setResult({ kind: "error", message: "Network error - scan again." });
      lastRef.current = { token: "", at: 0 };
    } finally {
      busyRef.current = false;
    }
  }, []);

  const cancel = () => {
    chooseRef.current = false;
    setChoose(null);
    lastRef.current = { token: "", at: 0 };
  };

  async function confirm() {
    if (!choose || saving || ticked.size === 0) return;
    setSaving(true);
    try {
      const res = await fetch("/api/gate/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: choose.token, present: [...ticked] }),
      });
      if (res.status === 401) {
        window.location.href = "/staff";
        return;
      }
      const d = await res.json();
      if (d.ok) {
        setResult({ kind: "ok", team: d.team.name, code: d.team.code, present: d.present, registered: d.registered, absent: d.absent });
        setCount((c) => c + 1);
        navigator.vibrate?.(120);
        cancel();
      } else if (d.reason === "ALREADY_USED") {
        // Another gate got there first.
        setResult({ kind: "used", team: choose.team, code: choose.code, at: d.at });
        navigator.vibrate?.([200, 100, 200]);
        cancel();
      } else {
        setResult({ kind: "error", message: "Could not check in - scan the QR again." });
        cancel();
      }
    } catch {
      setResult({ kind: "error", message: "Network error - tap CHECK IN again." });
    } finally {
      setSaving(false);
    }
  }

  const toggle = (id: string) =>
    setTicked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  useEffect(() => {
    let scanner: import("html5-qrcode").Html5Qrcode | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        scanner = new Html5Qrcode(SCANNER_ID, { verbose: false });
        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (text) => void submit(text),
          () => {},
        );
      } catch (e) {
        setCameraError(
          "Camera unavailable (browsers only allow it on https or localhost). Use the manual box below, or open this page via the HTTPS tunnel.",
        );
        console.warn(e);
      }
    })();
    return () => {
      cancelled = true;
      scanner?.stop().then(() => scanner?.clear()).catch(() => {});
    };
  }, [submit]);

  const tone = result?.kind === "ok" ? "flash-ok" : result ? "flash-bad" : "";

  return (
    <>
      <div className="panel dark">
        <div id={SCANNER_ID} className="scanner" />
        {cameraError && <div className="msg info">{cameraError}</div>}
      </div>

      {choose && (
        <div className="panel" style={{ borderColor: "#58f07c" }}>
          <h2>{choose.team}</h2>
          <p className="muted" style={{ marginTop: -8 }}>{choose.code} &middot; tick everyone who is here now</p>
          <div style={{ display: "grid", gap: 10 }}>
            {choose.members.map((m) => (
              <label key={m.id} style={{ display: "flex", alignItems: "center", gap: 14, margin: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 26, color: ticked.has(m.id) ? "var(--ice-2)" : "var(--muted)" }}>
                <input type="checkbox" checked={ticked.has(m.id)} onChange={() => toggle(m.id)} style={{ width: 28, height: 28 }} />
                <span>{m.name}{m.isLeader && <span className="badge gray" style={{ marginLeft: 10 }}>LEADER</span>}</span>
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: 18 }}>
            <button className="btn" disabled={saving || ticked.size === 0} onClick={() => void confirm()}>
              {saving ? "SAVING..." : `CHECK IN ${ticked.size} OF ${choose.members.length}`}
            </button>
            <button className="btn ghost" disabled={saving} onClick={cancel}>CANCEL</button>
          </div>
          {ticked.size === 0 && <p className="hint">Tick at least one person, or cancel.</p>}
          <p className="hint">The team&apos;s login email still goes to the team leader.</p>
        </div>
      )}

      <div className={`panel ${tone}`} aria-live="assertive" style={{ textAlign: "center", minHeight: 150 }}>
        {!result && <p className="muted">Point the camera at a team&apos;s QR code.</p>}
        {result?.kind === "ok" && (
          <>
            <h2 className="ok">CHECKED IN</h2>
            <p style={{ fontSize: 30, margin: "6px 0" }}>{result.team}</p>
            <p style={{ fontSize: 24, margin: "4px 0" }}>{result.present} of {result.registered} members present</p>
            {result.absent.length > 0 && <p className="warn" style={{ margin: "4px 0" }}>Not here: {result.absent.join(", ")}</p>}
            <p className="muted">{result.code} &middot; login email is on its way</p>
          </>
        )}
        {result?.kind === "used" && (
          <>
            <h2 className="bad">ALREADY USED</h2>
            <p style={{ fontSize: 30, margin: "6px 0" }}>{result.team} ({result.code})</p>
            <p className="muted">Checked in at {new Date(result.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })}. Do not let a second group in with this QR.</p>
          </>
        )}
        {result?.kind === "invalid" && (
          <>
            <h2 className="bad">INVALID QR</h2>
            <p className="muted">Not a Client Hunt pass. Ask them to check the email they were sent.</p>
          </>
        )}
        {result?.kind === "error" && <h2 className="bad">{result.message}</h2>}
      </div>

      <div className="panel">
        <h3>MANUAL ENTRY</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) void submit(manual.trim());
            setManual("");
          }}
        >
          <input className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Paste QR text or use a USB scanner" autoComplete="off" autoFocus />
          <div style={{ marginTop: 12 }}><button className="btn small">CHECK IN</button></div>
        </form>
        <p className="muted">Checked in on this device: {count}</p>
      </div>
    </>
  );
}
