"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

// three.js is ~600 KB: load it after the page is interactive and only in the browser.
const VoxelScene = dynamic(() => import("./VoxelScene"), { ssr: false });

// Utility screens stay light: the gate phone runs the camera and the admin table refreshes often.
const SKIP = ["/gate", "/admin", "/evaluate"];

export default function SceneLoader() {
  const path = usePathname();
  if (SKIP.some((p) => path === p || path.startsWith(p + "/"))) return null;
  return <VoxelScene />;
}
