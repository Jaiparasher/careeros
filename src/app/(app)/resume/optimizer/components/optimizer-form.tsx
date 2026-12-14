"use client";

import { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, FileCode, Briefcase, AlertCircle, AlertTriangle } from "lucide-react";
import { ResumeLatexTemplateRow, type CompilerResource } from "@/features/optimizer/schema";
import { JobDescriptionRow } from "@/features/resumes/schema";
import { createOptimizationAction } from "@/features/optimizer/actions";
import { analyzeLatexDependencies } from "@/features/optimizer/dependency-analyzer";
import { TemplateManagerModal } from "./template-manager-modal";
import { TemplateAssetUploader } from "./template-asset-uploader";

interface ApplicationOption {
  id: string;
  company_name: string;
  role_title: string;
}

interface OptimizerFormProps {
  templates: ResumeLatexTemplateRow[];
  jobDescriptions: JobDescriptionRow[];
  applications: ApplicationOption[];
  preselectedJdId?: string;
  preselectedApplicationId?: string;
}

export function OptimizerForm({
  templates,
  jobDescriptions,
  applications,
  preselectedJdId,
  preselectedApplicationId,
}: OptimizerFormProps) {
  const router = useRouter();

  const initialJd = preselectedJdId
    ? jobDescriptions.find((j) => j.id === preselectedJdId)
    : undefined;
  const initialApp = preselectedApplicationId
    ? applications.find((a) => a.id === preselectedApplicationId)
    : undefined;

  const [availableTemplates, setAvailableTemplates] = useState<ResumeLatexTemplateRow[]>(templates);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    templates.find((t) => !t.is_system && t.is_default)?.id ||
      templates.find((t) => t.is_default)?.id ||
      templates[0]?.id ||
      ""
  );
  const [attachedAssets, setAttachedAssets] = useState<CompilerResource[]>([]);

  const [selectedJdId, setSelectedJdId] = useState<string>(preselectedJdId || "");
  const [selectedAppId, setSelectedAppId] = useState<string>(
    preselectedApplicationId || initialJd?.application_id || ""
  );
  const [companyName, setCompanyName] = useState<string>(
    initialJd?.company || initialApp?.company_name || ""
  );
  const [targetRole, setTargetRole] = useState<string>(
    initialJd?.role_title || initialApp?.role_title || ""
  );
  const [rawJdText, setRawJdText] = useState<string>(
    initialJd?.raw_text || ""
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedTemplate = useMemo(
    () => availableTemplates.find((t) => t.id === selectedTemplateId) || availableTemplates[0],
    [availableTemplates, selectedTemplateId]
  );

  const depAnalysis = useMemo(() => {
    if (!selectedTemplate?.raw_tex) return null;
    return analyzeLatexDependencies(
      selectedTemplate.raw_tex,
      attachedAssets.map((a) => a.path)
    );
  }, [selectedTemplate, attachedAssets]);

  // Sync JD selection
  function handleJdChange(jdId: string) {
    setSelectedJdId(jdId);
    if (!jdId) return;

    const matched = jobDescriptions.find((j) => j.id === jdId);
    if (matched) {
      setCompanyName(matched.company);
      setTargetRole(matched.role_title);
      setRawJdText(matched.raw_text);
      if (matched.application_id) {
        setSelectedAppId(matched.application_id);
      }
    }
  }

  // Sync Application selection
  function handleAppChange(appId: string) {
    setSelectedAppId(appId);
    if (!appId) return;

    const matched = applications.find((a) => a.id === appId);
    if (matched) {
      if (!companyName) setCompanyName(matched.company_name);
      if (!targetRole) setTargetRole(matched.role_title);
    }
  }

  function handleTemplateCreated(newTpl: ResumeLatexTemplateRow) {
    setAvailableTemplates([newTpl, ...availableTemplates]);
    setSelectedTemplateId(newTpl.id);
    setAttachedAssets([]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (depAnalysis?.hasUnsafeDependencies) {
      const diag = depAnalysis.diagnostics.find((d) => d.status === "unsafe");
      setError(diag?.message || "Selected template contains unsafe TeX primitives.");
      return;
    }

    if (depAnalysis?.hasUnsupportedDependencies) {
      const diag = depAnalysis.diagnostics.find((d) => d.status === "unsupported");
      setError(
        diag
          ? `${diag.message} ${diag.resolutionHint}`
          : "Selected template uses unsupported multi-file dependencies."
      );
      return;
    }

    if (depAnalysis?.hasMissingDependencies) {
      setError(
        `Please upload all referenced template image asset(s) before optimizing: ${depAnalysis.missingImages.join(", ")}`
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await createOptimizationAction({
        templateId: selectedTemplateId || null,
        jobDescriptionId: selectedJdId || null,
        applicationId: selectedAppId || null,
        targetRole,
        companyName,
        rawJdText,
        resources: attachedAssets,
      });

      if (!res.success || !res.optimizationId) {
        setError(res.error || "Failed to start optimization run");
        setIsSubmitting(false);
        return;
      }

      router.push(`/resume/optimizer/${res.optimizationId}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setIsSubmitting(false);
    }
  }

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 space-y-6">
      <div className="flex items-center justify-between border-b border-neutral-800 pb-4 flex-wrap gap-3">
        <div>
          <h2 className="text-base font-bold text-neutral-100 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <span>Launch ATS Resume Optimization</span>
          </h2>
          <p className="text-xs text-neutral-400 mt-0.5">
            Select your master Overleaf LaTeX template and provide the target job posting.
          </p>
        </div>

        <TemplateManagerModal onTemplateCreated={handleTemplateCreated} />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-800/80 bg-red-950/30 p-3 text-xs text-red-300 flex items-center gap-2"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Template Selector */}
        <div className="space-y-2">
          <label
            htmlFor="opt-template-select"
            className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5"
          >
            <FileCode className="h-3.5 w-3.5 text-emerald-400" />
            <span>Master LaTeX Template</span>
          </label>
          <select
            id="opt-template-select"
            value={selectedTemplateId}
            onChange={(e) => {
              setSelectedTemplateId(e.target.value);
              setAttachedAssets([]);
            }}
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
          >
            {availableTemplates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} {tpl.is_default ? "(Default)" : ""} {tpl.is_system ? "[System]" : "[Custom]"}
              </option>
            ))}
          </select>

          {depAnalysis && (depAnalysis.hasUnsafeDependencies || depAnalysis.hasUnsupportedDependencies) && (
            <div className="rounded-lg border border-amber-800/80 bg-amber-950/25 p-2.5 text-xs text-amber-200 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-[11px] text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>Template Compatibility Warning:</span>
              </div>
              {depAnalysis.diagnostics
                .filter((d) => d.status === "unsafe" || d.status === "unsupported")
                .map((d, idx) => (
                  <p key={idx} className="text-[11px] text-amber-200/90">
                    {d.message} <span className="italic opacity-80">{d.resolutionHint}</span>
                  </p>
                ))}
            </div>
          )}

          {selectedTemplate?.raw_tex && (
            <TemplateAssetUploader
              texSource={selectedTemplate.raw_tex}
              assets={attachedAssets}
              onAssetsChange={setAttachedAssets}
              disabled={isSubmitting}
            />
          )}
        </div>

        {/* Existing JD & Application Selectors */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="opt-jd-select" className="text-xs font-semibold text-neutral-300">
              Pick Existing Job Description (Optional)
            </label>
            <select
              id="opt-jd-select"
              value={selectedJdId}
              onChange={(e) => handleJdChange(e.target.value)}
              className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
            >
              <option value="">-- Choose from saved postings --</option>
              {jobDescriptions.map((jd) => (
                <option key={jd.id} value={jd.id}>
                  {jd.company} — {jd.role_title}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="opt-app-select"
              className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5"
            >
              <Briefcase className="h-3.5 w-3.5 text-sky-400" />
              <span>Link with Job Application (Optional)</span>
            </label>
            <select
              id="opt-app-select"
              value={selectedAppId}
              onChange={(e) => handleAppChange(e.target.value)}
              className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500"
            >
              <option value="">-- No linked application --</option>
              {applications.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.company_name} — {app.role_title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Target Details */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="opt-company" className="text-xs font-medium text-neutral-300">
              Company Name
            </label>
            <input
              id="opt-company"
              type="text"
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="e.g. Stripe, Amazon, Google"
              className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-100 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="opt-role" className="text-xs font-medium text-neutral-300">
              Target Role Title
            </label>
            <input
              id="opt-role"
              type="text"
              required
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              placeholder="e.g. Senior Backend Engineer"
              className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-100 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        {/* Raw JD Text */}
        <div className="space-y-1">
          <label htmlFor="opt-raw-jd" className="text-xs font-medium text-neutral-300">
            Job Description Requirements &amp; Text
          </label>
          <textarea
            id="opt-raw-jd"
            required
            rows={7}
            value={rawJdText}
            onChange={(e) => setRawJdText(e.target.value)}
            placeholder="Paste the target job description requirements, responsibilities, and tech stack here..."
            className="w-full rounded-lg border border-neutral-800 bg-neutral-900 p-3 text-xs text-neutral-200 focus:outline-none focus:border-emerald-500 leading-relaxed"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-500 transition shadow-sm disabled:opacity-50"
        >
          <Sparkles className={`h-4 w-4 ${isSubmitting ? "animate-spin" : ""}`} />
          <span>{isSubmitting ? "Generating ATS-Optimized Resume..." : "Optimize in Overleaf LaTeX"}</span>
        </button>
      </form>
    </div>
  );
}
