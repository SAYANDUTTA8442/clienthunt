"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="wrap" style={{ maxWidth: 560 }}>
      <div className="eyebrow">CLIENT HUNT</div>
      <h1 className="title">SOMETHING WENT WRONG</h1>
      <div className="panel">
        <p>The page could not be loaded. This is on our side, not yours - please try again in a moment.</p>
        {error.digest && <p className="muted">Reference: {error.digest}</p>}
        <p style={{ marginTop: 14 }}><button className="btn" onClick={reset}>TRY AGAIN</button></p>
      </div>
    </main>
  );
}
