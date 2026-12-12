import { redirect } from "next/navigation";
import Link from "next/link";
import LoginForm from "@/components/LoginForm";
import { getTeam } from "@/lib/auth";
import { teamLoginMode } from "@/lib/teamlogin";
import { isOnspotOpen } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getTeam()) redirect("/dashboard");
  const onspot = await isOnspotOpen().catch(() => false);
  return (
    <main className="wrap" style={{ maxWidth: 520 }}>
      <div className="nav"><Link href="/" className="brand">XENITH 2.0</Link></div>
      <div className="eyebrow">CLIENT HUNT</div>
      <h1 className="title">TEAM LOGIN</h1>
      <div className="panel">
        <LoginForm mode={teamLoginMode()} />
      </div>
      {onspot && <p className="muted" style={{ marginTop: 18 }}>Not registered yet? <Link href="/register">Register on the spot</Link>.</p>}
    </main>
  );
}
