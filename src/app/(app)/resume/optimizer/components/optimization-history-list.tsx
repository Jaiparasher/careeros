"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Search, ArrowRight, Briefcase, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ResumeOptimizationRow } from "@/features/optimizer/schema";

interface OptimizationHistoryListProps {
  runs: ResumeOptimizationRow[];
}

export function OptimizationHistoryList({ runs }: OptimizationHistoryListProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return runs.filter((run) => {
      if (statusFilter !== "all" && run.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        run.company_name.toLowerCase().includes(q) ||
        run.target_role.toLowerCase().includes(q)
      );
    });
  }, [runs, searchQuery, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-neutral-800 pb-3 gap-3">
        <h3 className="text-sm font-semibold text-neutral-200">
          Previous Optimization Runs ({filteredRuns.length}
          {filteredRuns.length !== runs.length ? ` of ${runs.length}` : ""})
        </h3>

        {runs.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 sm:w-64">
              <Search className="h-3.5 w-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by company or role..."
                aria-label="Search optimization history by company or role"
                className="w-full rounded-lg border border-neutral-800 bg-neutral-900 pl-8 pr-7 py-1.5 text-xs text-neutral-200 placeholder:text-neutral-500 focus:outline-none focus:border-emerald-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear history search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-300"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter optimization history by status"
              className="rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-300 focus:outline-none focus:border-emerald-500"
            >
              <option value="all">All Status</option>
              <option value="compiled">Compiled</option>
              <option value="failed">Failed</option>
              <option value="draft">Draft</option>
            </select>
          </div>
        )}
      </div>

      {runs.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-8 text-center text-xs text-neutral-400">
          No optimization runs created yet. Select a template above and enter a job description to generate your first ATS-tailored resume.
        </div>
      ) : filteredRuns.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-8 text-center space-y-2">
          <p className="text-xs text-neutral-400">
            No optimization runs match &quot;{searchQuery || statusFilter}&quot;.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setStatusFilter("all");
            }}
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Clear search &amp; filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredRuns.map((run) => {
            const hasScoreDelta =
              typeof run.initial_score === "number" &&
              typeof run.final_score === "number" &&
              run.final_score !== run.initial_score;

            return (
              <Link
                key={run.id}
                href={`/resume/optimizer/${run.id}`}
                className="group rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 space-y-3 hover:border-emerald-600/60 transition block"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-neutral-100 group-hover:text-emerald-400 transition truncate">
                      {run.target_role}
                    </h4>
                    <p className="text-xs text-neutral-400 truncate">{run.company_name}</p>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <Badge
                      variant="outline"
                      className={
                        run.final_score !== null && run.final_score >= 85
                          ? "bg-emerald-950/40 text-emerald-300 border-emerald-800 text-[11px]"
                          : "bg-amber-950/40 text-amber-300 border-amber-800 text-[11px]"
                      }
                    >
                      {run.final_score !== null ? `${run.final_score}/100 Est.` : "Draft"}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={
                        run.status === "compiled"
                          ? "text-[9px] text-emerald-400 border-emerald-900/60 px-1.5 py-0"
                          : run.status === "failed"
                          ? "text-[9px] text-red-400 border-red-900/60 px-1.5 py-0"
                          : "text-[9px] text-neutral-400 border-neutral-800 px-1.5 py-0"
                      }
                    >
                      {run.status}
                    </Badge>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-neutral-500 pt-2 border-t border-neutral-800/80 gap-2">
                  <div className="flex items-center gap-2 truncate">
                    <span>{new Date(run.created_at).toLocaleDateString()}</span>
                    {hasScoreDelta && (
                      <span className="font-mono text-[10px] text-neutral-400">
                        ({run.initial_score} → {run.final_score})
                      </span>
                    )}
                    {run.application_id && (
                      <span className="inline-flex items-center gap-0.5 text-sky-400 text-[10px]">
                        <Briefcase className="h-2.5 w-2.5" />
                        Linked
                      </span>
                    )}
                  </div>
                  <span className="flex items-center gap-1 text-emerald-400 group-hover:translate-x-0.5 transition shrink-0">
                    <span>Open</span>
                    <ArrowRight className="h-3 w-3" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
