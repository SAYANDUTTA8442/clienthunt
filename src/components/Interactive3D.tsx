"use client";

import { useEffect } from "react";

/**
 * Pointer-driven depth for the whole UI, with no dependencies and no per-component wiring:
 *  - any `.panel` tilts toward the cursor and shows a moving glare (add `no-tilt` to opt out);
 *  - `--px` / `--py` (-1..1) are set on <html> so CSS can parallax things like the landing title.
 * Only touches CSS variables inside one animation frame. Off for touch screens and reduced-motion users.
 */
export default function Interactive3D() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const root = document.documentElement;
    let cur: HTMLElement | null = null;
    let last: PointerEvent | null = null;
    let raf = 0;

    const release = (el: HTMLElement | null) => {
      if (!el) return;
      el.classList.remove("tilting");
      for (const k of ["--rx", "--ry", "--gx", "--gy"]) el.style.removeProperty(k);
    };

    const apply = () => {
      raf = 0;
      const e = last;
      if (!e) return;
      root.style.setProperty("--px", ((e.clientX / window.innerWidth - 0.5) * 2).toFixed(3));
      root.style.setProperty("--py", ((e.clientY / window.innerHeight - 0.5) * 2).toFixed(3));
      if (!cur) return;
      const r = cur.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      // Big panels tilt less so their edges never swing far; panels being typed in stay flat.
      const typing = cur.contains(document.activeElement) && document.activeElement !== cur
        && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "");
      const max = typing ? 0 : Math.max(1.2, Math.min(6, 1800 / Math.max(r.width, r.height)));
      cur.style.setProperty("--ry", `${((x - 0.5) * 2 * max).toFixed(2)}deg`);
      cur.style.setProperty("--rx", `${(-(y - 0.5) * 2 * max).toFixed(2)}deg`);
      cur.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
      cur.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
    };

    const onMove = (e: PointerEvent) => {
      last = e;
      const t = (e.target as Element | null)?.closest?.(".panel:not(.no-tilt)") as HTMLElement | null;
      if (t !== cur) {
        release(cur);
        cur = t;
        cur?.classList.add("tilting");
      }
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onLeave = () => { release(cur); cur = null; };

    window.addEventListener("pointermove", onMove, { passive: true });
    root.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      root.removeEventListener("mouseleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
      release(cur);
    };
  }, []);

  return null;
}
