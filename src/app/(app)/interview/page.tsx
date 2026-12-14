import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Calendar,
  Clock,
  History,
  Mic,
  Sparkles,
} from "lucide-react";
import { getRequestUser } from "@/lib/supabase/server";
import { parseScore } from "@/features/interview/interview-types";
import { MockInterviewService } from "@/features/interview/mock-interview-service";
import { seedQuestionBankIfEmpty } from "@/features/interview/service";
import { computeInterviewPracticeSummary } from "@/features/interview/practice-analytics";
import { INTERVIEW_TAXONOMY } from "@/features/interview/taxonomy";
import { MockInterviewSetupForm, type BankQuestionOption } from "./components/setup-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Voice Interview Studio | CareerOS",
  description:
    "Call-style voice interview studio with auto-spoken questions, interactive follow-up probes, and rubric feedback.",
};

interface MockInterviewSearchParams {
  questionId?: string;
  category?: string;
  skill?: string;
}

interface MockInterviewPageProps {
  searchParams?: Promise<MockInterviewSearchParams>;
}

export default async function MockInterviewPage({ searchParams }: MockInterviewPageProps) {
  const [resolvedParams, { supabase, user }] = await Promise.all([
    searchParams ?? Promise.resolve<MockInterviewSearchParams>({}),
    getRequestUser(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const service = new MockInterviewService(supabase);
  const queryErrors: string[] = [];

  const [previousSessions, questionHistory, bankPoolRes] = await Promise.all([
    service.listSessions(user.id).catch((err: unknown) => {
      queryErrors.push(err instanceof Error ? err.message : "Failed to load sessions");
      return [];
    }),
    service.listQuestionHistory(user.id).catch((err: unknown) => {
      queryErrors.push(err instanceof Error ? err.message : "Failed to load practice analytics");
      return [];
    }),
    supabase
      .from("interview_question_bank")
      .select(
        "id, skill_category, skill_name, topic, question_title, difficulty, question_type",
        { count: "exact" }
      )
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("skill_category", { ascending: true })
      .order("question_title", { ascending: true })
      .limit(250),
  ]);

  if (bankPoolRes.error) {
    queryErrors.push(`Question bank: ${bankPoolRes.error.message}`);
  }

  let bankQuestions = (bankPoolRes.data ?? []) as BankQuestionOption[];
  let bankCount = bankPoolRes.count ?? bankQuestions.length;

  // Idempotently seed starter bank if a user visits /interview before /interview-questions
  if (!bankPoolRes.error && bankQuestions.length === 0) {
    const bankTable = supabase.from("interview_question_bank") as unknown as {
      insert?: unknown;
    };
    if (typeof bankTable?.insert === "function") {
      try {
        const seedRes = await seedQuestionBankIfEmpty(supabase, user.id);
        if (seedRes.inserted > 0) {
          const refreshedPoolRes = await supabase
            .from("interview_question_bank")
            .select(
              "id, skill_category, skill_name, topic, question_title, difficulty, question_type",
              { count: "exact" }
            )
            .eq("user_id", user.id)
            .eq("is_active", true)
            .order("skill_category", { ascending: true })
            .order("question_title", { ascending: true })
            .limit(250);

          if (refreshedPoolRes.error) {
            queryErrors.push(`Question bank: ${refreshedPoolRes.error.message}`);
          } else {
            bankQuestions = (refreshedPoolRes.data ?? []) as BankQuestionOption[];
            bankCount = refreshedPoolRes.count ?? bankQuestions.length;
          }
        }
      } catch (err: unknown) {
        queryErrors.push(
          err instanceof Error ? err.message : "Failed to initialize interview question bank"
        );
      }
    }
  }

  let initialQuestion: BankQuestionOption | null = null;
  if (resolvedParams.questionId) {
    initialQuestion =
      bankQuestions.find((q) => q.id === resolvedParams.questionId) ?? null;

    if (!initialQuestion) {
      const { data: exactQ } = await supabase
        .from("interview_question_bank")
        .select("id, skill_category, skill_name, topic, question_title, difficulty, question_type")
        .eq("id", resolvedParams.questionId)
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle();

      if (exactQ) {
        initialQuestion = exactQ as BankQuestionOption;
      }
    }
  }

  const practiceSummary = computeInterviewPracticeSummary(previousSessions, questionHistory);
  const categoryOptions = INTERVIEW_TAXONOMY.map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Studio Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
              <Mic className="w-4 h-4" />
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              Speak • Call Studio
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-100">
            Voice Interview &amp; Verbal Articulation Coach
          </h1>
          <p className="text-sm text-neutral-400 mt-1 max-w-2xl">
            Practise live interview calls with auto-spoken questions, voice transcription, and interactive follow-ups from your{" "}
            {bankCount > 0 ? `${bankCount}-question` : "curated"} bank.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link href="/interview-questions">
            <Button
              variant="outline"
              size="sm"
              className="text-xs border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800"
            >
              Browse Question Bank{bankCount > 0 ? ` (${bankCount})` : ""}
            </Button>
          </Link>
        </div>
      </div>

      {queryErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-rose-800/80 bg-rose-950/40 p-3 text-xs text-rose-200 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>Some interview records could not be loaded cleanly: {queryErrors.join(" • ")}</span>
        </div>
      )}

      {/* Main Split: Quick-Start Studio Setup + Call History */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2">
          <MockInterviewSetupForm
            categories={categoryOptions}
            bankQuestions={bankQuestions}
            initialQuestion={initialQuestion}
            initialCategory={resolvedParams.category}
            initialSkill={resolvedParams.skill}
          />
        </div>

        {/* Right Col: Recent Interview Calls */}
        <div className="space-y-4">
          <Card className="border-neutral-800 bg-neutral-900/70 shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-semibold text-neutral-100 flex items-center gap-2">
                  <History className="w-4 h-4 text-indigo-400" />
                  Practice History
                </CardTitle>
                <Badge
                  variant="secondary"
                  className="text-[11px] bg-neutral-800 text-neutral-300 border border-neutral-700"
                >
                  {previousSessions.length} {previousSessions.length === 1 ? "Session" : "Sessions"}
                </Badge>
              </div>
              <CardDescription className="text-xs text-neutral-400">
                Rejoin paused calls or inspect final evaluation reports.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {previousSessions.length === 0 ? (
                <div className="text-center py-8 text-neutral-400 space-y-2">
                  <Clock className="w-8 h-8 mx-auto text-neutral-600" />
                  <p className="text-xs text-neutral-300">No practice sessions started yet.</p>
                  <p className="text-[11px] text-neutral-500">
                    Choose a track on the left and launch your first call.
                  </p>
                </div>
              ) : (
                previousSessions.map((s) => {
                  const isCompleted = s.status === "completed";
                  const numericScore = parseScore(s.overall_score);
                  const scoredCount = s.summary_json?.scoredCount ?? s.summary_json?.attemptedCount;
                  const displayScore =
                    scoredCount === 0
                      ? null
                      : numericScore !== null
                        ? numericScore
                        : scoredCount && scoredCount > 0 && s.summary_json?.overallPercentage
                          ? Number((s.summary_json.overallPercentage / 10).toFixed(1))
                          : null;

                  const formattedDate = new Date(s.created_at).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                  });

                  return (
                    <div
                      key={s.id}
                      className="p-3 rounded-lg border border-neutral-800 hover:border-neutral-700 bg-neutral-950/60 transition-colors flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                            <span className="font-semibold text-xs text-neutral-100 truncate">
                              {s.category}
                            </span>
                            <span className="text-[10px] text-neutral-500">• {formattedDate}</span>
                          </div>
                          <span className="text-[11px] text-neutral-400 capitalize block">
                            {s.difficulty} • {s.total_questions || 1}{" "}
                            {(s.total_questions || 1) === 1 ? "question" : "questions"}
                          </span>
                        </div>

                        <div className="shrink-0">
                          {isCompleted ? (
                            displayScore !== null ? (
                              <Badge
                                className={`text-[10px] font-semibold px-2 py-0.5 ${
                                  displayScore >= 7.0
                                    ? "bg-emerald-600 text-white"
                                    : displayScore >= 5.0
                                      ? "bg-amber-600 text-white"
                                      : "bg-rose-600 text-white"
                                }`}
                              >
                                {displayScore}/10
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] text-neutral-400 border-neutral-700"
                              >
                                Unscored
                              </Badge>
                            )
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] text-amber-300 border-amber-700/60 bg-amber-950/30"
                            >
                              Paused
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-neutral-800/80 flex items-center justify-between">
                        <span className="text-[11px] text-neutral-500 flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-indigo-400" />
                          {isCompleted ? "Review report" : "Resume call"}
                        </span>
                        <Link href={`/interview/${s.id}`}>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs px-2 text-indigo-400 hover:text-indigo-300 hover:bg-neutral-800 flex items-center gap-1"
                          >
                            {isCompleted ? "View Feedback" : "Continue"}
                            <ArrowRight className="w-3 h-3" />
                          </Button>
                        </Link>
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Compact Articulation Practice & Rubric Summary Strip */}
      <section aria-labelledby="practice-progress-heading" className="space-y-3 pt-2 border-t border-neutral-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="practice-progress-heading"
            className="text-xs font-semibold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5"
          >
            <BarChart3 className="w-3.5 h-3.5 text-indigo-400" />
            Articulation Practice &amp; Rubric Progress
          </h2>
          <span className="text-[11px] text-neutral-500">
            Based on evaluated interview attempts only
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Sessions Completed</span>
            <div className="text-xl font-bold font-mono text-neutral-100">
              {practiceSummary.completedSessions}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {practiceSummary.inProgressSessions > 0
                ? `${practiceSummary.inProgressSessions} in progress`
                : `${practiceSummary.totalSessions} total started`}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Evaluated Answers</span>
            <div className="text-xl font-bold font-mono text-indigo-400">
              {practiceSummary.evaluatedAnswers}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {practiceSummary.skippedAnswers} skipped
              {practiceSummary.pendingDrafts > 0
                ? ` • ${practiceSummary.pendingDrafts} saved drafts`
                : ""}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Practice Days</span>
            <div className="text-xl font-bold font-mono text-neutral-100 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-neutral-500" />
              {practiceSummary.practiceDates.length}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {practiceSummary.practiceDates[0]
                ? `Latest: ${practiceSummary.practiceDates[0]}`
                : "No sessions recorded yet"}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Primary Focus Dimension</span>
            <div className="text-sm font-bold text-neutral-100 truncate">
              {practiceSummary.weakestDimensions[0]
                ? practiceSummary.weakestDimensions[0].label
                : practiceSummary.evaluatedAnswers > 0
                  ? "Balanced (All ≥ 3.8/5)"
                  : "Not Evaluated Yet"}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {practiceSummary.weakestDimensions[0]
                ? `Avg ${practiceSummary.weakestDimensions[0].average}/5 (${practiceSummary.weakestDimensions[0].sampleCount} rated)`
                : "Submit answers to unlock dimension breakdown"}
            </span>
          </div>
        </div>

        {practiceSummary.evaluatedAnswers > 0 && (
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {practiceSummary.dimensionStats.map((dim) => {
                const avg = dim.average;
                const pct = avg !== null ? Math.round((avg / 5) * 100) : 0;
                return (
                  <div key={dim.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-neutral-300">{dim.shortLabel}</span>
                      <span className="font-mono font-semibold text-neutral-100">
                        {avg !== null ? `${avg}/5` : "N/A"}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          avg === null
                            ? "bg-neutral-700"
                            : avg >= 3.8
                              ? "bg-emerald-500"
                              : avg >= 2.8
                                ? "bg-amber-500"
                                : "bg-rose-500"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {practiceSummary.weakTopics.length > 0 && (
              <div className="pt-2.5 border-t border-neutral-800 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-amber-400">Topics to Re-explain:</span>
                {practiceSummary.weakTopics.map((wt) => (
                  <Link
                    key={`${wt.skill}:${wt.topic}`}
                    href={
                      wt.questionBankId
                        ? `/interview?questionId=${encodeURIComponent(wt.questionBankId)}`
                        : `/interview/${wt.sessionId}`
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-amber-800/70 bg-amber-950/30 px-2.5 py-0.5 text-[11px] text-amber-300 hover:bg-amber-950/60"
                  >
                    <span>
                      {wt.skill}: {wt.topic} ({wt.averageScore}/10)
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
