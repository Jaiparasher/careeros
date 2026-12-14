import { redirect } from "next/navigation";
import { getRequestProfile, getRequestUser } from "@/lib/supabase/server";
import { getActivePlan } from "@/features/planner/service";
import { SprintPreview } from "../components/sprint-preview";

export default async function SprintPreviewPage() {
  const [{ supabase, user }, profile] = await Promise.all([
    getRequestUser(),
    getRequestProfile(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const activePlan = await getActivePlan(supabase, user.id);
  const dailyAvailableMinutes = profile?.daily_available_minutes || 120;

  return (
    <SprintPreview
      dailyAvailableMinutes={dailyAvailableMinutes}
      existingActivePlanName={activePlan?.name}
    />
  );
}
