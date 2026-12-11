import { redirect } from "next/navigation";
import AdminPanel from "@/components/AdminPanel";
import StaffBar from "@/components/StaffBar";
import { getStaff } from "@/lib/auth";
import { can, homePath } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const me = await getStaff();
  if (!me) redirect("/staff");
  if (!can(me.role, "event_admin")) redirect(homePath(me.role)); // wrong page for this role: send them to their own
  return (
    <main className="wrap wide">
      <StaffBar user={me} title="CONTROL ROOM" />
      <AdminPanel canManageUsers={can(me.role, "manage_users")} />
    </main>
  );
}
