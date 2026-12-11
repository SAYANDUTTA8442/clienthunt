import { redirect } from "next/navigation";
import Link from "next/link";
import LoginForm from "@/components/LoginForm";
import { getTeam } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getTeam()) redirect("/dashboard");
  return (
    <main className="wrap" style={{ maxWidth: 520 }}>
      <div className="nav"><Link href="/" className="brand">XENITH 2.0</Link></div>
      <div className="eyebrow">CLIENT HUNT</div>
      <h1 className="title">TEAM LOGIN</h1>
      <div className="panel">
        <LoginForm />
      </div>
    </main>
  );
}
