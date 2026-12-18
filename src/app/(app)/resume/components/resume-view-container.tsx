"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ResumeRow, JobDescriptionRow } from "@/features/resumes/schema";
import { type AiResumeJdAnalysisReport } from "@/features/resumes/ai-analyzer-schema";
import { CardSkeleton } from "@/components/ui/loading";
import { ResumeVersionCard } from "./resume-version-card";
import { ResumeUploadModal } from "./resume-upload-modal";
import { FileText, FileCode, Sparkles, UploadCloud, Wand2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";

const JdManager = dynamic(() => import("./jd-manager").then((m) => m.JdManager), {
  loading: () => <CardSkeleton lines={4} />,
});
const JdAnalysisView = dynamic(
  () => import("./jd-analysis-view").then((m) => m.JdAnalysisView),
  { loading: () => <CardSkeleton lines={5} /> }
);
const AiAnalysisTab = dynamic(
  () => import("./ai-analysis-tab").then((m) => m.AiAnalysisTab),
  { loading: () => <CardSkeleton lines={5} /> }
);

interface ApplicationOption {
  id: string;
  company_name: string;
  role_title: string;
}

interface ResumeViewContainerProps {
  resumes: ResumeRow[];
  jobDescriptions: JobDescriptionRow[];
  applications: ApplicationOption[];
  initialAnalyses?: AiResumeJdAnalysisReport[];
}

export function ResumeViewContainer({
  resumes,
  jobDescriptions,
  applications,
  initialAnalyses,
}: ResumeViewContainerProps) {
  const [activeTab, setActiveTab] = useState<
    "resumes" | "jds" | "analysis" | "ai-intelligence"
  >("resumes");
  const [targetResumeId, setTargetResumeId] = useState<string | undefined>(
    resumes.find((r) => r.is_primary)?.id || resumes[0]?.id
  );
  const [targetJdId, setTargetJdId] = useState<string | undefined>(
    jobDescriptions[0]?.id
  );

  const hasPrimaryResume = resumes.some((r) => r.is_primary);

  function handleSelectResumeForAnalysis(resume: ResumeRow) {
    setTargetResumeId(resume.id);
    setActiveTab("analysis");
  }

  function handleSelectJdForAnalysis(jd: JobDescriptionRow) {
    setTargetJdId(jd.id);
    setActiveTab("analysis");
  }

  return (
    <div className="space-y-6">
      {/* Top Navigation Tabs */}
      <div className="flex items-center justify-between border-b border-neutral-800 pb-3 flex-wrap gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveTab("resumes")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${activeTab === "resumes"
              ? "bg-neutral-800 text-neutral-100 shadow-sm border border-neutral-700"
              : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900"
              }`}
          >
            <FileText className="h-4 w-4 text-emerald-400" />
            <span>Resume Versions</span>
            <Badge
              variant="outline"
              className="bg-neutral-950 text-neutral-300 border-neutral-800 text-[10px] px-1.5 py-0"
            >
              {resumes.length}
            </Badge>
          </button>

          <button
            onClick={() => setActiveTab("jds")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${activeTab === "jds"
              ? "bg-neutral-800 text-neutral-100 shadow-sm border border-neutral-700"
              : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900"
              }`}
          >
            <FileCode className="h-4 w-4 text-sky-400" />
            <span>Job Descriptions</span>
            <Badge
              variant="outline"
              className="bg-neutral-950 text-neutral-300 border-neutral-800 text-[10px] px-1.5 py-0"
            >
              {jobDescriptions.length}
            </Badge>
          </button>

          <button
            onClick={() => setActiveTab("analysis")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${activeTab === "analysis"
              ? "bg-neutral-800 text-neutral-100 shadow-sm border border-neutral-700"
              : "text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900"
              }`}
          >
            <Sparkles className="h-4 w-4 text-neutral-400" />
            <span>Skill Alignment</span>
          </button>

          <button
            onClick={() => setActiveTab("ai-intelligence")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${activeTab === "ai-intelligence"
              ? "bg-amber-950/40 text-amber-200 shadow-sm border border-amber-800/80"
              : "text-amber-400 hover:text-amber-200 hover:bg-neutral-900"
              }`}
          >
            <Sparkles className="h-4 w-4 text-amber-400" />
            <span>AI Match &amp; Coach</span>
            <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/30 text-[9px] px-1.5 py-0">
              Gemini AI
            </Badge>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/resume/optimizer"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20 hover:text-emerald-300 transition"
          >
            <Wand2 className="h-3.5 w-3.5 text-emerald-400" />
            <span>ATS LaTeX Optimizer</span>
          </Link>

          {activeTab === "resumes" && (
            <ResumeUploadModal
              hasPrimaryResume={hasPrimaryResume}
              versionCount={resumes.length}
            />
          )}
        </div>
      </div>

      {/* Tab 1: Resumes */}
      {activeTab === "resumes" && (
        <div className="space-y-4">
          {resumes.length === 0 ? (
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-10 text-center">
              <UploadCloud className="h-12 w-12 text-neutral-500 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-neutral-200">
                No Resumes Uploaded Yet
              </h3>
              <p className="text-xs text-neutral-400 max-w-md mx-auto mt-1 mb-5">
                Upload your resume in PDF or DOCX format. CareerOS will automatically extract its
                text, allow you to designate a primary version, and run deterministic skill alignment
                against job postings.
              </p>
              <ResumeUploadModal
                hasPrimaryResume={hasPrimaryResume}
                versionCount={0}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {resumes.map((resume) => (
                <ResumeVersionCard
                  key={resume.id}
                  resume={resume}
                  onSelectForAnalysis={handleSelectResumeForAnalysis}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Saved JDs */}
      {activeTab === "jds" && (
        <JdManager
          jobDescriptions={jobDescriptions}
          applications={applications}
          onSelectForAnalysis={handleSelectJdForAnalysis}
        />
      )}

      {/* Tab 3: Alignment Analysis */}
      {activeTab === "analysis" && (
        <JdAnalysisView
          resumes={resumes}
          jobDescriptions={jobDescriptions}
          initialResumeId={targetResumeId}
          initialJdId={targetJdId}
        />
      )}

      {/* Tab 4: AI Resume/JD Intelligence (Gemini Powered) */}
      {activeTab === "ai-intelligence" && (
        <AiAnalysisTab
          resumes={resumes}
          jobDescriptions={jobDescriptions}
          applications={applications}
          initialResumeId={targetResumeId}
          initialJdId={targetJdId}
          initialAnalyses={initialAnalyses}
        />
      )}
    </div>
  );
}
