import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabase/server";
import {
  getApplicationById,
  getApplicationActivity,
  getInterviewRounds,
} from "@/features/applications/service";
import { ApplicationDetail } from "./components/application-detail";

interface ApplicationDetailPageProps {
  params: Promise<{
    id: string;
  }>;
}

export default async function ApplicationDetailPage({
  params,
}: ApplicationDetailPageProps) {
  const [{ id }, { supabase, user }] = await Promise.all([
    params,
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  if (!z.string().uuid().safeParse(id).success) {
    notFound();
  }

  const optimizationsPromise =
    typeof supabase?.from === "function"
      ? supabase
        .from("resume_optimizations")
        .select("id, target_role, company_name, initial_score, final_score, status, created_at, updated_at")
        .eq("user_id", user.id)
        .eq("application_id", id)
        .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] });

  const [application, activity, rounds, optimizationsResult] = await Promise.all([
    getApplicationById(supabase, user.id, id),
    getApplicationActivity(supabase, user.id, id),
    getInterviewRounds(supabase, user.id, id),
    optimizationsPromise,
  ]);

  if (!application) {
    notFound();
  }

  return (
    <ApplicationDetail
      application={application}
      activity={activity}
      rounds={rounds}
      optimizations={optimizationsResult.data || []}
    />
  );
}
