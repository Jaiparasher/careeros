import * as React from "react";
import { redirect } from "next/navigation";
import { getRequestProfile, getRequestUser } from "@/lib/supabase/server";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";

async function AppHeader({ userEmail }: { userEmail?: string }) {
  const profile = await getRequestProfile();
  return <Header userEmail={userEmail} displayName={profile?.display_name} />;
}

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = await getRequestUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-screen bg-neutral-950 text-neutral-100 font-sans">
      {/* Desktop Sidebar */}
      <Sidebar className="hidden md:flex min-h-screen sticky top-0" />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <React.Suspense fallback={<Header userEmail={user.email} />}>
          <AppHeader userEmail={user.email} />
        </React.Suspense>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
