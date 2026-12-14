"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Star, Trash2, CheckCircle2, AlertCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ResumeLatexTemplateRow } from "@/features/optimizer/schema";
import {
  setDefaultTemplateAction,
  deleteTemplateAction,
} from "@/features/optimizer/actions";

interface TemplateLibraryListProps {
  templates: ResumeLatexTemplateRow[];
}

export function TemplateLibraryList({ templates }: TemplateLibraryListProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const hasCustomDefault = templates.some((t) => !t.is_system && t.is_default);

  async function handleSetDefault(tpl: ResumeLatexTemplateRow) {
    setBusyId(tpl.id);
    setFeedback(null);
    try {
      const res = await setDefaultTemplateAction(tpl.id);
      if (!res.success) {
        setFeedback({ type: "error", text: res.error || "Failed to set default template." });
      } else {
        setFeedback({ type: "success", text: `"${tpl.name}" set as your primary default template.` });
        router.refresh();
      }
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(tpl: ResumeLatexTemplateRow) {
    if (!window.confirm(`Delete custom Overleaf template "${tpl.name}"?`)) {
      return;
    }

    setBusyId(tpl.id);
    setFeedback(null);
    try {
      const res = await deleteTemplateAction(tpl.id);
      if (!res.success) {
        setFeedback({ type: "error", text: res.error || "Failed to delete template." });
      } else {
        setFeedback({ type: "success", text: `Deleted template "${tpl.name}".` });
        router.refresh();
      }
    } catch (err: unknown) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-3 pt-4 border-t border-neutral-800">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="text-sm font-semibold text-neutral-300 flex items-center gap-2">
          <FileText className="h-4 w-4 text-emerald-400" />
          <span>Active Master Overleaf Templates ({templates.length})</span>
        </h3>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs flex items-center gap-2 ${
            feedback.type === "error"
              ? "border-red-800/80 bg-red-950/30 text-red-300"
              : "border-emerald-800/80 bg-emerald-950/30 text-emerald-300"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {templates.length === 0 ? (
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-6 text-center text-xs text-neutral-400">
          No LaTeX templates found. Use &quot;Import / Paste Overleaf LaTeX&quot; above to add your master template.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {templates.map((tpl) => {
            const isEffectiveDefault = tpl.is_system
              ? !hasCustomDefault && tpl.is_default
              : tpl.is_default;
            const isBusy = busyId === tpl.id;

            return (
              <div
                key={tpl.id}
                className="rounded-lg border border-neutral-800 bg-neutral-950 p-3.5 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-neutral-200">{tpl.name}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isEffectiveDefault && (
                        <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]">
                          Default
                        </Badge>
                      )}
                      {tpl.is_system ? (
                        <Badge variant="outline" className="text-neutral-400 border-neutral-800 text-[10px]">
                          Starter
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-sky-300 border-sky-900/70 text-[10px]">
                          Custom
                        </Badge>
                      )}
                    </div>
                  </div>
                  <p className="text-[11px] text-neutral-400 line-clamp-2">
                    {tpl.description || "Overleaf LaTeX template with locked preamble."}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-900">
                  {!isEffectiveDefault && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleSetDefault(tpl)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-300 border border-neutral-800 transition disabled:opacity-50"
                    >
                      <Star className="h-3 w-3 text-amber-400" />
                      <span>{isBusy ? "Updating..." : "Set as Default"}</span>
                    </button>
                  )}

                  {!tpl.is_system && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDelete(tpl)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-neutral-400 hover:text-red-300 hover:bg-red-950/30 border border-transparent hover:border-red-900/50 transition disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
