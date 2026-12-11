"use client";

// Last-resort page if the root layout itself fails. Must bring its own <html>/<body>.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ background: "#050d18", color: "#d8fbff", fontFamily: "monospace", padding: 24 }}>
        <h1>Something went wrong</h1>
        <p>Please try again in a moment.{error.digest ? ` (Reference: ${error.digest})` : ""}</p>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
