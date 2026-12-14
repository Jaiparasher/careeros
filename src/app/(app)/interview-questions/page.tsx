import { redirect } from "next/navigation";
import Link from "next/link";
import { getRequestUser } from "@/lib/supabase/server";
import { ArrowLeft, HelpCircle, CheckCircle2, AlertCircle, Sparkles } from "lucide-react";
import {
  seedQuestionBankIfEmpty,
  getQuestions,
  getQuestionBankStats,
} from "@/features/interview/service";
import { SkillCoverageMap } from "./components/skill-coverage-map";
import { QuestionList } from "./components/question-list";

interface InterviewQuestionsPageProps {
  searchParams: Promise<{
    category?: string;
    skill?: string;
    topic?: string;
    difficulty?: "basic" | "intermediate" | "advanced";
    priority?: "critical" | "high" | "medium" | "low";
    status?: "not_started" | "learning" | "attempted" | "answered" | "needs_revision" | "strong";
    search?: string;
    mode?: "skill" | "topic";
    page?: string;
    pageSize?: string;
  }>;
}

export default async function InterviewQuestionsPage({
  searchParams,
}: InterviewQuestionsPageProps) {
  const [{ supabase, user }, params] = await Promise.all([
    getRequestUser(),
    searchParams,
  ]);

  if (!user) {
    redirect("/login");
  }

  const page = parseInt(params.page || "1", 10);
  const pageSize = parseInt(params.pageSize || "15", 10);
  const questionFilter = {
    category: params.category,
    skill: params.skill,
    topic: params.topic,
    difficulty: params.difficulty,
    priority: params.priority,
    status: params.status,
    search: params.search,
    mode: params.mode || "skill",
    page,
    pageSize,
  };

  let [stats, { questions, totalCount }] = await Promise.all([
    getQuestionBankStats(supabase, user.id),
    getQuestions(supabase, user.id, questionFilter),
  ]);

  // Only run starter question-bank provisioning scan when the active bank is empty
  if (stats.total === 0) {
    const seedRes = await seedQuestionBankIfEmpty(supabase, user.id);
    if (seedRes.inserted > 0) {
      [stats, { questions, totalCount }] = await Promise.all([
        getQuestionBankStats(supabase, user.id),
        getQuestions(supabase, user.id, questionFilter),
      ]);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-800 pb-5">
        <div>
          <Link
            href="/learning"
            className="text-xs text-neutral-400 hover:text-neutral-200 inline-flex items-center gap-1 mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Learn
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100 flex items-center gap-2">
            <HelpCircle className="h-6 w-6 text-cyan-400" />
            Interview Question Bank
          </h1>
          <p className="text-sm text-neutral-400 mt-1">
            Technical interview questions browseable by skill and topic with evaluation rubrics and revision tracking.
          </p>
        </div>

        {/* Quick summary stats pills */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-300 flex items-center gap-1.5">
            <span className="text-neutral-500">Bank:</span>
            <strong className="text-neutral-100 font-mono">{stats.total}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-300 flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            <span className="text-neutral-500">Prepared:</span>
            <strong className="text-emerald-400 font-mono">{stats.answered}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-300 flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span className="text-neutral-500">Strong:</span>
            <strong className="text-amber-400 font-mono">{stats.strong}</strong>
          </div>
          {stats.needsRevision > 0 && (
            <div className="px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-300 flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
              <span className="text-neutral-500">Revision Due:</span>
              <strong className="text-rose-400 font-mono">{stats.needsRevision}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Skill Taxonomy & Readiness Coverage Matrix */}
      <SkillCoverageMap categoryStats={stats.categoryStats} />

      {/* Question List and Filters */}
      <QuestionList
        questions={questions}
        totalCount={totalCount}
        currentPage={page}
        pageSize={pageSize}
      />
    </div>
  );
}
