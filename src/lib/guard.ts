import { NextResponse } from "next/server";
import { getStaff, type StaffUser } from "./auth";
import { can, type Perm } from "./permissions";

/**
 * API-route gate:  const me = await guard("event_admin"); if (me instanceof NextResponse) return me;
 *  - not signed in            -> 401
 *  - signed in, role not allowed -> 403
 */
export async function guard(perm: Perm): Promise<StaffUser | NextResponse> {
  const me = await getStaff();
  if (!me) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!can(me.role, perm)) return NextResponse.json({ error: "Your role can't do that" }, { status: 403 });
  return me;
}
