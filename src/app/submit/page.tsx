import Link from "next/link";
import { redirect } from "next/navigation";
import Countdown from "@/components/Countdown";
import SubmitForm from "@/components/SubmitForm";
import { getTeam } from "@/lib/auth";
import { q1 } from "@/lib/db";
import { getWindow } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function SubmitPage() {
  const team = await getTeam();
  if (!team) redirect("/login?next=/submit");
  const win = await getWindow();

  const row = await q1<{ project_url: string | null; logo_mode: "UPLOAD" | "DRIVE" | null; logo_drive_url: string | null; logo_path: string | null }>(
    "SELECT project_url, logo_mode, logo_drive_url, logo_path FROM submissions WHERE team_id=$1",
    [team.id],
  );

  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <div className="nav">
        <Link href="/dashboard" className="brand">&larr; DASHBOARD</Link>
        <span className="badge gray">{team.code}</span>
      </div>
      <div className="eyebrow">CLIENT HUNT</div>
      <h1 className="title">SUBMIT</h1>

      {win.state === "NOT_OPEN" && (
        <div className="panel">
          <h2>PORTAL OPENS SOON</h2>
          {win.opens ? (
            <Countdown targetIso={win.opens.toISOString()} serverNowIso={win.now.toISOString()} />
          ) : (
            <p className="muted">The opening time hasn&apos;t been announced yet.</p>
          )}
          {win.opens && (
            <p className="muted" style={{ textAlign: "center" }}>
              This page opens automatically at {win.opens.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })} IST.
            </p>
          )}
        </div>
      )}

      {win.state === "CLOSED" && (
        <div className="panel"><h2 className="bad">SUBMISSIONS CLOSED</h2><p>The portal is no longer accepting submissions.</p></div>
      )}

      {win.state === "OPEN" && (
        <div className="panel">
          {win.closes && (
            <>
              <p className="muted" style={{ textAlign: "center" }}>Closes in</p>
              <Countdown targetIso={win.closes.toISOString()} serverNowIso={win.now.toISOString()} />
            </>
          )}
          <SubmitForm
            existing={
              row
                ? {
                    projectUrl: row.project_url ?? "",
                    logoMode: row.logo_mode ?? "UPLOAD",
                    driveUrl: row.logo_drive_url ?? "",
                    hasUpload: row.logo_mode === "UPLOAD" && !!row.logo_path,
                    teamId: team.id,
                  }
                : null
            }
          />
        </div>
      )}
    </main>
  );
}
