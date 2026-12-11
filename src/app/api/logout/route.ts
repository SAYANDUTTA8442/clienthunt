import { NextResponse } from "next/server";
import { endTeamSession, getTeam } from "@/lib/auth";
import { logActivity, teamActor } from "@/lib/activity";

export async function POST(req: Request) {
  const team = await getTeam();
  await endTeamSession();
  if (team) await logActivity(teamActor(team), "TEAM_LOGOUT", {}, req);
  return NextResponse.json({ ok: true });
}
