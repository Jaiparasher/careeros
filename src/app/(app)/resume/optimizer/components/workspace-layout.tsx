"use client";

import { useRef, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InlineSpinner } from "@/components/ui/loading";
import {
  FileText,
  Download,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  Wand2,
  FileCheck,
  Briefcase,
  ExternalLink,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  ResumeOptimizationRow,
  ResumeOptimizationVersionRow,
  type OptimizerAssetSummary,
} from "@/features/optimizer/schema";
import {
  recompileVersionAction,
  autoFitOnePageAction,
  repairSyntaxAction,
  getSignedPdfUrlAction,
  linkOptimizationToApplicationAction,
  listOptimizationAssetsAction,
  deleteOptimizationAction,
} from "@/features/optimizer/actions";
import { analyzeLatexDependencies } from "@/features/optimizer/dependency-analyzer";
import { findUnresolvedPlaceholders } from "@/features/optimizer/placeholder-validator";
import { AtsScoreCard } from "./ats-score-card";
import { BulletDiffViewer } from "./bullet-diff-viewer";
import { WorkspaceAssetManager } from "./workspace-asset-manager";

interface ApplicationOption {
  id: string;
  company_name: string;
  role_title: string;
}

interface WorkspaceLayoutProps {
  optimization: ResumeOptimizationRow;
  initialVersions: ResumeOptimizationVersionRow[];
  initialAssets?: OptimizerAssetSummary[];
  initialSignedPdfUrl?: string | null;
  initialPdfVersionId?: string | null;
  applications?: ApplicationOption[];
}

function isCompiledStatus(status?: string | null): boolean {
  return status === "success" || status === "overflow_error";
}

