"use client";

import { useState, useMemo } from "react";
import { Plus, Check, FileCode, AlertCircle, Upload, AlertTriangle, CheckCircle2 } from "lucide-react";
import { saveMasterTemplateAction } from "@/features/optimizer/actions";
import { ResumeLatexTemplateRow } from "@/features/optimizer/schema";
import { analyzeLatexDependencies } from "@/features/optimizer/dependency-analyzer";

interface TemplateManagerModalProps {
  onTemplateCreated?: (template: ResumeLatexTemplateRow) => void;
}

export function TemplateManagerModal({ onTemplateCreated }: TemplateManagerModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rawTex, setRawTex] = useState("");
  const [isDefault, setIsDefault] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preflight = useMemo(() => {
    if (!rawTex.trim()) return null;
    return analyzeLatexDependencies(rawTex);
  }, [rawTex]);

  async function handleTexFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!/\.(tex|ltx|txt)$/i.test(file.name)) {
      setError("Please select a valid Overleaf LaTeX source file (.tex or .ltx).");
      return;
    }

    if (file.size > 500_000) {
      setError("Template .tex file exceeds maximum size limit (500 KB).");
      return;
    }

    const content = await file.text();
    setRawTex(content);
    if (!name.trim()) {
      setName(file.name.replace(/\.(tex|ltx|txt)$/i, ""));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const res = await saveMasterTemplateAction({
        name,
        description,
        raw_tex: rawTex,
        is_default: isDefault,
        category: "software_engineering",
      });

      if (!res.success || !res.template) {
        setError(res.error || "Failed to save template");
        return;
      }

      if (onTemplateCreated) {
        onTemplateCreated(res.template);
      }

      setIsOpen(false);
      setName("");
      setDescription("");
      setRawTex("");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-800 text-neutral-100 hover:bg-neutral-700 border border-neutral-700 transition shadow-sm"
      >
        <Plus className="h-3.5 w-3.5 text-emerald-400" />
        <span>Import / Paste Overleaf .TEX</span>
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="template-modal-title"
        >
          <div className="w-full max-w-3xl rounded-xl border border-neutral-800 bg-neutral-950 p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2">
                <FileCode className="h-5 w-5 text-emerald-400" />
                <h3 id="template-modal-title" className="text-base font-bold text-neutral-100">
                  Import Overleaf Master LaTeX Template
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close template modal"
                onClick={() => setIsOpen(false)}
                className="text-neutral-400 hover:text-neutral-200 text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-neutral-400">
              Upload your Overleaf <code className="text-neutral-300">.tex</code> file or paste raw LaTeX source below. CareerOS locks your preamble, fonts, and custom macros byte-for-byte while optimizing only the document body.
            </p>

            {error && (
              <div className="rounded-lg border border-red-800/80 bg-red-950/30 p-3 text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label htmlFor="tpl-name" className="text-xs font-medium text-neutral-300">
                    Template Name
                  </label>
                  <input
                    id="tpl-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. My Overleaf SDE Resume 2026"
                    className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="tpl-description" className="text-xs font-medium text-neutral-300">
                    Description (Optional)
                  </label>
                  <input
                    id="tpl-description"
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Primary resume for distributed systems roles"
                    className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-xs text-neutral-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <label htmlFor="tpl-raw-tex" className="text-xs font-medium text-neutral-300">
                    Raw LaTeX Source (.tex)
                  </label>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-700 cursor-pointer transition">
                    <Upload className="h-3 w-3 text-emerald-400" />
                    <span>Upload .TEX File</span>
                    <input
                      type="file"
                      accept=".tex,.ltx,.txt"
                      onChange={handleTexFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>

                <textarea
                  id="tpl-raw-tex"
                  required
                  rows={12}
                  value={rawTex}
                  onChange={(e) => setRawTex(e.target.value)}
                  placeholder="\documentclass[letterpaper,11pt]{article}&#10;\usepackage{sourcesanspro}&#10;...&#10;\begin{document}&#10;...&#10;\end{document}"
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-900 p-3 font-mono text-[11px] text-neutral-200 focus:outline-none focus:border-emerald-500 leading-relaxed"
                />
              </div>

              {preflight && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                    preflight.hasUnsafeDependencies || preflight.hasUnsupportedDependencies
                      ? "border-red-800/80 bg-red-950/25 text-red-200"
                      : preflight.missingImages.length > 0
                      ? "border-amber-800/70 bg-amber-950/20 text-amber-200"
                      : "border-emerald-800/60 bg-emerald-950/20 text-emerald-200"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                    {preflight.hasUnsafeDependencies || preflight.hasUnsupportedDependencies ? (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                        <span>Incompatible Template Dependency Detected:</span>
                      </>
                    ) : preflight.missingImages.length > 0 ? (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span>Local Image Assets Detected ({preflight.missingImages.length}):</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                        <span>Single-file Overleaf compatibility verified</span>
                      </>
                    )}
                  </div>

                  {preflight.diagnostics
                    .filter((d) => d.status !== "supported")
                    .map((d, i) => (
                      <p key={i} className="text-[11px] opacity-90">
                        <span className="font-mono font-semibold">{d.target}</span>: {d.message}{" "}
                        <span className="italic opacity-80">{d.resolutionHint}</span>
                      </p>
                    ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isDefault"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="rounded border-neutral-800 bg-neutral-900 text-emerald-500 focus:ring-0"
                />
                <label htmlFor="isDefault" className="text-xs text-neutral-300">
                  Set as my primary default template for future optimizations
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-neutral-800">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-neutral-400 hover:text-neutral-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    Boolean(preflight?.hasUnsafeDependencies || preflight?.hasUnsupportedDependencies)
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{isSubmitting ? "Saving..." : "Save Template"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
