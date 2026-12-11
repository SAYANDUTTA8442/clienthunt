import Link from "next/link";

export default function Home() {
  // Title on top, call-to-action at the bottom: the middle stays clear for the floating diamond block.
  return (
    <main className="stage landing">
      <header>
        <div className="eyebrow">XENITH 2.0 &middot; DEC 10-29, 2026 &middot; IIT PATNA</div>
        <h1 className="title3d" style={{ fontSize: "clamp(28px, 8vw, 64px)", margin: 0 }}>CLIENT HUNT</h1>
      </header>

      <section className="panel dark landing-cta">
        <p style={{ margin: "0 0 18px", fontSize: 26 }}>
          Step through the icy portal. A live client brief, a ticking clock and a build that has to ship.
        </p>
        <Link className="btn" href="/login">ENTER PORTAL</Link>
        <p className="muted" style={{ margin: "22px 0 0", fontSize: 19 }}>
          Teams get their login by email after gate check-in. &nbsp;&middot;&nbsp;
          <Link href="/staff" className="muted">staff</Link>
        </p>
      </section>
    </main>
  );
}