export function WorkspaceLayout({
  optimization,
  initialVersions,
  initialAssets = [],
  initialSignedPdfUrl = null,
  initialPdfVersionId = null,
  applications = [],
}: WorkspaceLayoutProps) {
  const router = useRouter();
  const [versions, setVersions] = useState<ResumeOptimizationVersionRow[]>(initialVersions);
  const [currentVersionIndex, setCurrentVersionIndex] = useState(0);
  const [latexCode, setLatexCode] = useState(initialVersions[0]?.latex_source || "");
  const [signedPdfUrl, setSignedPdfUrl] = useState<string | null>(initialSignedPdfUrl);
  const [signedPdfVersionId, setSignedPdfVersionId] = useState<string | null>(
    initialPdfVersionId ||
      (initialSignedPdfUrl && initialVersions[0]?.storage_path ? initialVersions[0].id : null)
  );
  const [persistentAssets, setPersistentAssets] = useState<OptimizerAssetSummary[]>(initialAssets);
  const [linkedAppId, setLinkedAppId] = useState<string>(optimization.application_id || "");
  const [isLinkingApp, setIsLinkingApp] = useState(false);
  const [confirmDeleteOpt, setConfirmDeleteOpt] = useState(false);
  const [isDeletingOpt, setIsDeletingOpt] = useState(false);

  const [isCompiling, setIsCompiling] = useState(false);
  const [isAutoFitting, setIsAutoFitting] = useState(false);
  const [isRepairing, setIsRepairing] = useState(false);
  const [isSwitchingVersion, setIsSwitchingVersion] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedTex, setCopiedTex] = useState(false);
  const actionLockRef = useRef(false);
  const versionRequestSeqRef = useRef(0);

  const isAnyActionBusy = isCompiling || isAutoFitting || isRepairing || isDeletingOpt;

  const activeVersion = versions[currentVersionIndex] || versions[0];
  const isOnePage =
    activeVersion?.compiler_status === "success" && activeVersion?.page_count === 1;
  const activeVersionHasPdf =
    Boolean(activeVersion?.storage_path) && isCompiledStatus(activeVersion?.compiler_status);

  const latestValidPdfVersion = useMemo(
    () =>
      versions.find(
        (v) => Boolean(v.storage_path) && isCompiledStatus(v.compiler_status)
      ) || null,
    [versions]
  );

  const hasUncompiledEdits =
    Boolean(activeVersion) && latexCode !== activeVersion.latex_source;

  // Real-time preflight dependency and template compatibility diagnostics (using persisted ready assets)
  const readyAssetRefs = useMemo(
    () =>
      persistentAssets
        .filter((a) => a.status === "ready")
        .map((a) => a.sanitized_reference),
    [persistentAssets]
  );

  const depAnalysis = useMemo(
    () => analyzeLatexDependencies(latexCode, readyAssetRefs),
    [latexCode, readyAssetRefs]
  );

  // Real-time preflight placeholder detection
  const detectedPlaceholders = useMemo(
    () => findUnresolvedPlaceholders(latexCode),
    [latexCode]
  );

  const overflowVersionsCount = useMemo(
    () => versions.filter((v) => v.compiler_status === "overflow_error").length,
    [versions]
  );

  const linkedApp = useMemo(
    () => applications.find((a) => a.id === linkedAppId) || null,
    [applications, linkedAppId]
  );

  async function selectVersion(idx: number) {
    if (isAnyActionBusy) return;
    const ver = versions[idx];
    if (!ver) return;
    const requestSeq = ++versionRequestSeqRef.current;
    setCurrentVersionIndex(idx);
    setLatexCode(ver.latex_source);
    setErrorMessage(null);

    if (ver.storage_path && isCompiledStatus(ver.compiler_status)) {
      setIsSwitchingVersion(true);
      try {
        const urlRes = await getSignedPdfUrlAction(ver.storage_path);
        if (requestSeq !== versionRequestSeqRef.current) return;
        if (urlRes.success && urlRes.signedUrl) {
          setSignedPdfUrl(urlRes.signedUrl);
          setSignedPdfVersionId(ver.id);
        } else if (urlRes.error) {
          setSignedPdfUrl(null);
          setSignedPdfVersionId(null);
          setErrorMessage(urlRes.error);
        }
      } catch (err: unknown) {
        if (requestSeq !== versionRequestSeqRef.current) return;
        setSignedPdfUrl(null);
        setSignedPdfVersionId(null);
        setErrorMessage(err instanceof Error ? err.message : "Failed to load PDF preview.");
      } finally {
        if (requestSeq === versionRequestSeqRef.current) {
          setIsSwitchingVersion(false);
        }
      }
    } else {
      setIsSwitchingVersion(false);
    }
  }

  async function refreshSignedPdfForVersion(ver: ResumeOptimizationVersionRow) {
    if (!ver.storage_path || !isCompiledStatus(ver.compiler_status)) return;
    const urlRes = await getSignedPdfUrlAction(ver.storage_path);
    if (urlRes.success && urlRes.signedUrl) {
      setSignedPdfUrl(urlRes.signedUrl);
      setSignedPdfVersionId(ver.id);
    }
  }

  async function syncAssetsStatus() {
    try {
      const listRes = await listOptimizationAssetsAction(optimization.id);
      if (listRes.success && listRes.assets) {
        setPersistentAssets(listRes.assets);
      }
    } catch {
      // Ignore asset sync failure during error recovery
    }
  }

  async function handleRecompile() {
    if (actionLockRef.current || isAnyActionBusy) return;
    actionLockRef.current = true;
    setIsCompiling(true);
    setErrorMessage(null);
    setStatusMessage("Recompiling LaTeX with isolated Tectonic worker...");

    try {
      const res = await recompileVersionAction({
        optimizationId: optimization.id,
        latexSource: latexCode,
      });

      if (!res.success || !res.version) {
        if ("missingAssets" in res && Array.isArray(res.missingAssets) && res.missingAssets.length > 0) {
          await syncAssetsStatus();
        }
        if (res.version) {
          setVersions((prev) => [res.version as ResumeOptimizationVersionRow, ...prev]);
          setCurrentVersionIndex(0);
        }
        setErrorMessage(res.error || "Compilation failed. Previous valid PDF remains preserved.");
        setStatusMessage(null);
        return;
      }

      const newVer = res.version as ResumeOptimizationVersionRow;
      setVersions((prev) => [newVer, ...prev]);
      setCurrentVersionIndex(0);

      await refreshSignedPdfForVersion(newVer);

      setStatusMessage(
        newVer.page_count === 1
          ? `Compiled v${newVer.version_number} cleanly. Verified 1 page.`
          : `Compiled v${newVer.version_number} cleanly. Output: ${res.pageCount || newVer.page_count || "multi"} page(s).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setStatusMessage(null);
    } finally {
      actionLockRef.current = false;
      setIsCompiling(false);
    }
  }

  async function handleAutoFit() {
    if (actionLockRef.current || isAnyActionBusy) return;
    actionLockRef.current = true;
    setIsAutoFitting(true);
    setErrorMessage(null);
    setStatusMessage("Running safe content compaction (shortening wording while preserving metrics & dates)...");

    try {
      const res = await autoFitOnePageAction({
        optimizationId: optimization.id,
      });

      if (!res.success || !res.version) {
        if ("missingAssets" in res && Array.isArray(res.missingAssets) && res.missingAssets.length > 0) {
          await syncAssetsStatus();
        }
        if ("version" in res && res.version) {
          setVersions((prev) => [res.version as ResumeOptimizationVersionRow, ...prev]);
          setCurrentVersionIndex(0);
        }
        setErrorMessage(res.error || "Content compaction failed");
        setStatusMessage(null);
        return;
      }

      const newVer = res.version as ResumeOptimizationVersionRow;
      setVersions((prev) => {
        const exists = prev.some((v) => v.id === newVer.id);
        return exists ? prev : [newVer, ...prev];
      });
      setCurrentVersionIndex(0);
      setLatexCode(newVer.latex_source);

      await refreshSignedPdfForVersion(newVer);

      setStatusMessage(
        res.isOnePage
          ? "Target 1-page fit achieved! Content shortened while preserving all formatting and factual details."
          : `Content compacted: now ${res.pageCount} page(s). If spill persists after 2 attempts, consider condensing older bullet points.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setStatusMessage(null);
    } finally {
      actionLockRef.current = false;
      setIsAutoFitting(false);
    }
  }

  async function handleRepairSyntax() {
    if (actionLockRef.current || isAnyActionBusy) return;
    actionLockRef.current = true;
    setIsRepairing(true);
    setErrorMessage(null);
    setStatusMessage("Running bounded LaTeX syntax repair with Gemini (preamble locked)...");

    try {
      const res = await repairSyntaxAction({
        optimizationId: optimization.id,
      });

      if (!res.success || !res.version) {
        if ("missingAssets" in res && Array.isArray(res.missingAssets) && res.missingAssets.length > 0) {
          await syncAssetsStatus();
        }
        if (res.version) {
          setVersions((prev) => [res.version as ResumeOptimizationVersionRow, ...prev]);
          setCurrentVersionIndex(0);
        }
        setErrorMessage(res.error || "Syntax repair failed");
        setStatusMessage(null);
        return;
      }

      const newVer = res.version as ResumeOptimizationVersionRow;
      setVersions((prev) => [newVer, ...prev]);
      setCurrentVersionIndex(0);
      setLatexCode(newVer.latex_source);

      await refreshSignedPdfForVersion(newVer);

      setStatusMessage("Syntax repaired and recompiled cleanly.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      setStatusMessage(null);
    } finally {
      actionLockRef.current = false;
      setIsRepairing(false);
    }
  }

  async function handleApplicationLinkChange(newAppId: string) {
    setIsLinkingApp(true);
    setErrorMessage(null);
    try {
      const res = await linkOptimizationToApplicationAction({
        optimizationId: optimization.id,
        applicationId: newAppId || null,
      });
      if (!res.success) {
        setErrorMessage(res.error || "Failed to link application.");
      } else {
        setLinkedAppId(newAppId);
        setStatusMessage(
          newAppId
            ? "Linked optimization to Job Tracker application."
            : "Unlinked Job Tracker application."
        );
      }
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLinkingApp(false);
    }
  }

  async function handleDeleteOptimization() {
    if (actionLockRef.current || isAnyActionBusy) return;
    actionLockRef.current = true;
    setIsDeletingOpt(true);
    setErrorMessage(null);
    let didNavigate = false;
    try {
      const res = await deleteOptimizationAction(optimization.id);
      if (!res.success) {
        setErrorMessage(res.error || "Failed to delete optimization.");
        return;
      }
      didNavigate = true;
      router.push("/resume/optimizer");
      router.refresh();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      if (!didNavigate) {
        actionLockRef.current = false;
        setIsDeletingOpt(false);
      }
    }
  }

  function handleCopyLatex() {
    navigator.clipboard.writeText(latexCode);
    setCopiedTex(true);
    setTimeout(() => setCopiedTex(false), 2000);
  }

  function handleDownloadTex() {
    const blob = new Blob([latexCode], { type: "text/x-tex" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${optimization.company_name.replace(/\s+/g, "_")}_v${activeVersion?.version_number || 1}.tex`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const displayedPdfMatchesActive =
    activeVersionHasPdf && signedPdfVersionId === activeVersion?.id && Boolean(signedPdfUrl);

  const exportablePdfVersion =
    activeVersionHasPdf && detectedPlaceholders.length === 0
      ? activeVersion
      : latestValidPdfVersion &&
        findUnresolvedPlaceholders(latestValidPdfVersion.latex_source).length === 0
      ? latestValidPdfVersion
      : null;

  const canDirectDownloadActivePdf =
    Boolean(signedPdfUrl) &&
    Boolean(exportablePdfVersion) &&
    signedPdfVersionId === exportablePdfVersion?.id &&
    detectedPlaceholders.length === 0 &&
    !hasUncompiledEdits;

  return (
    <div className="space-y-4">
      {/* Top Bar: Title, Job Tracker Integration & Actions */}
      <div className="flex items-start justify-between border-b border-neutral-800 pb-4 flex-wrap gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-neutral-100">
              {optimization.target_role}
            </h1>
            <Badge variant="outline" className="text-xs text-neutral-400 border-neutral-700">
              {optimization.company_name}
            </Badge>
            {linkedAppId && (
              <Link
                href={`/applications/${linkedAppId}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-950/40 border border-sky-800/70 text-[11px] font-medium text-sky-300 hover:bg-sky-900/50 transition"
              >
                <Briefcase className="h-3 w-3" />
                <span>{linkedApp ? `${linkedApp.company_name} Tracker` : "Job Tracker"}</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </Link>
            )}
          </div>
          <p className="text-xs text-neutral-400">
            Targeted Overleaf LaTeX resume with deterministic ATS estimates and isolated Tectonic PDF verification.
          </p>

          {applications.length > 0 && (
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <label htmlFor="ws-link-app" className="text-[11px] text-neutral-500">
                Job Application Link:
              </label>
              <select
                id="ws-link-app"
                disabled={isLinkingApp}
                value={linkedAppId}
                onChange={(e) => handleApplicationLinkChange(e.target.value)}
                className="rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-[11px] text-neutral-300 focus:outline-none focus:border-emerald-500"
              >
                <option value="">-- Not linked --</option>
                {applications.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.company_name} — {app.role_title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Global Toolbar */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleCopyLatex}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 text-neutral-300 hover:text-neutral-100 border border-neutral-800 transition"
          >
            {copiedTex ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedTex ? "Copied" : "Copy .TEX"}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadTex}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 text-neutral-300 hover:text-neutral-100 border border-neutral-800 transition"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download .TEX</span>
          </button>

          {detectedPlaceholders.length > 0 ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 text-amber-400/80 border border-amber-800/40 cursor-not-allowed"
              title="Replace unresolved bracketed placeholders before exporting PDF"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span>Export Blocked ({detectedPlaceholders.length} Placeholders)</span>
            </span>
          ) : canDirectDownloadActivePdf && signedPdfUrl ? (
            <a
              href={signedPdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              download={`${optimization.company_name.replace(/\s+/g, "_")}_v${exportablePdfVersion?.version_number || 1}.pdf`}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition shadow-sm"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export PDF (v{exportablePdfVersion?.version_number})</span>
            </a>
          ) : exportablePdfVersion && signedPdfUrl ? (
            <a
              href={signedPdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              download={`${optimization.company_name.replace(/\s+/g, "_")}_v${exportablePdfVersion.version_number}.pdf`}
              title={
                hasUncompiledEdits
                  ? "Editor has uncompiled changes. This downloads the last compiled PDF."
                  : `Downloads last valid compiled PDF (v${exportablePdfVersion.version_number})`
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-neutral-800 text-amber-200 hover:bg-neutral-700 border border-amber-700/60 transition shadow-sm"
            >
              <Download className="h-3.5 w-3.5 text-amber-400" />
              <span>
                Export Last Valid PDF (v{exportablePdfVersion.version_number})
              </span>
            </a>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 text-neutral-500 border border-neutral-800 cursor-not-allowed">
              No Valid PDF Yet
            </span>
          )}

          {!confirmDeleteOpt ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpt(true)}
              disabled={isAnyActionBusy}
              aria-label="Delete optimization run"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-neutral-900 text-neutral-400 hover:text-red-300 hover:border-red-800/60 border border-neutral-800 transition disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDeleteOptimization()}
                disabled={isDeletingOpt}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-700 hover:bg-red-600 text-white transition disabled:opacity-50"
              >
                {isDeletingOpt ? "Deleting..." : "Confirm Delete"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpt(false)}
                disabled={isDeletingOpt}
                className="px-2 py-1.5 rounded-lg text-xs text-neutral-400 hover:text-neutral-200 border border-neutral-800"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Placeholders Hard Gate Warning Banner */}
      {detectedPlaceholders.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-800/80 bg-amber-950/30 p-3 text-xs text-amber-200 space-y-1.5"
        >
          <div className="flex items-center gap-2 font-semibold text-amber-300">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>Unresolved Placeholders Detected ({detectedPlaceholders.length}):</span>
          </div>
          <p className="text-[11px] text-amber-300/80">
            All bracketed template placeholders must be replaced with your authentic candidate details before compiling or exporting:
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {detectedPlaceholders.map((p, idx) => (
              <span
                key={idx}
                className="font-mono bg-amber-900/50 text-amber-200 px-2 py-0.5 rounded text-[10px] border border-amber-700/60"
              >
                Line {p.line}: {p.placeholder}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Alerts */}
      {statusMessage && (
        <div className="rounded-lg border border-emerald-800/80 bg-emerald-950/30 p-2.5 text-xs text-emerald-300 flex items-center justify-between gap-2">
          <span>{statusMessage}</span>
          <button
            type="button"
            aria-label="Dismiss status message"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-400 text-xs px-1"
          >
            ✕
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-800/80 bg-red-950/30 p-3 text-xs text-red-300 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss error message"
            onClick={() => setErrorMessage(null)}
            className="text-red-400 text-xs px-1"
          >
            ✕
          </button>
        </div>
      )}

      {/* 3-Column Engineering Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: ATS Evaluation & Diff (4 cols) */}
        <div className="lg:col-span-4 space-y-4 lg:max-h-[85vh] lg:overflow-y-auto pr-0 lg:pr-1">
          <AtsScoreCard
            initialScore={optimization.initial_score}
            finalScore={optimization.final_score}
            scoreBreakdown={optimization.score_breakdown}
            keywordAnalysis={optimization.keyword_analysis}
          />

          <BulletDiffViewer diffItems={optimization.bullet_diff} />
        </div>

        {/* Center Column: LaTeX Code Editor (4 cols) */}
        <div className="lg:col-span-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 space-y-3 flex flex-col min-h-[480px] lg:h-[85vh]">
          <div className="flex items-center justify-between border-b border-neutral-800 pb-2.5 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-sky-400" />
              <span className="text-xs font-semibold text-neutral-200">
                LaTeX Code Editor (Overleaf .tex)
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {depAnalysis.hasUnsafeDependencies ? (
                <Badge variant="outline" className="bg-red-950/40 text-red-300 border-red-800 text-[10px]">
                  ⚠️ Unsafe Primitives
                </Badge>
              ) : depAnalysis.hasMissingDependencies ? (
                <Badge variant="outline" className="bg-amber-950/40 text-amber-300 border-amber-800 text-[10px]">
                  ⚠️ {depAnalysis.missingImages.length} Missing Asset(s)
                </Badge>
              ) : depAnalysis.hasUnsupportedDependencies ? (
                <Badge variant="outline" className="bg-amber-950/40 text-amber-300 border-amber-800 text-[10px]">
                  ⚠️ Unsupported Features
                </Badge>
              ) : depAnalysis.supportedImages.length > 0 ? (
                <Badge variant="outline" className="bg-emerald-950/40 text-emerald-300 border-emerald-800 text-[10px]">
                  ✓ {depAnalysis.supportedImages.length} Asset(s) Ready
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-neutral-800/60 text-neutral-400 border-neutral-700 text-[10px]">
                  Single-File Ready
                </Badge>
              )}

              {versions.length > 1 ? (
                <div className="flex items-center gap-1 flex-wrap">
                  {versions.map((ver, idx) => {
                    const failedVer = !isCompiledStatus(ver.compiler_status);
                    return (
                      <button
                        type="button"
                        key={ver.id}
                        disabled={isAnyActionBusy}
                        onClick={() => selectVersion(idx)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition disabled:opacity-50 ${
                          idx === currentVersionIndex
                            ? "bg-neutral-800 text-sky-300 border border-sky-600 font-bold"
                            : failedVer
                            ? "bg-red-950/30 text-red-300/80 hover:text-red-200 border border-red-900/50"
                            : "bg-neutral-950 text-neutral-400 hover:text-neutral-200 border border-neutral-800"
                        }`}
                        title={`Switch to Version ${ver.version_number} (${ver.compiler_status})`}
                      >
                        v{ver.version_number}
                      </button>
                    );
                  })}
                  {isSwitchingVersion && (
                    <InlineSpinner size="xs" className="text-sky-400 ml-1" label="Loading PDF version" />
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-neutral-500 font-mono">
                  v{activeVersion?.version_number || 1}
                </span>
              )}
            </div>
          </div>

          {/* Editor Action Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleRecompile}
              disabled={isAnyActionBusy || detectedPlaceholders.length > 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-600 transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${isCompiling ? "animate-spin motion-reduce:animate-none" : ""}`} />
              <span>{isCompiling ? "Compiling..." : "Recompile"}</span>
            </button>

            <button
              type="button"
              onClick={handleAutoFit}
              disabled={isAnyActionBusy || isOnePage || !activeVersionHasPdf}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-neutral-800 text-neutral-200 hover:bg-neutral-700 border border-neutral-700 transition disabled:opacity-50"
              title="Condenses wording by 4-6 lines using AI while preserving formatting, dates and metrics"
            >
              {isAutoFitting ? (
                <InlineSpinner size="xs" className="text-purple-400" />
              ) : (
                <Wand2 className="h-3 w-3 text-purple-400" />
              )}
              <span>{isAutoFitting ? "Compacting (AI)..." : "Auto-Fit Content (1 Page)"}</span>
            </button>

            {(activeVersion?.compiler_status === "syntax_error" ||
              activeVersion?.compiler_status === "failed") && (
              <button
                type="button"
                onClick={handleRepairSyntax}
                disabled={isAnyActionBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-red-950/50 text-red-300 border border-red-800 hover:bg-red-900/50 transition disabled:opacity-50"
              >
                {isRepairing ? (
                  <InlineSpinner size="xs" className="text-red-400" />
                ) : (
                  <Sparkles className="h-3 w-3 text-red-400" />
                )}
                <span>{isRepairing ? "Repairing..." : "Fix Syntax"}</span>
              </button>
            )}

            {hasUncompiledEdits && (
              <Badge variant="outline" className="bg-amber-950/40 text-amber-300 border-amber-700/70 text-[10px]">
                Modified (Uncompiled)
              </Badge>
            )}
          </div>

          {/* Preflight Template Diagnostics Notice */}
          {depAnalysis.diagnostics.some((d) => d.status !== "supported") && (
            <div className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-2.5 text-xs text-amber-200/90 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-[11px] text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>Preflight Template Diagnostics:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-[10px] text-amber-300/80 max-h-24 overflow-y-auto">
                {depAnalysis.diagnostics
                  .filter((d) => d.status !== "supported")
                  .map((d, idx) => (
                    <li key={idx}>
                      <span className="font-mono text-amber-200">{d.target}</span>: {d.message}{" "}
                      <span className="text-neutral-400 italic">({d.resolutionHint})</span>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {/* Persistent Private LaTeX Assets Manager */}
          <WorkspaceAssetManager
            optimizationId={optimization.id}
            texSource={latexCode}
            assets={persistentAssets}
            onAssetsChange={setPersistentAssets}
            disabled={isCompiling || isAutoFitting || isRepairing}
          />

          {/* Textarea Editor */}
          <div className="flex-1 relative min-h-[260px]">
            <textarea
              aria-label="LaTeX Source Code Editor"
              value={latexCode}
              onChange={(e) => setLatexCode(e.target.value)}
              className="w-full h-full min-h-[260px] rounded-lg border border-neutral-800 bg-neutral-950 p-3 font-mono text-[11px] text-neutral-200 focus:outline-none focus:border-sky-500 leading-relaxed resize-none"
              spellCheck={false}
            />
          </div>

          {/* Compiler Diagnostics Footer */}
          {activeVersion?.compiler_logs && (
            <div className="rounded border border-neutral-800 bg-neutral-950 p-2 text-[10px] font-mono text-neutral-400 max-h-24 overflow-y-auto">
              <span className="text-neutral-500 font-bold block mb-0.5">
                Compiler Output (v{activeVersion.version_number} • {activeVersion.compiler_status}):
              </span>
              <pre className="whitespace-pre-wrap">{activeVersion.compiler_logs}</pre>
            </div>
          )}
        </div>

        {/* Right Column: Live PDF Preview & Compliance (4 cols) */}
        <div className="lg:col-span-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 space-y-3 flex flex-col min-h-[500px] lg:h-[85vh]">
          <div className="flex items-center justify-between border-b border-neutral-800 pb-2.5 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <FileCheck className="h-4 w-4 text-emerald-400" />
              <span className="text-xs font-semibold text-neutral-200">PDF Preview</span>
            </div>

            {/* Honest Compilation & Page Count Status Badges */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {activeVersion?.compiler_status === "failed" ||
              activeVersion?.compiler_status === "syntax_error" ? (
                <Badge
                  variant="outline"
                  className="bg-red-950/40 text-red-300 border-red-800 text-[11px]"
                >
                  {activeVersion.compiler_status === "syntax_error"
                    ? "✗ Syntax Error"
                    : "✗ Compilation Failed"}
                </Badge>
              ) : activeVersion?.compiler_status === "pending" ? (
                <Badge
                  variant="outline"
                  className="bg-neutral-800 text-neutral-300 border-neutral-700 text-[11px]"
                >
                  Pending Compilation
                </Badge>
              ) : isOnePage ? (
                <Badge
                  variant="outline"
                  className="bg-emerald-950/40 text-emerald-300 border-emerald-800 text-[11px]"
                >
                  ✓ Exactly 1 Page (Verified)
                </Badge>
              ) : activeVersion?.page_count ? (
                <Badge
                  variant="outline"
                  className="bg-amber-950/40 text-amber-300 border-amber-800 text-[11px]"
                >
                  ⚠️ {activeVersion.page_count} Pages (Spill)
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="bg-neutral-800 text-neutral-300 border-neutral-700 text-[11px]"
                >
                  Unverified Page Count
                </Badge>
              )}

              <Badge variant="outline" className="text-[10px] text-sky-400 border-sky-800">
                v{activeVersion?.version_number || 1}
                {currentVersionIndex === 0 ? " (Latest)" : ""}
              </Badge>
            </div>
          </div>

          {hasUncompiledEdits && displayedPdfMatchesActive && (
            <div className="rounded border border-amber-800/60 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200">
              Preview shows compiled <span className="font-mono font-bold">v{activeVersion.version_number}</span>. Click <strong>Recompile</strong> to render your latest edits.
            </div>
          )}

          {/* Live Preview Container */}
          <div className="flex-1 min-h-[380px] rounded-lg border border-neutral-800 bg-neutral-950 overflow-hidden relative">
            {displayedPdfMatchesActive && signedPdfUrl ? (
              <iframe
                src={`${signedPdfUrl}#toolbar=0&navpanes=0`}
                className="w-full h-full min-h-[380px] border-none"
                title={`Resume PDF Preview v${activeVersion.version_number}`}
              />
            ) : !activeVersionHasPdf ? (
              <div className="flex flex-col items-center justify-center h-full min-h-[380px] p-6 text-center text-xs text-neutral-400 space-y-3">
                <AlertCircle className="h-10 w-10 text-red-400/80" />
                <div className="space-y-1 max-w-xs">
                  <p className="font-semibold text-neutral-200">
                    v{activeVersion?.version_number} did not produce a valid PDF
                  </p>
                  <p className="text-[11px] text-neutral-400">
                    {latestValidPdfVersion
                      ? `Your previous compiled artifact (v${latestValidPdfVersion.version_number}) was preserved safely.`
                      : "Fix any compilation or configuration errors and click Recompile."}
                  </p>
                </div>
                {latestValidPdfVersion && (
                  <button
                    type="button"
                    onClick={() => {
                      const validIdx = versions.findIndex((v) => v.id === latestValidPdfVersion.id);
                      if (validIdx !== -1) void selectVersion(validIdx);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-800 hover:bg-neutral-700 text-emerald-300 border border-neutral-700 transition"
                  >
                    Switch to Last Valid PDF (v{latestValidPdfVersion.version_number})
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full min-h-[380px] p-6 text-center text-xs text-neutral-500">
                <FileText className="h-10 w-10 mb-2 text-neutral-700" />
                <span>PDF preview unavailable. Click &quot;Recompile&quot; to generate artifact.</span>
              </div>
            )}
          </div>

          {/* Explanation when 2 compaction attempts exhausted and spill persists */}
          {!isOnePage &&
            activeVersion?.compiler_status === "overflow_error" &&
            overflowVersionsCount >= 2 && (
              <div className="rounded border border-amber-800/60 bg-amber-950/30 p-2 text-[10px] text-amber-300/90 leading-relaxed">
                <span className="font-semibold text-amber-200">Compaction Limit Reached:</span> Automated content compaction completed without removing factual achievements or altering template geometry. Please review and selectively condense older bullet points.
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
