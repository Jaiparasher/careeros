"use client";

import dynamic from "next/dynamic";
import { useState, useTransition, useEffect, useCallback, useRef } from "react";
import {
  Code2,
  Save,
  RotateCcw,
  Loader2,
  Check,
  Terminal,
  AlertCircle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  SUPPORTED_CODE_LANGUAGES,
  type DSAProblemSpec,
  type SupportedCodeLanguage,
} from "@/features/dsa/specs-types";
import { DEFAULT_GENERIC_STARTER_CODE } from "@/features/dsa/drafts-service";
import { saveDsaDraftAction, resetDsaDraftAction } from "@/features/dsa/actions";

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
}

type ConsoleTab = "samples" | "custom";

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

export function CodeWorkspace({
  questionId,
  spec,
  initialDrafts,
  initialLanguage,
  draftSchemaReady = true,
}: CodeWorkspaceProps) {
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
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("samples");
  const [customStdin, setCustomStdin] = useState<string>(
    spec?.sampleTests[0]?.inputText ?? ""
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, startSaving] = useTransition();
  const [isResetting, startResetting] = useTransition();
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

  // Debounced auto-save when migration 0020 is available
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

  // Support Ctrl+S / Cmd+S shortcut inside workspace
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
      </Card>

      {/* Test Cases & Output Console */}
      <Card className="border-neutral-800 bg-neutral-900 overflow-hidden">
        <div className="flex items-center justify-between border-b border-neutral-800 px-3.5 py-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-neutral-500" />
            <button
              type="button"
              onClick={() => setConsoleTab("samples")}
              className={cn(
                "px-2.5 py-1 rounded text-xs font-medium transition-colors",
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
                "px-2.5 py-1 rounded text-xs font-medium transition-colors",
                consoleTab === "custom"
                  ? "bg-neutral-800 text-neutral-100"
                  : "text-neutral-400 hover:text-neutral-200"
              )}
            >
              Custom Input
            </button>
          </div>
          <span className="text-[11px] text-neutral-500 font-mono">
            {spec ? `Limit: ${spec.timeLimitMs}ms / ${Math.round(spec.memoryLimitKb / 1024)}MB` : "Draft Mode"}
          </span>
        </div>

        <div className="p-3.5 space-y-3 text-xs">
          {consoleTab === "samples" ? (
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
                No automated sample test suite is attached to this custom/external question yet. Your code drafts still persist across languages.
              </p>
            )
          ) : (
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
