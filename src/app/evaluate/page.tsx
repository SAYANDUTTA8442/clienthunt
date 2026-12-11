import { redirect } from "next/navigation";
import EvaluatePanel from "@/components/EvaluatePanel";
import StaffBar from "@/components/StaffBar";
import { getStaff } from "@/lib/auth";
import { can, homePath } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function EvaluatePage() {
  const me = await getStaff();
  if (!me) redirect("/staff");
  if (!can(me.role, "evaluate")) redirect(homePath(me.role)); // wrong page for this role: send them to their own
  return (
    <main className="wrap wide">
      <StaffBar user={me} title="EVALUATION" />
      <EvaluatePanel />
    </main>
  );
}
