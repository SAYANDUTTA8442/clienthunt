import type { Metadata, Viewport } from "next";
import "@fontsource/press-start-2p/400.css";
import "@fontsource/vt323/400.css";
import "./globals.css";
import SceneLoader from "@/components/SceneLoader";
import Interactive3D from "@/components/Interactive3D";

export const metadata: Metadata = {
  title: "Client Hunt | XENITH 2.0",
  description: "Client Hunt portal for XENITH 2.0 - IIT Patna",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#050d18", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SceneLoader />
        <Interactive3D />
        {children}
      </body>
    </html>
  );
}
