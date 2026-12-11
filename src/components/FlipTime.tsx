/** HH:MM:SS as chunky 3D tiles. A tile re-mounts (and flips in) only when its own digit changes. */
export default function FlipTime({ value }: { value: string }) {
  return (
    <span className="flip" role="timer" aria-label={value}>
      {[...value].map((ch, i) =>
        ch === ":" ? (
          <i key={i} className="flip-sep" aria-hidden="true">:</i>
        ) : (
          <b key={`${i}-${ch}`} className="flip-d" aria-hidden="true">{ch}</b>
        ),
      )}
    </span>
  );
}
