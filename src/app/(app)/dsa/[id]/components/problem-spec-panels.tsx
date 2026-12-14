"use client";

import { useState } from "react";
import {
  BookOpen,
  Lightbulb,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Eye,
  ChevronRight,
  Code2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  SUPPORTED_CODE_LANGUAGES,
  type DSAProblemSpec,
  type SupportedCodeLanguage,
} from "@/features/dsa/specs-types";

interface ProblemSpecPanelsProps {
  spec: DSAProblemSpec | null;
  externalUrl?: string | null;
}

type ActiveTab = "description" | "hints" | "editorial";

export function ProblemSpecPanels({ spec, externalUrl }: ProblemSpecPanelsProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("description");
  const [revealedHints, setRevealedHints] = useState<Set<number>>(() => new Set());
  const [editorialRevealed, setEditorialRevealed] = useState(false);
  const [previewLang, setPreviewLang] = useState<SupportedCodeLanguage>("Java");

  if (!spec) {
    return (
      <Card className="border-neutral-800 bg-neutral-900">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold text-neutral-300 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-neutral-500" />
            Problem Statement &amp; Walkthrough
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-neutral-400">
          <p>
            This problem is currently tracked as metadata and attempt history only (no built-in statement specification stored cleanly in CareerOS yet).
          </p>
          {externalUrl ? (
            <p className="text-xs text-neutral-500">
              Use <span className="text-blue-400">View on LeetCode</span> above to read the prompt externally, then record your attempt, notes, and spaced repetition schedule here.
            </p>
          ) : (
            <p className="text-xs text-neutral-500">
              Use the Notes panel below to summarize the prompt, constraints, and your edge cases.
            </p>
          )}
        </CardContent>
      </Card>
    );
  }

  function revealHint(level: number) {
    setRevealedHints((prev) => {
      const next = new Set(prev);
      next.add(level);
      return next;
    });
  }

  const tabs: Array<{
    key: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: "description", label: "Description", icon: BookOpen },
    { key: "hints", label: `Hints (${spec.hints.length})`, icon: Lightbulb },
    { key: "editorial", label: "Editorial", icon: Sparkles },
  ];

  return (
    <Card className="border-neutral-800 bg-neutral-900">
      <div className="flex items-center justify-between border-b border-neutral-800 px-4 pt-2">
        <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Problem details">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
                  active
                    ? "border-blue-500 text-blue-400"
                    : "border-transparent text-neutral-400 hover:text-neutral-200"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <span className="hidden sm:inline-flex text-[11px] text-neutral-500 font-mono pb-1">
          ~{spec.estimatedMinutes}m &bull; {spec.collection === "java-backend" ? "Java Backend" : "Core DSA"}
        </span>
      </div>

      <CardContent className="pt-5 space-y-5 text-sm">
        {activeTab === "description" && (
          <div className="space-y-5">
            <div className="prose prose-invert max-w-none text-neutral-200 leading-relaxed whitespace-pre-line">
              {spec.statementMd}
            </div>

            {spec.examples.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Examples
                </h3>
                <div className="space-y-2.5">
                  {spec.examples.map((ex, idx) => (
                    <div
                      key={idx}
                      className="rounded-md border border-neutral-800 bg-neutral-950/70 p-3 font-mono text-xs space-y-1.5"
                    >
                      <div className="text-neutral-500">Example {idx + 1}</div>
                      <div>
                        <span className="text-neutral-400">Input: </span>
                        <span className="text-neutral-200">{ex.input}</span>
                      </div>
                      <div>
                        <span className="text-neutral-400">Output: </span>
                        <span className="text-green-300">{ex.output}</span>
                      </div>
                      {ex.explanation && (
                        <div className="font-sans text-neutral-400 pt-0.5">
                          {ex.explanation}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {spec.constraints.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                  Constraints
                </h3>
                <ul className="list-disc pl-5 space-y-1 text-xs text-neutral-300 font-mono">
                  {spec.constraints.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            )}

            {spec.sampleTests.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-neutral-800">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
                  <Code2 className="h-3.5 w-3.5 text-neutral-500" />
                  Runner Sample Input Format ({spec.sampleTests.length} public cases)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {spec.sampleTests.map((tc) => (
                    <div
                      key={tc.orderIndex}
                      className="rounded border border-neutral-800 bg-neutral-950/50 p-2.5 text-xs font-mono space-y-1"
                    >
                      <div className="text-neutral-500">Case #{tc.orderIndex + 1}</div>
                      <pre className="text-neutral-300 whitespace-pre-wrap break-all">
                        stdin: {tc.inputText}
                      </pre>
                      <div className="text-green-400">expected: {tc.expectedOutput}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "hints" && (
          <div className="space-y-3">
            <p className="text-xs text-neutral-400">
              Reveal one progressive hint at a time so you preserve independent problem solving for spaced repetition.
            </p>
            {spec.hints.map((hint) => {
              const isOpen = revealedHints.has(hint.level);
              return (
                <div
                  key={hint.level}
                  className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                      <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                      Hint {hint.level}: {hint.title}
                    </span>
                    {!isOpen && (
                      <button
                        type="button"
                        onClick={() => revealHint(hint.level)}
                        className="inline-flex items-center gap-1 rounded border border-neutral-700 bg-neutral-900 px-2.5 py-1 text-xs text-neutral-300 hover:bg-neutral-800"
                      >
                        <Eye className="h-3 w-3" />
                        Reveal
                      </button>
                    )}
                  </div>
                  {isOpen ? (
                    <p className="text-sm text-neutral-300 leading-relaxed">{hint.body}</p>
                  ) : (
                    <p className="text-xs text-neutral-600 italic">Hidden until revealed.</p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activeTab === "editorial" && (
          <div className="space-y-4">
            {!editorialRevealed ? (
              <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-6 text-center space-y-3">
                <p className="text-sm text-neutral-300 font-medium">
                  Editorial &amp; Optimal Approach Locked
                </p>
                <p className="text-xs text-neutral-500 max-w-md mx-auto">
                  Try solving independently or using Hints first. Revealing the editorial helps verify your Big-O complexity and edge cases afterward.
                </p>
                <button
                  type="button"
                  onClick={() => setEditorialRevealed(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Reveal Editorial &amp; Starter Blueprint
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-800">
                  <div>
                    <h3 className="text-base font-semibold text-neutral-100">
                      {spec.editorial.approachTitle}
                    </h3>
                    <p className="text-xs text-neutral-400 mt-1">{spec.editorial.summary}</p>
                  </div>
                  <div className="flex gap-2">
                    <Badge variant="outline" className="border-green-700/60 text-green-400 font-mono text-xs">
                      Time: {spec.editorial.timeComplexity}
                    </Badge>
                    <Badge variant="outline" className="border-blue-700/60 text-blue-400 font-mono text-xs">
                      Space: {spec.editorial.spaceComplexity}
                    </Badge>
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                    Walkthrough
                  </h4>
                  <ol className="space-y-1.5 text-sm text-neutral-300">
                    {spec.editorial.walkthroughSteps.map((step, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-400 shrink-0 mt-0.5" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {spec.editorial.commonMistakes.length > 0 && (
                  <div className="space-y-2 rounded-md border border-orange-900/50 bg-orange-950/20 p-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-orange-300 flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Common Interview Pitfalls
                    </h4>
                    <ul className="space-y-1 text-xs text-orange-200/80">
                      {spec.editorial.commonMistakes.map((m, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{m}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-neutral-800">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
                      Multi-Language Starter Template
                    </h4>
                    <div className="flex gap-1">
                      {SUPPORTED_CODE_LANGUAGES.map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setPreviewLang(lang)}
                          className={cn(
                            "px-2 py-1 rounded text-xs font-mono transition-colors",
                            previewLang === lang
                              ? "bg-blue-600 text-white"
                              : "bg-neutral-800 text-neutral-400 hover:text-neutral-200"
                          )}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                  </div>
                  <pre className="rounded-md border border-neutral-800 bg-neutral-950 p-3 text-xs font-mono text-neutral-200 overflow-x-auto">
                    {spec.starterCode[previewLang]}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
