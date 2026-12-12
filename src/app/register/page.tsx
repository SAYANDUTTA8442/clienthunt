import { redirect } from "next/navigation";
import Link from "next/link";
import RegisterForm from "@/components/RegisterForm";
import { getTeam } from "@/lib/auth";
import { isOnspotOpen } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  if (await getTeam()) redirect("/dashboard");
  const open = await isOnspotOpen();
  return (
    <main className="wrap" style={{ maxWidth: 560 }}>
      <div className="nav"><Link href="/" className="brand">XENITH 2.0</Link></div>
      <div className="eyebrow">CLIENT HUNT</div>
      <h1 className="title">ON-SPOT REGISTRATION</h1>
      <div className="panel">
        {open ? (
          <RegisterForm />
        ) : (
          <>
            <p>On-spot registration is not open right now.</p>
            <p className="muted">Registered already? <Link href="/login">Team login</Link>. Otherwise ask the organisers at the desk.</p>
          </>
        )}
      </div>
    </main>
  );
}
