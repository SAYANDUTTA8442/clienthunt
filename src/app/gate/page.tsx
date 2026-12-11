import { redirect } from "next/navigation";
import GateScanner from "@/components/GateScanner";
import StaffBar from "@/components/StaffBar";
import { getStaff } from "@/lib/auth";
import { can, homePath } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function GatePage() {
  const me = await getStaff();
  if (!me) redirect("/staff");
  if (!can(me.role, "checkin")) redirect(homePath(me.role)); // wrong page for this role: send them to their own // e.g. an evaluator typing /gate
  return (
    <main className="wrap" style={{ maxWidth: 560 }}>
      <StaffBar user={me} title="GATE" />
      <GateScanner />
    </main>
  );
}
