"use client";

import dynamic from "next/dynamic";
import { useState, useTransition, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Code2,
  Save,
  RotateCcw,
  Loader2,
  Check,
  Terminal,
  AlertCircle,
  Play,
  Send,
  History,
  CheckCircle2,
  XCircle,
  Sparkles,
  Mic,
  Lightbulb,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  SUPPORTED_CODE_LANGUAGES,
  type DSAProblemSpec,
  type SupportedCodeLanguage,
} from "@/features/dsa/specs-types";
import { DEFAULT_GENERIC_STARTER_CODE } from "@/features/dsa/drafts-service";
import {
  saveDsaDraftAction,
  resetDsaDraftAction,
  executeDsaCodeAction,
  requestDsaAiHintAction,
  requestDsaCodeReviewAction,
  startDsaVoiceDefenseAction,
} from "@/features/dsa/actions";
import type {
  DsaSubmissionRow,
  ExecuteSubmissionResponse,
} from "@/features/dsa/submission-service";
import type {
  DsaAiHintResponse,
  DsaAiReviewResponse,
} from "@/features/dsa/ai-coach";

const DynamicCodeEditorPane = dynamic(
  () => import("./code-editor-pane").then((mod) => mod.CodeEditorPane),
  {
    ssr: false,
    loading: () => (
      <div className="h-[440px] flex items-center justify-center bg-neutral-950 text-xs text-neutral-500 font-mono">
        Loading CodeMirror workspace...
      </div>
    ),
  }
);

interface CodeWorkspaceProps {
  questionId: string;
  spec: DSAProblemSpec | null;
  initialDrafts: Partial<Record<SupportedCodeLanguage, string>>;
  initialLanguage?: SupportedCodeLanguage | null;
  draftSchemaReady?: boolean;
  runnerConfigured?: boolean;
  aiConfigured?: boolean;
  initialSubmissions?: DsaSubmissionRow[];
  submissionsSchemaReady?: boolean;
}

type ConsoleTab = "samples" | "custom" | "output" | "submissions" | "coach";

function buildInitialBuffers(
  spec: DSAProblemSpec | null,
  initialDrafts: Partial<Record<SupportedCodeLanguage, string>>
): Record<SupportedCodeLanguage, string> {
  const starter = spec?.starterCode ?? DEFAULT_GENERIC_STARTER_CODE;
  return {
    Java: initialDrafts.Java ?? starter.Java ?? DEFAULT_GENERIC_STARTER_CODE.Java,
    "C++": initialDrafts["C++"] ?? starter["C++"] ?? DEFAULT_GENERIC_STARTER_CODE["C++"],
    Python: initialDrafts.Python ?? starter.Python ?? DEFAULT_GENERIC_STARTER_CODE.Python,
    JavaScript:
      initialDrafts.JavaScript ??
      starter.JavaScript ??
      DEFAULT_GENERIC_STARTER_CODE.JavaScript,
  };
}

function verdictBadgeStyle(verdict: string): string {
  switch (verdict) {
    case "accepted":
      return "bg-green-500/15 text-green-300 border-green-700/60";
    case "wrong_answer":
      return "bg-red-500/15 text-red-300 border-red-700/60";
    case "compile_error":
    case "runtime_error":
      return "bg-orange-500/15 text-orange-300 border-orange-700/60";
    case "time_limit_exceeded":
    case "memory_limit_exceeded":
      return "bg-amber-500/15 text-amber-300 border-amber-700/60";
    default:
      return "bg-neutral-800 text-neutral-300 border-neutral-700";
  }
}

function verdictLabel(verdict: string): string {
  switch (verdict) {
    case "accepted":
      return "Accepted";
    case "wrong_answer":
      return "Wrong Answer";
    case "compile_error":
      return "Compile Error";
    case "runtime_error":
      return "Runtime Error";
    case "time_limit_exceeded":
      return "Time Limit Exceeded";
    case "memory_limit_exceeded":
      return "Memory Limit Exceeded";
    default:
      return "Runner Error";
  }
}

