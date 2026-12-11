"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import FlipTime from "./FlipTime";

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(h)}:${p(m)}:${p(sec)}`;
}

/**
 * Counts down to `targetIso` using the SERVER's clock (serverNowIso) so a team laptop with a wrong
 * clock still sees the right time. When it reaches zero it refreshes the page; the server decides
 * whether the portal is actually open.
 */
export default function Countdown({
  targetIso,
  serverNowIso,
  refreshOnZero = true,
}: {
  targetIso: string;
  serverNowIso: string;
  refreshOnZero?: boolean;
}) {
  const router = useRouter();
  const [offset] = useState(() => new Date(serverNowIso).getTime() - Date.now());
  const [left, setLeft] = useState(() => new Date(targetIso).getTime() - new Date(serverNowIso).getTime());

  useEffect(() => {
    const target = new Date(targetIso).getTime();
    const id = setInterval(() => {
      const remaining = target - (Date.now() + offset);
      setLeft(remaining);
      if (remaining <= 0) {
        clearInterval(id);
        // 0.8-3.3 s of random delay: 200 teams reaching zero together must not hit the server in the same instant.
        if (refreshOnZero) setTimeout(() => router.refresh(), 800 + Math.random() * 2500);
      }
    }, 250);
    return () => clearInterval(id);
  }, [targetIso, offset, refreshOnZero, router]);

  return <div className="countdown" aria-live="off"><FlipTime value={fmt(left)} /></div>;
}
