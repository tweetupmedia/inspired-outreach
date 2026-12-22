import type { Metadata } from "next";
import "./globals.css";
import Sidebar from "@/components/Sidebar";
import AgentPanel from "@/components/AgentPanel";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Inspired Outreach", description: "Agency outreach platform" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const accounts = await db.account.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "desc" }, take: 50 });
  return (
    <html lang="en" className="dark">
      <body className="h-screen bg-neutral-900 text-neutral-100 antialiased">
        <div className="flex h-full">
          <Sidebar />
          <main className="flex-1 overflow-y-auto p-6">{children}</main>
          <AgentPanel accounts={accounts} />
        </div>
      </body>
    </html>
  );
}
