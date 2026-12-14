"use client";

import { useState } from "react";
import { CheckCircle2, AlertTriangle, ShieldCheck, HelpCircle, PlusCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AtsScoreBreakdown, KeywordAnalysis } from "@/features/optimizer/schema";

interface AtsScoreCardProps {
  initialScore?: number | null;
  finalScore?: number | null;
  scoreBreakdown?: AtsScoreBreakdown | Record<string, unknown> | null;
  keywordAnalysis?: KeywordAnalysis | Record<string, unknown> | null;
  skippedToAvoidFabrication?: string[];
  addedKeywords?: string[];
}

export function AtsScoreCard({
  initialScore,
  finalScore,
  scoreBreakdown,
  keywordAnalysis,
  skippedToAvoidFabrication = [],
  addedKeywords = [],
}: AtsScoreCardProps) {
  const [showAllKeywords, setShowAllKeywords] = useState(false);

  const breakdown = scoreBreakdown as AtsScoreBreakdown | null;
  const keywords = keywordAnalysis as KeywordAnalysis | null;

  const currentScore =
    typeof finalScore === "number"
      ? finalScore
      : typeof initialScore === "number"
      ? initialScore
      : null;
  const isHighMatch = currentScore !== null && currentScore >= 85;

  const effectiveAdded =
    addedKeywords.length > 0
      ? addedKeywords
      : Array.isArray(keywords?.addedKeywords)
      ? keywords.addedKeywords
      : [];

  const effectiveSkipped =
    skippedToAvoidFabrication.length > 0
      ? skippedToAvoidFabrication
      : Array.isArray(keywords?.skippedToAvoidFabrication)
      ? keywords.skippedToAvoidFabrication
      : [];

  const matchedList = keywords?.matchedKeywords || [];
  const partialList = keywords?.partialKeywords || [];
  const missingList = keywords?.missingKeywords || [];

  const visibleMatched = showAllKeywords ? matchedList : matchedList.slice(0, 10);
  const visibleMissing = showAllKeywords ? missingList : missingList.slice(0, 8);

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5 space-y-5">
      {/* Header: Score Summary */}
      <div className="flex items-start justify-between border-b border-neutral-800/80 pb-4 gap-3 flex-wrap">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            Estimated ATS Score (Deterministic Rubric)
          </span>
          <h3 className="text-lg font-bold text-neutral-100 flex items-center gap-2 mt-0.5 flex-wrap">
            <span>Projected Estimate:</span>
            <span
              className={`text-2xl font-black ${
                currentScore === null
                  ? "text-neutral-400"
                  : isHighMatch
                  ? "text-emerald-400"
                  : "text-amber-400"
              }`}
            >
              {currentScore !== null ? `${currentScore}/100` : "—"}
            </span>
            {typeof initialScore === "number" &&
              typeof finalScore === "number" &&
              finalScore !== initialScore && (
                <Badge
                  className={
                    finalScore > initialScore
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-xs"
                      : "bg-amber-500/20 text-amber-300 border-amber-500/30 text-xs"
                  }
                >
                  {finalScore > initialScore
                    ? `+${Math.round((finalScore - initialScore) * 10) / 10} pts vs baseline (${initialScore})`
                    : `${Math.round((finalScore - initialScore) * 10) / 10} pts vs baseline (${initialScore})`}
                </Badge>
              )}
          </h3>
        </div>

        <div className="text-left sm:text-right">
          <Badge
            variant="outline"
            className={
              currentScore === null
                ? "bg-neutral-900 text-neutral-400 border-neutral-700"
                : isHighMatch
                ? "bg-emerald-950/40 text-emerald-300 border-emerald-800"
                : "bg-amber-950/40 text-amber-300 border-amber-800"
            }
          >
            {currentScore === null
              ? "Not Scored"
              : isHighMatch
              ? "Strong Keyword Estimate"
              : "Moderate Match Estimate"}
          </Badge>
          <p className="text-[11px] text-neutral-500 mt-1">5-Category Deterministic Estimate (100%)</p>
        </div>
      </div>

      {/* 5-Category Breakdown */}
      {breakdown && (
        <div className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
            Evaluation by Category (100 Points Total)
          </h4>

          {/* Cat 1: Hard Skills (35 pts) */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-neutral-200 font-medium">
                1. Hard Skills &amp; Keyword Match
              </span>
              <span className="text-neutral-400">
                {typeof breakdown.hardSkillsMatch?.score === "number"
                  ? `${breakdown.hardSkillsMatch.score} / 35 pts`
                  : "— / 35 pts"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all"
                style={{
                  width: `${((breakdown.hardSkillsMatch?.score ?? 0) / 35) * 100}%`,
                }}
              />
            </div>
          </div>

          {/* Cat 2: Experience (25 pts) */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-neutral-200 font-medium">
                2. Experience &amp; Role Alignment
              </span>
              <span className="text-neutral-400">
                {typeof breakdown.experienceAlignment?.score === "number"
                  ? `${breakdown.experienceAlignment.score} / 25 pts`
                  : "— / 25 pts"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-500 rounded-full transition-all"
                style={{
                  width: `${((breakdown.experienceAlignment?.score ?? 0) / 25) * 100}%`,
                }}
              />
            </div>
          </div>

          {/* Cat 3: Impact Metrics (15 pts) */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-neutral-200 font-medium">
                3. Impact &amp; Quantifiable Metrics
              </span>
              <span className="text-neutral-400">
                {typeof breakdown.impactMetrics?.score === "number"
                  ? `${breakdown.impactMetrics.score} / 15 pts`
                  : "— / 15 pts"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-purple-500 rounded-full transition-all"
                style={{
                  width: `${((breakdown.impactMetrics?.score ?? 0) / 15) * 100}%`,
                }}
              />
            </div>
          </div>

          {/* Cat 4: Formatting (15 pts) */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-neutral-200 font-medium">
                4. Formatting &amp; Parsability
              </span>
              <span className="text-neutral-400">
                {typeof breakdown.formattingParsability?.score === "number"
                  ? `${breakdown.formattingParsability.score} / 15 pts`
                  : "— / 15 pts"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-500 rounded-full transition-all"
                style={{
                  width: `${((breakdown.formattingParsability?.score ?? 0) / 15) * 100}%`,
                }}
              />
            </div>
          </div>

          {/* Cat 5: Education (10 pts) */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-neutral-200 font-medium">
                5. Education &amp; Extra Criteria
              </span>
              <span className="text-neutral-400">
                {typeof breakdown.educationExtra?.score === "number"
                  ? `${breakdown.educationExtra.score} / 10 pts`
                  : "— / 10 pts"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-rose-500 rounded-full transition-all"
                style={{
                  width: `${((breakdown.educationExtra?.score ?? 0) / 10) * 100}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Keyword Checklist */}
      {keywords && (
        <div className="border-t border-neutral-800/80 pt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Keyword Coverage ({typeof keywords.matchPercentage === "number" ? keywords.matchPercentage : 0}%)
            </span>
            {(matchedList.length > 10 || missingList.length > 8) && (
              <button
                type="button"
                onClick={() => setShowAllKeywords(!showAllKeywords)}
                className="text-[11px] text-sky-400 hover:text-sky-300"
              >
                {showAllKeywords ? "Show fewer" : "Show all keywords"}
              </button>
            )}
          </div>

          {/* Genuinely Newly Added Keywords */}
          {effectiveAdded.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] text-emerald-400 font-medium block">
                Added in Optimization (Verified Present in LaTeX):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {effectiveAdded.map((kw, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-emerald-950/60 border border-emerald-700/70 px-2 py-0.5 text-[11px] font-medium text-emerald-200"
                  >
                    <PlusCircle className="h-3 w-3 text-emerald-400" />
                    {kw}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Confirmed Matched Keywords */}
          {matchedList.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] text-neutral-400 block">
                Confirmed in Resume Content ({matchedList.length}):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {visibleMatched.map((kw, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-emerald-950/40 border border-emerald-800/60 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
                  >
                    <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                    {kw.keyword}
                    {kw.occurrencesInResume > 1 && (
                      <span className="text-[10px] text-emerald-400/80">({kw.occurrencesInResume}x)</span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Partial Keywords */}
          {partialList.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] text-sky-400/90 block">
                Partially Evidenced Terms ({partialList.length}):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {partialList.map((kw, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-sky-950/30 border border-sky-800/50 px-2 py-0.5 text-[11px] font-medium text-sky-300"
                  >
                    {kw.keyword}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Skipped / Missing Keywords (Not Fabricated) */}
          {missingList.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-[11px] text-neutral-500 block">
                Skipped / Unmatched JD Requirements ({missingList.length} — Not Implemented):
              </span>
              <div className="flex flex-wrap gap-1.5">
                {visibleMissing.map((kw, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-neutral-900 border border-neutral-700/60 px-2 py-0.5 text-[11px] font-medium text-neutral-400"
                  >
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                    {kw.keyword}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Zero Fabrication Integrity Guardrail Notice */}
      {effectiveSkipped.length > 0 && (
        <div className="rounded-lg border border-sky-800/60 bg-sky-950/20 p-3 space-y-1.5">
          <div className="flex items-center gap-2 text-sky-400 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" />
            <span>Integrity Guardrail Active — Skipped Unsupported Claims</span>
          </div>
          <ul className="text-[11px] text-neutral-400 space-y-1 list-disc list-inside">
            {effectiveSkipped.map((notice, idx) => (
              <li key={idx}>{notice}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Deterministic Estimate & Non-Fabrication Disclaimer */}
      <div className="flex items-start gap-2 text-[11px] text-neutral-500 border-t border-neutral-800/80 pt-3">
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-neutral-400 mt-0.5" />
        <span>
          <strong className="text-neutral-400">Estimate Disclosure:</strong> Scores reflect a deterministic CareerOS keyword and metric rubric on confirmed resume content — not an official vendor ATS guarantee. Review bullet suggestions below to confirm accuracy; unsupported skills are never fabricated.
        </span>
      </div>
    </div>
  );
}
