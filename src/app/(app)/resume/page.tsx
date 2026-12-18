import { redirect } from "next/navigation";
import Link from "next/link";
import { getRequestUser } from "@/lib/supabase/server";
import { AlertCircle, FileText, Wand2, ArrowRight } from "lucide-react";
import {
  ResumeService,
  getResumeApplicationOptions,
} from "@/features/resumes/service";
import { ResumeJdAnalysisService } from "@/features/resumes/ai-analysis-service";
import { ResumeViewContainer } from "./components/resume-view-container";

export const metadata = {
  title: "Resume & Job Description Manager | CareerOS",
  description:
    "Upload resume versions, manage private document storage, track target job descriptions, and evaluate deterministic skill alignment.",
};

export default async function ResumePage() {
  const { supabase, user } = await getRequestUser();

  if (!user) {
    redirect("/login");
  }

  const resumeService = new ResumeService(supabase);
  const analysisService = new ResumeJdAnalysisService(supabase);

  // Fetch resumes, saved job descriptions, applications, and recent AI analyses in parallel
  const [resumes, jobDescriptions, applicationsResult, initialAnalyses] = await Promise.all([
    resumeService.getResumes(user.id),
    resumeService.getJobDescriptions(user.id),
    getResumeApplicationOptions(supabase, user.id),
    analysisService.listAnalyses(user.id).catch(() => []),
  ]);

  const { applications: applicationOptions, error: applicationsError } =
    applicationsResult;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider">
          <FileText className="h-4 w-4" />
          <span>Phase 3 • Career Management</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-neutral-100 mt-1">
          Resume &amp; Job Description Manager
        </h1>
        <p className="text-sm text-neutral-400 mt-1 max-w-3xl">
          Manage private resume versions, review extracted text, store target job postings,
          and run deterministic skill alignment analysis without external AI.
        </p>
      </div>

      {/* ATS Optimizer Banner */}
      <div className="rounded-xl border border-emerald-800/40 bg-gradient-to-r from-emerald-950/40 via-neutral-900/60 to-neutral-900/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
            <Wand2 className="h-4 w-4" />
            <span>ATS Resume Optimizer &amp; Auto-PDF (Overleaf LaTeX)</span>
          </div>
          <p className="text-xs text-neutral-300 max-w-2xl">
            Tailor your authentic Overleaf LaTeX resume with locked preambles, Google X-Y-Z bullet rewrites, 5-category ATS scoring, and verified 1-page PDF generation.
          </p>
        </div>
        <Link
          href="/resume/optimizer"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shrink-0 transition"
        >
          Launch Optimizer
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {applicationsError && (
        <div className="rounded-lg border border-amber-800/80 bg-amber-950/30 p-3.5 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{applicationsError}</span>
        </div>
      )}

      <ResumeViewContainer
        resumes={resumes}
        jobDescriptions={jobDescriptions}
        applications={applicationOptions}
        initialAnalyses={initialAnalyses}
      />
    </div>
  );
}
