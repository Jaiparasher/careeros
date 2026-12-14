import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getRequestUser } from "@/lib/supabase/server";
import { ArrowLeft } from "lucide-react";
import {
  ResumeOptimizationRow,
  ResumeOptimizationVersionRow,
  type ResumeOptimizationAssetRow,
  toOptimizerAssetSummary,
} from "@/features/optimizer/schema";
import { getResumeApplicationOptions } from "@/features/resumes/service";
import { WorkspaceLayout } from "../components/workspace-layout";

export const metadata = {
  title: "ATS Resume Workspace | CareerOS",
  description: "Interactive Overleaf LaTeX editing console, live PDF preview, and one-page compliance verification.",
};

export default async function OptimizationWorkspacePage(props: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, { supabase, user }] = await Promise.all([
    props.params,
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  // Fetch optimization run, versions, persisted assets, and user applications in parallel
  const [
    { data: optimization, error: optError },
    { data: versions, error: verError },
    { data: rawAssets },
    applicationsResult,
  ] = await Promise.all([
    supabase
      .from("resume_optimizations")
      .select("*")
      .eq("id", id)
      .eq("user_id", user.id)
      .single(),
    supabase
      .from("resume_optimization_versions")
      .select("*")
      .eq("optimization_id", id)
      .eq("user_id", user.id)
      .order("version_number", { ascending: false }),
    supabase
      .from("resume_optimization_assets")
      .select("*")
      .eq("optimization_id", id)
      .eq("user_id", user.id)
      .neq("status", "deleting")
      .neq("status", "uploading")
      .order("created_at", { ascending: true }),
    getResumeApplicationOptions(supabase, user.id),
  ]);

  if (optError || !optimization) {
    notFound();
  }

  if (verError || !versions || versions.length === 0) {
    notFound();
  }

  const typedVersions = versions as ResumeOptimizationVersionRow[];
  const initialAssets = ((rawAssets || []) as ResumeOptimizationAssetRow[]).map(
    toOptimizerAssetSummary
  );

  // Preserve previous successful PDF artifact: find latest compiled version with a valid PDF
  const latestValidVersion =
    typedVersions.find(
      (v) =>
        Boolean(v.storage_path) &&
        v.compiler_status !== "failed" &&
        v.compiler_status !== "syntax_error" &&
        v.compiler_status !== "pending"
    ) || null;

  let initialSignedPdfUrl: string | null = null;
  if (latestValidVersion?.storage_path) {
    const { data: signed } = await supabase.storage
      .from("career-files")
      .createSignedUrl(latestValidVersion.storage_path, 300);

    if (signed?.signedUrl) {
      initialSignedPdfUrl = signed.signedUrl;
    }
  }

  // Default editor view to latest version (so user can see syntax errors if latest failed),
  // while initialPdfVersionId tracks the exact compiled version of initialSignedPdfUrl.
  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/resume/optimizer"
          className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-emerald-400 transition"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to All Optimizations</span>
        </Link>
      </div>

      <WorkspaceLayout
        optimization={optimization as ResumeOptimizationRow}
        initialVersions={typedVersions}
        initialAssets={initialAssets}
        initialSignedPdfUrl={initialSignedPdfUrl}
        initialPdfVersionId={latestValidVersion?.id || null}
        applications={applicationsResult.applications}
      />
    </div>
  );
}
