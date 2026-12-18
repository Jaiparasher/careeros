import * as React from "react";
import Link from "next/link";
import {
  BookOpen,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  MessageSquareText,
  TrendingUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  parseScore,
  type MockInterviewSession,
} from "@/features/interview/interview-types";
import {
  computeSessionDimensionAverages,
  RUBRIC_DIMENSIONS,
} from "@/features/interview/practice-analytics";

interface Props {
  session: MockInterviewSession;
}

export function InterviewResultsView({ session }: Props) {
  const summary = session.summary_json;
  const questions = session.questions || [];

  const evaluatedQuestions = questions.filter((q) => q.evaluation_status === "evaluated");
  const scoredCount =
    summary?.scoredCount ?? summary?.attemptedCount ?? evaluatedQuestions.length;
  const parsedOverall = parseScore(session.overall_score);
  const hasEvaluatedScores = scoredCount > 0 && parsedOverall !== null;

  const overallScore = hasEvaluatedScores
    ? parsedOverall
    : scoredCount > 0 && summary?.overallPercentage
      ? Number((summary.overallPercentage / 10).toFixed(1))
      : null;
  const overallPercentage =
    overallScore !== null
      ? (summary?.overallPercentage ?? Math.round((overallScore / 10) * 100))
      : null;

  const attemptedCount =
    summary?.attemptedCount ?? evaluatedQuestions.length;
  const skippedCount =
    summary?.skippedCount ??
    questions.filter(
      (q) => q.user_answer === "[Skipped by candidate]" || q.evaluation_status === "skipped"
    ).length;

  const dimensionAverages =
    summary?.dimensionAverages ?? computeSessionDimensionAverages(questions);

  const strongAreas = summary?.strongAreas || [];
  const weakAreas = summary?.weakAreas || [];
  const skillBreakdown = summary?.skillBreakdown || [];
  const recommendedRevisions = summary?.recommendedRevisions || [];

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      {/* Top Banner */}
      <Card className="border-indigo-900/60 bg-gradient-to-br from-indigo-950/50 via-neutral-900 to-neutral-950 shadow-sm overflow-hidden">
        <CardContent className="p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="bg-indigo-600 text-white font-medium text-xs px-2.5 py-0.5">
                  Session Completed
                </Badge>
                <span className="text-xs text-neutral-400">
                  {session.category} • {session.difficulty}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-neutral-100">
                Articulation Evaluation &amp; Rubric Summary
              </h1>
              <p className="text-sm text-neutral-400 max-w-xl">
                {session.overall_feedback ||
                  "Review your spoken answers, interactive follow-up notes, gaps, and revision targets."}
              </p>
            </div>

            {/* Score Box */}
            <div className="flex flex-col items-center justify-center p-4 bg-neutral-950/90 rounded-xl border border-neutral-800 text-center min-w-[155px]">
              <span className="text-xs uppercase tracking-wider text-neutral-400 font-semibold mb-1">
                Overall Score
              </span>
              {overallScore !== null ? (
                <>
                  <div className="text-4xl font-extrabold text-indigo-400">
                    {overallScore}
                    <span className="text-base text-neutral-500">/10</span>
                  </div>
                  <span className="text-xs font-medium text-neutral-400 mt-1">
                    {overallPercentage}% Evaluative Avg
                  </span>
                </>
              ) : (
                <>
                  <div className="text-xl font-bold text-neutral-300">Unscored</div>
                  <span className="text-[11px] text-neutral-500 mt-1">
                    No evaluated answers yet
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-6 mt-6 border-t border-neutral-800">
            <div className="text-center sm:text-left">
              <span className="text-xs text-neutral-400 block">Evaluated</span>
              <span className="text-base font-bold text-neutral-100">
                {attemptedCount} / {questions.length}
              </span>
            </div>
            <div className="text-center sm:text-left">
              <span className="text-xs text-neutral-400 block">Skipped</span>
              <span className="text-base font-bold text-neutral-300">{skippedCount}</span>
            </div>
            <div className="text-center sm:text-left">
              <span className="text-xs text-neutral-400 block">Target Duration</span>
              <span className="text-base font-bold text-neutral-100">
                ~{session.duration_target_minutes || questions.length * 3} mins
              </span>
            </div>
          </div>

          {scoredCount > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-5 mt-5 border-t border-neutral-800">
              {RUBRIC_DIMENSIONS.map((dim) => {
                const avg = dimensionAverages[dim.key];
                return (
                  <div
                    key={dim.key}
                    className="rounded-lg bg-neutral-950/70 border border-neutral-800 p-2.5 space-y-1"
                  >
                    <span className="text-[11px] text-neutral-400 block">{dim.shortLabel}</span>
                    <div className="text-sm font-bold font-mono text-neutral-100">
                      {avg !== null ? `${avg}/5` : "N/A"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Skill Performance & Revisions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="border-neutral-800 bg-neutral-900/70 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-neutral-100 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-indigo-400" />
              Skill-Wise Performance
            </CardTitle>
            <CardDescription className="text-xs text-neutral-400">
              Average score across assessed question domains
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {skillBreakdown.length > 0 ? (
              skillBreakdown.map((item) => {
                const percentage = Math.round((item.averageScore / 10) * 100);
                const isStrong = item.averageScore >= 7.0;
                return (
                  <div key={item.skill} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-neutral-200">{item.skill}</span>
                      <span
                        className={`font-mono font-medium ${
                          isStrong ? "text-emerald-400" : "text-amber-400"
                        }`}
                      >
                        {item.questionCount > 0
                          ? `${item.averageScore}/10 (${item.questionCount} ${
                              item.questionCount === 1 ? "q" : "qs"
                            })`
                          : "Not evaluated"}
                      </span>
                    </div>
                    <div className="w-full bg-neutral-800 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isStrong ? "bg-emerald-500" : "bg-amber-500"
                        }`}
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-neutral-400">No evaluated skill breakdowns recorded.</p>
            )}

            {(strongAreas.length > 0 || weakAreas.length > 0) && (
              <div className="pt-3 border-t border-neutral-800 space-y-2">
                {strongAreas.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-emerald-400 font-semibold mr-1">Strong:</span>
                    {strongAreas.map((s) => (
                      <Badge
                        key={s}
                        variant="outline"
                        className="text-xs bg-emerald-950/60 border-emerald-800 text-emerald-300"
                      >
                        {s}
                      </Badge>
                    ))}
                  </div>
                )}
                {weakAreas.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-amber-400 font-semibold mr-1">Focus Areas:</span>
                    {weakAreas.map((w) => (
                      <Badge
                        key={w}
                        variant="outline"
                        className="text-xs bg-amber-950/60 border-amber-800 text-amber-300"
                      >
                        {w}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-neutral-800 bg-neutral-900/70 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-neutral-100 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-indigo-400" />
              Recommended Revisions
            </CardTitle>
            <CardDescription className="text-xs text-neutral-400">
              Targeted concepts to review based on your evaluated answers
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {recommendedRevisions.length > 0 ? (
              recommendedRevisions.map((rev, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-lg bg-neutral-950/70 border border-neutral-800 text-xs flex flex-col justify-between gap-1.5"
                >
                  <div>
                    <span className="font-semibold text-neutral-200 block mb-1">
                      {rev.skill} • {rev.topic}
                    </span>
                    <p className="text-neutral-400 line-clamp-2">{rev.reason}</p>
                  </div>
                  <div className="flex items-center gap-3 pt-1 text-[11px]">
                    <Link
                      href={`/interview-questions?skill=${encodeURIComponent(rev.skill)}`}
                      className="text-indigo-400 hover:underline flex items-center gap-0.5"
                    >
                      Question Bank <ExternalLink className="w-3 h-3" />
                    </Link>
                    <Link
                      href="/learning"
                      className="text-neutral-400 hover:underline flex items-center gap-0.5"
                    >
                      Learning Path <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-4 text-center text-xs text-neutral-400">
                {scoredCount > 0
                  ? "Solid performance! No major conceptual gaps flagged below 7.0/10."
                  : "Submit and evaluate answers in future sessions to generate targeted revisions."}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Detailed Question Breakdown */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-neutral-100 flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-indigo-400" />
            Detailed Question Breakdown
          </h2>
          <Link
            href="/interview"
            className="inline-flex items-center justify-center rounded-lg font-medium transition-colors border h-8 px-3 text-xs border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800"
          >
            Start Another Practice Session
          </Link>
        </div>

        {questions.map((q, idx) => {
          const isSkipped =
            q.evaluation_status === "skipped" || q.user_answer === "[Skipped by candidate]";
          const isEval = q.evaluation_status === "evaluated";
          const qScore = parseScore(q.score);
          const displayScore =
            qScore !== null
              ? qScore
              : isEval && q.technical_correctness
                ? Number((q.technical_correctness * 2).toFixed(1))
                : null;

          const qFollowUps =
            Array.isArray(q.follow_up_questions_json) && q.follow_up_questions_json.length > 0
              ? q.follow_up_questions_json
              : q.follow_up_question
                ? [q.follow_up_question]
                : [];

          const hasFollowUpDrill = Boolean(q.depth_assessment?.includes("[Follow-Up Drill]"));

          return (
            <Card key={q.id} className="border-neutral-800 bg-neutral-900/70 shadow-xs">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-neutral-400">Q{idx + 1}</span>
                    <Badge
                      variant="outline"
                      className="text-xs border-neutral-700 text-neutral-200"
                    >
                      {q.skill_name || "Technical"}
                    </Badge>
                    {q.topic && <span className="text-xs text-neutral-400">• {q.topic}</span>}
                    {q.difficulty && (
                      <Badge
                        variant="secondary"
                        className="text-[10px] capitalize bg-neutral-800 text-neutral-300"
                      >
                        {q.difficulty}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {q.question_bank_id && (
                      <Link
                        href={`/interview?questionId=${encodeURIComponent(q.question_bank_id)}`}
                        className="text-[11px] text-indigo-400 hover:underline"
                      >
                        Re-practise →
                      </Link>
                    )}
                    {isSkipped ? (
                      <Badge
                        variant="secondary"
                        className="text-xs bg-neutral-800 text-neutral-400"
                      >
                        Skipped
                      </Badge>
                    ) : displayScore !== null ? (
                      <Badge
                        className={`text-xs font-semibold px-2 py-0.5 ${
                          displayScore >= 7
                            ? "bg-emerald-600 text-white"
                            : displayScore >= 5
                              ? "bg-amber-600 text-white"
                              : "bg-rose-600 text-white"
                        }`}
                      >
                        {displayScore}/10 Score
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="text-xs border-neutral-700 text-neutral-400"
                      >
                        Not Evaluated
                      </Badge>
                    )}
                  </div>
                </div>
                <CardTitle className="text-sm sm:text-base font-semibold text-neutral-100 leading-snug whitespace-pre-wrap">
                  {q.question_text}
                </CardTitle>
              </CardHeader>

              <CardContent className="space-y-3 pt-0 text-xs sm:text-sm">
                <div className="p-3 rounded-lg bg-neutral-950/70 border border-neutral-800">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 block mb-1">
                    {!isEval && !isSkipped && q.user_answer
                      ? "Saved Draft (Not Submitted):"
                      : "Your Response:"}
                  </span>
                  <p className="font-mono text-xs text-neutral-200 whitespace-pre-wrap">
                    {q.user_answer || "No response provided."}
                  </p>
                </div>

                {isEval && (
                  <>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {RUBRIC_DIMENSIONS.map((dim) => {
                        const score = q[dim.key];
                        return (
                          <Badge
                            key={dim.key}
                            variant="outline"
                            className="font-mono border-neutral-700 text-neutral-300"
                          >
                            {dim.shortLabel}: {typeof score === "number" ? `${score}/5` : "N/A"}
                          </Badge>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {q.strengths && (
                        <div className="p-2.5 rounded-md bg-emerald-950/30 border border-emerald-900/60 text-emerald-200">
                          <strong className="block text-emerald-300 mb-0.5">
                            ✓ Explained Correctly:
                          </strong>
                          {q.strengths}
                        </div>
                      )}
                      {q.gaps && (
                        <div className="p-2.5 rounded-md bg-amber-950/30 border border-amber-900/60 text-amber-200">
                          <strong className="block text-amber-300 mb-0.5">
                            ⚠ Missing / Refinement:
                          </strong>
                          {q.gaps}
                        </div>
                      )}
                    </div>

                    {(q.clarity_assessment || q.depth_assessment || q.improvement_advice) && (
                      <div className="p-3 rounded-md bg-neutral-950/60 border border-neutral-800 text-xs space-y-1.5">
                        {q.clarity_assessment && (
                          <p className="text-neutral-300">
                            <strong className="text-neutral-100">Clarity:</strong>{" "}
                            {q.clarity_assessment}
                          </p>
                        )}
                        {q.depth_assessment && (
                          <div className="text-neutral-300 whitespace-pre-wrap">
                            <strong className="text-neutral-100 inline-flex items-center gap-1 mr-1">
                              {hasFollowUpDrill && (
                                <MessageSquareText className="w-3.5 h-3.5 text-indigo-400 inline" />
                              )}
                              Depth &amp; Follow-Up Notes:
                            </strong>
                            {q.depth_assessment}
                          </div>
                        )}
                        {q.improvement_advice && (
                          <p className="text-neutral-300">
                            <strong className="text-neutral-100">Structure Coaching:</strong>{" "}
                            {q.improvement_advice}
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}

                {q.improved_answer && (
                  <div className="p-3 rounded-lg bg-indigo-950/30 border border-indigo-900/60 text-xs">
                    <span className="font-semibold text-indigo-300 block mb-1">
                      Ideal Reference Answer:
                    </span>
                    <p className="whitespace-pre-wrap text-neutral-300 leading-relaxed">
                      {q.improved_answer}
                    </p>
                  </div>
                )}

                {qFollowUps.length > 0 && (
                  <div className="text-xs text-neutral-400 space-y-1 pt-1">
                    {qFollowUps.map((fq, fIdx) => (
                      <div key={fIdx} className="flex items-start gap-1.5">
                        <HelpCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-neutral-300">Follow-up:</strong> {fq}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Bottom CTA */}
      <div className="flex flex-wrap items-center justify-center gap-4 pt-4 pb-8">
        <Link
          href="/interview"
          className="inline-flex items-center justify-center rounded-lg font-medium transition-colors h-10 py-2 text-sm bg-indigo-600 hover:bg-indigo-500 text-white px-6"
        >
          Configure New Practice Session
        </Link>
        <Link
          href="/interview-questions"
          className="inline-flex items-center justify-center rounded-lg font-medium transition-colors h-10 px-4 py-2 text-sm border border-neutral-700 bg-neutral-900 text-neutral-200 hover:bg-neutral-800"
        >
          Browse Question Bank
        </Link>
      </div>
    </div>
  );
}
