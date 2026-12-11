import { redirect } from "next/navigation";
import AccountForm from "@/components/AccountForm";
import StaffBar from "@/components/StaffBar";
import { getStaff } from "@/lib/auth";
import { ROLE_BLURB, ROLE_LABEL } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const me = await getStaff();
  if (!me) redirect("/staff");
  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <StaffBar user={me} title="MY ACCOUNT" />
      <div className="panel">
        <h2>{me.name}</h2>
        <p style={{ margin: "0 0 6px" }}>Username: <b>{me.username}</b></p>
        <p className="muted" style={{ margin: 0 }}>{ROLE_LABEL[me.role]} &mdash; {ROLE_BLURB[me.role]}</p>
      </div>
      <AccountForm />
    </main>
  );
}
