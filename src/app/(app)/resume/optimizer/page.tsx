import { redirect } from "next/navigation";
import { getRequestUser } from "@/lib/supabase/server";
import { Sparkles, AlertCircle } from "lucide-react";
import { LatexTemplateService } from "@/features/optimizer/template-service";
import { ResumeService, getResumeApplicationOptions } from "@/features/resumes/service";
import { ResumeOptimizationRow } from "@/features/optimizer/schema";
import { OptimizerForm } from "./components/optimizer-form";
import { OptimizationHistoryList } from "./components/optimization-history-list";
import { TemplateLibraryList } from "./components/template-library-list";

export const metadata = {
  title: "ATS Resume Optimizer & Auto-PDF | CareerOS",
  description: "Generate tailored one-page Overleaf LaTeX resumes with strict 5-category ATS scoring and instant PDF compilation.",
};

export default async function OptimizerHubPage(props: {
  searchParams?: Promise<{ jdId?: string; appId?: string }>;
}) {
  const [searchParams, { supabase, user }] = await Promise.all([
    props.searchParams ? props.searchParams : Promise.resolve({} as { jdId?: string; appId?: string }),
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const templateService = new LatexTemplateService(supabase);
  const resumeService = new ResumeService(supabase);

  // Parallel fetch templates, saved JDs, applications, and past optimization runs
  const [templates, jobDescriptions, applicationsResult, runsResult] = await Promise.all([
    templateService.getTemplates(user.id),
    resumeService.getJobDescriptions(user.id),
    getResumeApplicationOptions(supabase, user.id),
    supabase
      .from("resume_optimizations")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
  ]);

  const pastRuns = (runsResult.data || []) as ResumeOptimizationRow[];
  const loadError = runsResult.error?.message || applicationsResult.error || null;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider">
          <Sparkles className="h-4 w-4" />
          <span>Phase 4 • AI Career Engineering</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-neutral-100 mt-1">
          ATS Resume Optimizer &amp; Auto-PDF
        </h1>
        <p className="text-sm text-neutral-400 mt-1 max-w-3xl">
          Tailor your authentic Overleaf LaTeX resume for specific job descriptions.
          Features locked preambles, Google X-Y-Z bullet rewrites, deterministic 5-category ATS estimate scoring,
          and binary one-page PDF verification.
        </p>
      </div>

      {loadError && (
        <div className="rounded-lg border border-amber-800/80 bg-amber-950/30 p-3.5 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>Some workspace records could not be loaded: {loadError}</span>
        </div>
      )}

      {/* Main Launch Form */}
      <OptimizerForm
        templates={templates}
        jobDescriptions={jobDescriptions}
        applications={applicationsResult.applications}
        preselectedJdId={searchParams.jdId}
        preselectedApplicationId={searchParams.appId}
      />

      {/* Searchable Past Optimizations History */}
      <OptimizationHistoryList runs={pastRuns} />

      {/* Manage Master Templates (Set Default / Delete Custom) */}
      <TemplateLibraryList templates={templates} />
    </div>
  );
}
