import { redirect } from "next/navigation";
import { getRequestProfile, getRequestUser } from "@/lib/supabase/server";
import { getSeedProfileDefaults } from "@/features/profile/service";
import { OnboardingForm } from "./onboarding-form";

export default async function OnboardingPage() {
  const [{ user }, existingProfile] = await Promise.all([
    getRequestUser(),
    getRequestProfile(),
  ]);

  if (!user) {
    redirect("/login");
  }

  if (existingProfile) {
    redirect("/dashboard");
  }

  const initialDefaults = getSeedProfileDefaults();

  return (
    <div className="max-w-3xl mx-auto py-6 space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight text-neutral-100">
          Welcome to CareerOS
        </h1>
        <p className="text-neutral-400">
          Review your baseline profile and learning history before setting up your daily preparation dashboard.
        </p>
      </div>

      <OnboardingForm initialDefaults={initialDefaults} />
    </div>
  );
}
