import { redirect } from "next/navigation";
import ProjectorView from "@/components/ProjectorView";
import { requirePerm } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ProjectorPage() {
  if (!(await requirePerm("event_admin"))) redirect("/staff");
  return <ProjectorView />;
}
