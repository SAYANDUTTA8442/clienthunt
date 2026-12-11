import Link from "next/link";
import LogoutButton from "./LogoutButton";
import type { StaffUser } from "@/lib/auth";
import { ROLE_LABEL, can } from "@/lib/permissions";

/** Top bar for every staff page: who you are, and links to ONLY the pages your role may open. */
export default function StaffBar({ user, title }: { user: StaffUser; title: string }) {
  const links: [string, string, boolean][] = [
    ["/admin", "CONTROL ROOM", can(user.role, "event_admin")],
    ["/gate", "GATE", can(user.role, "checkin")],
    ["/evaluate", "EVALUATE", can(user.role, "evaluate")],
    ["/projector", "PROJECTOR", can(user.role, "event_admin")],
  ];
  return (
    <div className="nav">
      <span className="brand">XENITH 2.0 &middot; {title}</span>
      <div className="row">
        <span className="muted" style={{ fontSize: 18 }}>
          {user.name} <span className="badge gray">{ROLE_LABEL[user.role].toUpperCase()}</span>
        </span>
        {links.filter(([, , ok]) => ok).map(([href, label]) => (
          <Link key={href} href={href} className="btn ghost small" target={href === "/projector" ? "_blank" : undefined}>{label}</Link>
        ))}
        <Link href="/account" className="btn ghost small">MY ACCOUNT</Link>
        <LogoutButton staff />
      </div>
    </div>
  );
}