export function CodeWorkspace({
  questionId,
  spec,
  initialDrafts,
  initialLanguage,
  draftSchemaReady = true,
  runnerConfigured = false,
  aiConfigured = false,
  initialSubmissions = [],
  submissionsSchemaReady = true,
}: CodeWorkspaceProps) {
  const router = useRouter();
  const starterTemplates = spec?.starterCode ?? DEFAULT_GENERIC_STARTER_CODE;
  const [language, setLanguage] = useState<SupportedCodeLanguage>(
    initialLanguage ?? "Java"
  );
  const [buffers, setBuffers] = useState<Record<SupportedCodeLanguage, string>>(() =>
    buildInitialBuffers(spec, initialDrafts)
  );
  const [dirtyLanguages, setDirtyLanguages] = useState<Set<SupportedCodeLanguage>>(
    () => new Set()
  );
  const [fontSize, setFontSize] = useState<number>(14);
  const [hintUsed, setHintUsed] = useState<boolean>(false);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("samples");
  const [customStdin, setCustomStdin] = useState<string>(
    spec?.sampleTests[0]?.inputText ?? ""
  );
  const [lastResult, setLastResult] = useState<ExecuteSubmissionResponse | null>(null);
  const [submissions, setSubmissions] = useState<DsaSubmissionRow[]>(initialSubmissions);
  const [aiHint, setAiHint] = useState<DsaAiHintResponse | null>(null);
  const [aiReview, setAiReview] = useState<DsaAiReviewResponse | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();
  const [isResetting, startResetting] = useTransition();
  const [isExecuting, startExecuting] = useTransition();
  const [isCoaching, startCoaching] = useTransition();
  const [isStartingVoice, startVoiceDefense] = useTransition();
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentCode = buffers[language];
  const isDirty = dirtyLanguages.has(language);

  const persistDraft = useCallback(
    (targetLang: SupportedCodeLanguage, codeToSave: string) => {
      setErrorMessage(null);
      startSaving(async () => {
        const res = await saveDsaDraftAction({
          questionId,
          language: targetLang,
          code: codeToSave,
        });
        if (!res.success) {
          setErrorMessage(res.error);
          return;
        }
        setDirtyLanguages((prev) => {
          const next = new Set(prev);
          next.delete(targetLang);
          return next;
        });
        setStatusMessage(`Saved ${targetLang} draft`);
        setTimeout(() => setStatusMessage(null), 2000);
      });
    },
    [questionId]
  );

  function handleCodeChange(nextValue: string) {
    setBuffers((prev) => ({ ...prev, [language]: nextValue }));
    setDirtyLanguages((prev) => {
      const next = new Set(prev);
      next.add(language);
      return next;
    });
    setErrorMessage(null);

    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    if (draftSchemaReady) {
      const activeLang = language;
      autoSaveTimerRef.current = setTimeout(() => {
        persistDraft(activeLang, nextValue);
      }, 1500);
    }
  }

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
        persistDraft(language, buffers[language]);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [buffers, language, persistDraft]);

  function handleResetStarter() {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    const starter = starterTemplates[language] ?? DEFAULT_GENERIC_STARTER_CODE[language];
    setErrorMessage(null);
    setBuffers((prev) => ({ ...prev, [language]: starter }));
    setDirtyLanguages((prev) => {
      const next = new Set(prev);
      next.delete(language);
      return next;
    });

    if (draftSchemaReady) {
      startResetting(async () => {
        const res = await resetDsaDraftAction({ questionId, language });
        if (!res.success) {
          setErrorMessage(res.error);
          return;
        }
        setStatusMessage(`Reset ${language} to starter template`);
        setTimeout(() => setStatusMessage(null), 2000);
      });
    } else {
      setStatusMessage(`Reset ${language} buffer`);
      setTimeout(() => setStatusMessage(null), 2000);
    }
  }

  function handleExecute(mode: "run" | "submit", useCustomInput = false) {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setErrorMessage(null);

    startExecuting(async () => {
      if (draftSchemaReady) {
        await saveDsaDraftAction({ questionId, language, code: currentCode });
      }
      const res = await executeDsaCodeAction({
        questionId,
        language,
        code: currentCode,
        mode,
        customInput: useCustomInput ? customStdin : undefined,
        hintUsed,
      });

      if (!res.success) {
        setErrorMessage(res.error);
        setConsoleTab("output");
        return;
      }

      setLastResult(res.data);
      setConsoleTab("output");

      if (!useCustomInput) {
        const syntheticRow: DsaSubmissionRow = {
          id: res.data.submissionId ?? `local-${Date.now()}`,
          user_id: "",
          question_id: questionId,
          attempt_id: null,
          language,
          source_code: currentCode,
          submission_type: mode,
          verdict: res.data.verdict,
          passed_count: res.data.passedCount,
          total_count: res.data.totalCount,
          runtime_ms: res.data.runtimeMs,
          memory_kb: null,
          stderr_excerpt: res.data.stderrExcerpt,
          failed_case_index: res.data.failedCaseIndex,
          created_at: new Date().toISOString(),
        };
        setSubmissions((prev) => [syntheticRow, ...prev.slice(0, 19)]);
      }

      if (mode === "submit") {
        router.refresh();
      }
    });
  }

  function handleRequestAiHint() {
    setErrorMessage(null);
    startCoaching(async () => {
      const diag = lastResult
        ? `${lastResult.verdict}: ${lastResult.passedCount}/${lastResult.totalCount} (${lastResult.stderrExcerpt ?? ""})`
        : undefined;
      const res = await requestDsaAiHintAction({
        questionId,
        language,
        code: currentCode,
        diagnostic: diag,
      });
      if (!res.success) {
        setErrorMessage(res.error);
        return;
      }
      setHintUsed(true);
      setAiHint(res.data);
      setConsoleTab("coach");
    });
  }

  function handleRequestAiReview() {
    setErrorMessage(null);
    startCoaching(async () => {
      const diag = lastResult
        ? `${lastResult.verdict}: ${lastResult.passedCount}/${lastResult.totalCount} (${lastResult.stderrExcerpt ?? ""})`
        : undefined;
      const res = await requestDsaCodeReviewAction({
        questionId,
        language,
        code: currentCode,
        diagnostic: diag,
      });
      if (!res.success) {
        setErrorMessage(res.error);
        return;
      }
      setAiReview(res.data);
      setConsoleTab("coach");
    });
  }

  function handleStartVoiceDefense() {
    setErrorMessage(null);
    startVoiceDefense(async () => {
      const res = await startDsaVoiceDefenseAction({
        questionId,
        language,
        code: currentCode,
      });
      if (!res.success) {
        setErrorMessage(res.error);
        return;
      }
      router.push(`/interview/${res.data.sessionId}`);
    });
  }

  return (
    <div className="space-y-4">
      <Card className="border-neutral-800 bg-neutral-900 overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-neutral-800 bg-neutral-900/95">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-300 mr-1">
              <Code2 className="h-4 w-4 text-blue-400" />
              Code Editor
            </span>

            <label className="sr-only" htmlFor="dsa-lang-select">
              Programming language
            </label>
            <select
              id="dsa-lang-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SupportedCodeLanguage)}
              className="rounded-md border border-neutral-700 bg-neutral-800 px-2.5 py-1 text-xs font-mono text-neutral-100 focus:border-blue-600 focus:outline-none"
            >
              {SUPPORTED_CODE_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>

            <label className="sr-only" htmlFor="dsa-fontsize-select">
              Editor font size
            </label>
            <select
              id="dsa-fontsize-select"
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="rounded-md border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs font-mono text-neutral-300 focus:border-blue-600 focus:outline-none"
            >
              <option value={13}>13px</option>
              <option value={14}>14px</option>
              <option value={15}>15px</option>
            </select>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {statusMessage && (
              <span className="text-[11px] text-green-400 inline-flex items-center gap-1">
                <Check className="h-3 w-3" />
                {statusMessage}
              </span>
            )}
            {!statusMessage && isDirty && (
              <span className="text-[11px] text-amber-400">Unsaved edits</span>
            )}

            <button
              type="button"
              onClick={() => {
                if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
                persistDraft(language, currentCode);
              }}
              disabled={isSaving}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 px-2.5 py-1 text-xs text-neutral-200 transition-colors disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
              ) : (
                <Save className="h-3.5 w-3.5 text-blue-400" />
              )}
              Save Draft
            </button>

            <button
              type="button"
              onClick={handleResetStarter}
              disabled={isResetting}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-2.5 py-1 text-xs text-neutral-400 hover:text-neutral-200 transition-colors disabled:opacity-50"
            >
              {isResetting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Reset
            </button>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="px-3.5 py-2 border-b border-red-900/60 bg-red-950/40 text-xs text-red-300 flex items-center gap-2"
          >
            <AlertCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <DynamicCodeEditorPane
          language={language}
          value={currentCode}
          onChange={handleCodeChange}
          fontSize={fontSize}
        />

        {/* Execution Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-t border-neutral-800 bg-neutral-900">
          <div className="flex items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 text-neutral-400 cursor-pointer">
              <input
                type="checkbox"
                checked={hintUsed}
                onChange={(e) => setHintUsed(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-neutral-600 bg-neutral-800 accent-blue-500"
              />
              <span>Hint used</span>
            </label>
            {!runnerConfigured && (
              <span className="text-[11px] text-amber-400/90">
                Sandbox worker offline (`DSA_RUNNER_WORKER_URL` unset)
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleRequestAiHint}
              disabled={isCoaching || !aiConfigured}
              title={aiConfigured ? "Get a non-spoiler AI nudge" : "Configure GEMINI_API_KEY to enable AI hints"}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-2.5 py-1.5 text-xs text-amber-300 transition-colors disabled:opacity-45"
            >
              {isCoaching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lightbulb className="h-3.5 w-3.5" />
              )}
              AI Hint
            </button>

            <button
              type="button"
              onClick={handleRequestAiReview}
              disabled={isCoaching || !aiConfigured}
              title={aiConfigured ? "Request AI code & complexity review" : "Configure GEMINI_API_KEY to enable AI review"}
              className="inline-flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-2.5 py-1.5 text-xs text-purple-300 transition-colors disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Review
            </button>

            <button
              type="button"
              onClick={handleStartVoiceDefense}
              disabled={isStartingVoice}
              title="Open CareerOS Voice Interview Studio to defend your solution and Big-O aloud"
              className="inline-flex items-center gap-1 rounded-md border border-blue-700/60 bg-blue-950/30 hover:bg-blue-950/50 px-2.5 py-1.5 text-xs font-medium text-blue-300 transition-colors disabled:opacity-50"
            >
              {isStartingVoice ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
              Defend Aloud
            </button>

            {spec && (
              <button
                type="button"
                onClick={() => handleExecute("run", false)}
                disabled={isExecuting || !runnerConfigured}
                className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 hover:bg-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-100 transition-colors disabled:opacity-50"
              >
                {isExecuting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                ) : (
                  <Play className="h-3.5 w-3.5 text-blue-400" />
                )}
                Run Samples
              </button>
            )}

            <button
              type="button"
              onClick={() => handleExecute("run", true)}
              disabled={isExecuting || !runnerConfigured}
              className="inline-flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-200 transition-colors disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5 text-cyan-400" />
              Run Custom
            </button>

            {spec && (
              <button
                type="button"
                onClick={() => handleExecute("submit", false)}
                disabled={isExecuting || !runnerConfigured}
                className="inline-flex items-center gap-1.5 rounded-md bg-green-600 hover:bg-green-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors disabled:opacity-50"
              >
                {isExecuting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Submit
              </button>
            )}
          </div>
        </div>
      </Card>

      {/* Test Cases, Results & Submission History Console */}
      <Card className="border-neutral-800 bg-neutral-900 overflow-hidden">
        <div className="flex items-center justify-between border-b border-neutral-800 px-3.5 py-2 overflow-x-auto">
          <div className="flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 text-neutral-500 shrink-0 mr-1" />
            <button
              type="button"
              onClick={() => setConsoleTab("samples")}
              className={cn(
                "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                consoleTab === "samples"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              Sample Tests {spec ? `(${spec.sampleTests.length})` : ""}
            </button>
            <button
              type="button"
              onClick={() => setConsoleTab("custom")}
              className={cn(
                "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                consoleTab === "custom"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              Custom Input
            </button>
            <button
              type="button"
              onClick={() => setConsoleTab("output")}
              className={cn(
                "px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                consoleTab === "output"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              Result
            </button>
            <button
              type="button"
              onClick={() => setConsoleTab("submissions")}
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                consoleTab === "submissions"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              <History className="h-3 w-3" />
              Submissions ({submissions.length})
            </button>
            <button
              type="button"
              onClick={() => setConsoleTab("coach")}
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap",
                consoleTab === "coach"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              <Sparkles className="h-3 w-3 text-purple-400" />
              AI Coach
            </button>
          </div>
          <span className="hidden sm:inline text-[11px] text-neutral-500 font-mono">
            {spec ? `Limit: ${spec.timeLimitMs}ms / ${Math.round(spec.memoryLimitKb / 1024)}MB` : "Draft Mode"}
          </span>
        </div>

        <div className="p-3.5 space-y-3 text-xs">
          {consoleTab === "samples" && (
            spec && spec.sampleTests.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {spec.sampleTests.map((tc) => (
                  <div
                    key={tc.orderIndex}
                    className="rounded border border-neutral-800 bg-neutral-950/60 p-2.5 font-mono space-y-1"
                  >
                    <div className="text-neutral-500">Sample #{tc.orderIndex + 1}</div>
                    <pre className="text-neutral-300 whitespace-pre-wrap break-all">
                      {tc.inputText}
                    </pre>
                    <div className="text-green-400">Expected: {tc.expectedOutput}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-neutral-500">
                No automated sample test suite is attached to this custom/external question yet. Your code drafts still persist across languages, and you can run raw custom stdin using Run Custom.
              </p>
            )
          )}

          {consoleTab === "custom" && (
            <div className="space-y-2">
              <label htmlFor="dsa-custom-stdin" className="text-neutral-400 block">
                Custom Test Input (stdin format matching Description sample cases)
              </label>
              <textarea
                id="dsa-custom-stdin"
                rows={4}
                value={customStdin}
                onChange={(e) => setCustomStdin(e.target.value)}
                placeholder="Enter test input lines..."
                className="w-full rounded-md border border-neutral-800 bg-neutral-950 p-2.5 font-mono text-xs text-neutral-100 placeholder:text-neutral-600 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {consoleTab === "output" && (
            lastResult ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-neutral-800">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className={cn("font-medium", verdictBadgeStyle(lastResult.verdict))}
                    >
                      {verdictLabel(lastResult.verdict)}
                    </Badge>
                    <span className="font-mono text-neutral-300">
                      {lastResult.passedCount}/{lastResult.totalCount} cases passed
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-neutral-400 font-mono">
                    {typeof lastResult.runtimeMs === "number" && (
                      <span>{lastResult.runtimeMs} ms</span>
                    )}
                    {lastResult.revisionScheduledFor && (
                      <span className="text-green-400">
                        Next revision: {lastResult.revisionScheduledFor}
                      </span>
                    )}
                  </div>
                </div>

                {lastResult.customStdout !== undefined && (
                  <div className="rounded border border-neutral-800 bg-neutral-950 p-2.5 font-mono space-y-1">
                    <div className="text-neutral-500">Stdout</div>
                    <pre className="text-neutral-200 whitespace-pre-wrap">
                      {lastResult.customStdout || "(empty stdout)"}
                    </pre>
                  </div>
                )}

                {lastResult.stderrExcerpt && (
                  <pre className="rounded border border-orange-900/50 bg-orange-950/30 p-2.5 font-mono text-orange-200 whitespace-pre-wrap overflow-x-auto">
                    {lastResult.stderrExcerpt}
                  </pre>
                )}

                {lastResult.mode === "submit" &&
                  lastResult.failedCaseIndex !== null &&
                  lastResult.verdict !== "accepted" && (
                    <p className="text-neutral-400">
                      First failure occurred at test case #{lastResult.failedCaseIndex + 1} (hidden inputs stay protected server-side).
                    </p>
                  )}

                {lastResult.caseResults.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {lastResult.caseResults.map((c) => (
                      <div
                        key={c.orderIndex}
                        className="rounded border border-neutral-800 bg-neutral-950/60 p-2.5 font-mono space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-neutral-400">Sample #{c.orderIndex + 1}</span>
                          {c.passed ? (
                            <span className="text-green-400 inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" /> Passed ({c.runtimeMs}ms)
                            </span>
                          ) : (
                            <span className="text-red-400 inline-flex items-center gap-1">
                              <XCircle className="h-3 w-3" /> {c.status}
                            </span>
                          )}
                        </div>
                        <div className="text-neutral-400">
                          Expected: <span className="text-green-300">{c.expectedOutput}</span>
                        </div>
                        <div className="text-neutral-400">
                          Actual: <span className="text-neutral-200">{c.actualOutput || "(empty)"}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {lastResult.persistenceWarning && (
                  <p className="text-amber-400">{lastResult.persistenceWarning}</p>
                )}
              </div>
            ) : (
              <p className="text-neutral-500">
                Run Samples, Run Custom, or Submit your solution to view execution diagnostics here.
              </p>
            )
          )}

          {consoleTab === "submissions" && (
            submissions.length === 0 ? (
              <p className="text-neutral-500">
                No code submissions recorded for this problem yet.
                {!submissionsSchemaReady && (
                  <span className="block mt-1 text-amber-400/90">
                    Run migration <code>0021_dsa_hidden_tests_and_submissions.sql</code> on Supabase to persist submission history.
                  </span>
                )}
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded border border-neutral-800 bg-neutral-950/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2">
                      <Badge
                        variant="outline"
                        className={cn("text-[11px]", verdictBadgeStyle(sub.verdict))}
                      >
                        {verdictLabel(sub.verdict)}
                      </Badge>
                      <span className="font-mono text-neutral-300">{sub.language}</span>
                      <span className="text-neutral-500 uppercase text-[10px]">
                        {sub.submission_type}
                      </span>
                      <span className="font-mono text-neutral-400">
                        {sub.passed_count}/{sub.total_count}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {typeof sub.runtime_ms === "number" && (
                        <span className="font-mono text-neutral-400">{sub.runtime_ms}ms</span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setLanguage(sub.language);
                          setBuffers((prev) => ({ ...prev, [sub.language]: sub.source_code }));
                          setDirtyLanguages((prev) => {
                            const next = new Set(prev);
                            next.add(sub.language);
                            return next;
                          });
                        }}
                        className="text-blue-400 hover:text-blue-300 underline"
                      >
                        Load Code
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {consoleTab === "coach" && (
            <div className="space-y-4">
              {!aiHint && !aiReview && (
                <div className="space-y-2 text-neutral-400">
                  <p>
                    Click <strong className="text-amber-300">AI Hint</strong> for a non-spoiler conceptual nudge, <strong className="text-purple-300">AI Review</strong> for Big-O and Java Backend idiomatic feedback, or <strong className="text-blue-300">Defend Aloud</strong> to launch CareerOS&apos;s voice interview studio for this problem.
                  </p>
                  {!aiConfigured && (
                    <p className="text-[11px] text-amber-400">
                      AI Hint and AI Review require <code>GEMINI_API_KEY</code> on the server; voice-session creation works immediately via existing Voice Studio routes.
                    </p>
                  )}
                </div>
              )}

              {aiHint && (
                <div className="rounded-md border border-amber-800/50 bg-amber-950/20 p-3 space-y-2">
                  <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                    <Lightbulb className="h-3.5 w-3.5" />
                    AI Hint: {aiHint.nudgeTitle}
                  </div>
                  <p className="text-neutral-200 leading-relaxed">{aiHint.conceptualDirection}</p>
                  <div className="text-neutral-300">
                    <span className="text-amber-400 font-medium">Check yourself:</span>{" "}
                    {aiHint.nextStepQuestion}
                  </div>
                  <div className="text-neutral-400">
                    <span className="text-amber-400 font-medium">Edge case:</span>{" "}
                    {aiHint.edgeCaseToConsider}
                  </div>
                </div>
              )}

              {aiReview && (
                <div className="rounded-md border border-purple-800/50 bg-purple-950/20 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-purple-900/40">
                    <span className="text-xs font-semibold text-purple-300 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5" />
                      AI Code Review ({aiReview.rubricScore}/10)
                    </span>
                    <div className="flex gap-2 font-mono text-[11px]">
                      <Badge variant="outline" className="border-green-700/50 text-green-300">
                        Time: {aiReview.estimatedTimeComplexity}
                      </Badge>
                      <Badge variant="outline" className="border-blue-700/50 text-blue-300">
                        Space: {aiReview.estimatedSpaceComplexity}
                      </Badge>
                    </div>
                  </div>
                  <p className="text-neutral-200 leading-relaxed">{aiReview.correctnessSummary}</p>
                  {aiReview.strengths.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase text-green-400 mb-1">
                        Strengths
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-neutral-300">
                        {aiReview.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiReview.bugsOrEdgeCases.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase text-orange-400 mb-1">
                        Edge Cases &amp; Risks
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-orange-200/80">
                        {aiReview.bugsOrEdgeCases.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiReview.idiomaticImprovements.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase text-blue-400 mb-1">
                        Idiomatic / Backend Refinements
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-neutral-300">
                        {aiReview.idiomaticImprovements.map((imp, idx) => (
                          <li key={idx}>{imp}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {!draftSchemaReady && (
            <p className="text-[11px] text-amber-400/90">
              Note: Run migration <code>0020_dsa_code_drafts.sql</code> on Supabase to persist code drafts across reloads.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}
