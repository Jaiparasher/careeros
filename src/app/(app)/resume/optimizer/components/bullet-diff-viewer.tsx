"use client";

import { useState } from "react";
import { ArrowRight, Tag, Check, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { BulletDiffItem } from "@/features/optimizer/schema";

interface BulletDiffViewerProps {
  diffItems: BulletDiffItem[] | Record<string, unknown>[];
}

export function BulletDiffViewer({ diffItems }: BulletDiffViewerProps) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const items = diffItems as BulletDiffItem[];

  if (!items || items.length === 0) {
    return (
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 text-center text-xs text-neutral-400">
        No bullet point modifications recorded for this version.
      </div>
    );
  }

  function handleCopy(text: string, index: number) {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  }

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5 space-y-4">
      <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-neutral-200">
            Bullet Rewriting Diff (Google X-Y-Z Format)
          </h3>
        </div>
        <Badge variant="outline" className="text-xs text-neutral-400 border-neutral-800">
          {items.length} Bullet{items.length > 1 ? "s" : ""} Optimized
        </Badge>
      </div>

      <div className="space-y-4">
        {items.map((item, index) => (
          <div
            key={index}
            className="rounded-lg border border-neutral-800/80 bg-neutral-950/60 p-4 space-y-3"
          >
            {/* Section Tag */}
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-neutral-400 uppercase tracking-wider text-[10px]">
                Section: {item.section || "Experience"}
              </span>
              <button
                onClick={() => handleCopy(item.proposed, index)}
                className="inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-emerald-400 transition"
              >
                {copiedIndex === index ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span className="text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>Copy Proposed</>
                )}
              </button>
            </div>

            {/* Before / After Comparison */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Original */}
              <div className="rounded border border-red-950/60 bg-red-950/10 p-3 space-y-1">
                <span className="text-[10px] font-bold text-red-400 uppercase tracking-wider">
                  Original Bullet
                </span>
                <p className="text-neutral-300 leading-relaxed">{item.original}</p>
              </div>

              {/* Proposed */}
              <div className="rounded border border-emerald-950/60 bg-emerald-950/10 p-3 space-y-1">
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                  <span>Optimized Bullet</span>
                  <ArrowRight className="h-3 w-3" />
                </span>
                <p className="text-emerald-200 font-medium leading-relaxed">
                  {item.proposed}
                </p>
              </div>
            </div>

            {/* Optimization Rationale */}
            {item.reason && (
              <p className="text-[11px] text-neutral-400 italic">
                <span className="font-semibold text-neutral-300 not-italic">Rationale: </span>
                {item.reason}
              </p>
            )}

            {/* Preserved Metrics Tags */}
            {item.metricsPreservedOrAdded?.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-neutral-900">
                <span className="text-[10px] text-neutral-500 flex items-center gap-1">
                  <Tag className="h-3 w-3" /> Preserved Scale Metrics:
                </span>
                {item.metricsPreservedOrAdded.map((metric, mIdx) => (
                  <Badge
                    key={mIdx}
                    variant="outline"
                    className="bg-neutral-900 text-sky-300 border-sky-800/40 text-[10px] px-1.5 py-0"
                  >
                    {metric}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
