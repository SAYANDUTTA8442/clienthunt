import Link from "next/link";
import { redirect } from "next/navigation";
import Countdown from "@/components/Countdown";
import LogoutButton from "@/components/LogoutButton";
import { getTeam } from "@/lib/auth";
import { q, q1 } from "@/lib/db";
import { getBrief, getSchedule, getWindow } from "@/lib/settings";

export const dynamic = "force-dynamic";

const fmtTime = (d: Date) =>
  d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

export default async function Dashboard() {
  const team = await getTeam();
  if (!team) redirect("/login");

  const [members, brief, win, sch, sub] = await Promise.all([
    q<{ name: string; email: string; is_leader: boolean }>(
      "SELECT name, email, is_leader FROM members WHERE team_id=$1 ORDER BY is_leader DESC, name",
      [team.id],
    ),
    getBrief(),
    getWindow(),
    getSchedule(),
    q1<{ updated_at: Date }>("SELECT updated_at FROM submissions WHERE team_id=$1", [team.id]),
  ]);

  return (
    <main className="wrap">
      <div className="nav">
        <span className="brand">XENITH 2.0 &middot; CLIENT HUNT</span>
        <LogoutButton />
      </div>

      <div className="eyebrow">TEAM {team.code}</div>
      <h1 className="title">{team.name}</h1>

      <div className="grid2">
        <section className="panel">
          <h2>SUBMISSION PORTAL</h2>
          {win.state === "NOT_OPEN" && win.opens && (
            <>
              <p className="muted">Opens at {fmtTime(win.opens)} IST in</p>
              <Countdown targetIso={win.opens.toISOString()} serverNowIso={win.now.toISOString()} />
            </>
          )}
          {win.state === "NOT_OPEN" && !win.opens && <p className="muted">The opening time hasn&apos;t been announced yet.</p>}
          {win.state === "OPEN" && (
            <>
              <p className="ok">Submissions are OPEN.</p>
              {win.closes && (
                <>
                  <p className="muted">Closes at {fmtTime(win.closes)} IST</p>
                  <Countdown targetIso={win.closes.toISOString()} serverNowIso={win.now.toISOString()} />
                </>
              )}
              <p style={{ marginTop: 16 }}>
                <Link className="btn" href="/submit">{sub ? "UPDATE SUBMISSION" : "SUBMIT NOW"}</Link>
              </p>
            </>
          )}
          {win.state === "CLOSED" && <p className="bad">Submissions are closed.</p>}
          {sub && <p className="ok" style={{ marginTop: 12 }}>Submitted {fmtTime(sub.updated_at)}</p>}
        </section>

        <section className="panel">
          <h2>YOUR TEAM</h2>
          {members.map((m) => (
            <p key={m.email} style={{ margin: "6px 0" }}>
              {m.name} {m.is_leader && <span className="badge gray">LEADER</span>}
              <br /><span className="muted">{m.email}</span>
            </p>
          ))}
        </section>
      </div>

      <section className="panel">
        <h2>{brief.title.toUpperCase()}</h2>
        {/* The link is only put in the page once the owner's release time has passed (server clock). */}
        {sch.phase === "PRE_EVENT" ? (
          <>
            <p className="muted">
              {sch.reveal ? `The problem statement will be released at ${fmtTime(sch.reveal)} IST in` : "The problem statement hasn't been released yet. Stay tuned."}
            </p>
            {sch.reveal && <Countdown targetIso={sch.reveal.toISOString()} serverNowIso={sch.now.toISOString()} />}
          </>
        ) : brief.url ? (
          <>
            <p className="muted">Read it carefully, then build and submit before the portal closes.</p>
            <p style={{ marginTop: 14 }}>
              <a className="btn" href={brief.url} target="_blank" rel="noreferrer noopener">OPEN PROBLEM STATEMENT (PDF)</a>
            </p>
          </>
        ) : (
          <p className="muted">The problem statement link is coming up here any moment - refresh in a bit.</p>
        )}
      </section>
    </main>
  );
}
