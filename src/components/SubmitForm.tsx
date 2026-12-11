"use client";

import { useState } from "react";

type Existing = {
  projectUrl: string;
  logoMode: "UPLOAD" | "DRIVE";
  driveUrl: string;
  hasUpload: boolean;
  teamId: string;
} | null;

export default function SubmitForm({ existing }: { existing: Existing }) {
  const [mode, setMode] = useState<"UPLOAD" | "DRIVE">(existing?.logoMode ?? "UPLOAD");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<null | { unverified: boolean }>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone(null);
    const fd = new FormData(e.currentTarget);
    fd.set("logoMode", mode);
    try {
      const res = await fetch("/api/submit", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setDone({ unverified: data.projectCheck === "UNVERIFIED" });
      else {
        setError(data.error ?? "Submission failed.");
        if (res.status === 401) setTimeout(() => (window.location.href = "/login"), 1500);
        if (res.status === 403) setTimeout(() => window.location.reload(), 1500);
      }
    } catch {
      setError("Network problem - check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit}>
      <label htmlFor="projectUrl">WEBSITE OR GITHUB LINK</label>
      <input
        id="projectUrl" name="projectUrl" type="url" className="input" required
        placeholder="https://github.com/your-team/project"
        defaultValue={existing?.projectUrl ?? ""}
      />
      <div className="hint">Public link only. GitHub repositories must not be private.</div>

      <label>LOGO</label>
      <div className="row" role="radiogroup" aria-label="Logo source">
        <button type="button" className={`btn small ${mode === "UPLOAD" ? "" : "ghost"}`} onClick={() => setMode("UPLOAD")}>
          UPLOAD IMAGE
        </button>
        <button type="button" className={`btn small ${mode === "DRIVE" ? "" : "ghost"}`} onClick={() => setMode("DRIVE")}>
          GOOGLE DRIVE LINK
        </button>
      </div>

      {mode === "UPLOAD" ? (
        <div style={{ marginTop: 14 }}>
          <input name="logoFile" type="file" accept="image/png,image/jpeg,image/gif,image/webp" />
          <div className="hint">
            PNG, JPG, GIF or WebP, up to 4 MB.
            {existing?.hasUpload && " You already uploaded one - leave this empty to keep it."}
          </div>
          {existing?.hasUpload && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/logo/${existing.teamId}?t=${Date.now()}`} alt="Current logo" width={96} height={96}
              style={{ background: "#fff", padding: 4, border: "4px solid #000", marginTop: 10, objectFit: "contain" }} />
          )}
        </div>
      ) : (
        <div style={{ marginTop: 14 }}>
          <input
            name="driveUrl" type="url" className="input" required
            placeholder="https://drive.google.com/file/d/.../view"
            defaultValue={existing?.driveUrl ?? ""}
          />
          <div className="hint">
            Link to the image file (not a folder). Set sharing to &quot;Anyone with the link&quot; - we check it when you submit.
          </div>
        </div>
      )}

      {error && <div className="msg error" role="alert">{error}</div>}
      {done && (
        <div className="msg success" role="status">
          Submitted! You can re-submit until the portal closes.
          {done.unverified && (
            <div className="warn">Heads up: we couldn&apos;t open your project link from here. Double-check that it is public.</div>
          )}
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        <button className="btn" disabled={busy}>{busy ? "CHECKING..." : existing ? "UPDATE SUBMISSION" : "SUBMIT"}</button>
      </div>
    </form>
  );
}
