import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Compass, HelpCircle, Layers, ShieldCheck } from "lucide-react";
import { QueryNavLink } from "@/components/ui/query-nav-link";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getRequestProfile, getRequestUser } from "@/lib/supabase/server";
import {
  getQuestionCountsBySkill,
  getUserModules,
  getUserTopics,
  type LearningModule,
  type LearningTopic,
} from "@/features/learning/service";
import {
  buildLearningCurriculum,
  filterLearningCurriculum,
  type CurriculumFilterOptions,
} from "@/features/learning/curriculum";
import { CurriculumView } from "./components/curriculum-view";
import { ModuleList } from "./components/module-list";
import { TopicMatrix } from "./components/topic-matrix";

interface LearningPageSearchParams {
  tab?: string;
  view?: string;
  category?: string;
  status?: string;
  q?: string;
  track?: string;
}

export default async function LearningPage({
  searchParams,
}: {
  searchParams: Promise<LearningPageSearchParams>;
}) {
  const [params, { supabase, user }, profile] = await Promise.all([
    searchParams,
    getRequestUser(),
    getRequestProfile(),
  ]);

  if (!user) {
    redirect("/login");
  }

  const activeTab =
    params.tab === "modules" || params.view === "modules"
      ? "modules"
      : params.tab === "topics" || params.view === "topics"
        ? "topics"
        : "curriculum";

  const errors: string[] = [];

  const [modules, topics, questionCountsBySkill] = await Promise.all([
    getUserModules(supabase, user.id).catch((err: unknown): LearningModule[] => {
      errors.push(err instanceof Error ? err.message : "Failed to load course modules");
      return [];
    }),
    getUserTopics(supabase, user.id).catch((err: unknown): LearningTopic[] => {
      errors.push(err instanceof Error ? err.message : "Failed to load topics");
      return [];
    }),
    activeTab === "curriculum"
      ? getQuestionCountsBySkill(supabase, user.id).catch((): Record<string, number> => ({}))
      : Promise.resolve({} as Record<string, number>),
  ]);

  const todayStr = new Date().toISOString().slice(0, 10);
  const tree = buildLearningCurriculum({
    modules,
    topics,
    questionCountsBySkill,
    targetRoles: profile?.target_roles,
    todayStr,
  });

  const validStatuses = new Set([
    "all",
    "not_started",
    "in_progress",
    "completed",
    "revision_due",
  ]);
  const validTracks = new Set(["all", "core", "supporting"]);

  const filters: CurriculumFilterOptions = {
    categorySlug: params.category?.trim() || undefined,
    status: validStatuses.has(params.status || "")
      ? (params.status as CurriculumFilterOptions["status"])
      : "all",
    search: params.q?.trim() || undefined,
    track: validTracks.has(params.track || "")
      ? (params.track as CurriculumFilterOptions["track"])
      : "all",
  };

  const filteredCategories = filterLearningCurriculum(tree, filters);
  const assessedTopicsCount = topics.filter(
    (t) => t.assessment_status !== "not_assessed"
  ).length;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-100">Learn</h1>
          <p className="text-sm text-neutral-400 mt-1">
            Structured Java Backend learning path, course modules, and topic confidence matrix.
          </p>
        </div>
        <Link
          href="/dashboard"
          className="text-xs text-neutral-400 hover:text-neutral-200 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Today
        </Link>
      </div>

      {/* Tabs navigation */}
      <div className="flex flex-wrap border-b border-neutral-800 gap-2">
        <QueryNavLink
          href="/learning"
          className={`pb-2.5 px-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-colors ${
            activeTab === "curriculum"
              ? "border-amber-500 text-amber-400"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          Curriculum Path
          <Badge
            variant="outline"
            className="ml-1 text-[10px] border-neutral-800 text-neutral-400"
          >
            {tree.categories.length}
          </Badge>
        </QueryNavLink>

        <QueryNavLink
          href="/learning?tab=modules"
          className={`pb-2.5 px-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-colors ${
            activeTab === "modules"
              ? "border-amber-500 text-amber-400"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          Course Modules ({modules.length})
          <Badge
            variant="outline"
            className="ml-1 text-[10px] border-neutral-800 text-neutral-400"
          >
            {tree.overview.overallCourseCompletionPercent.toFixed(1)}%
          </Badge>
        </QueryNavLink>

        <QueryNavLink
          href="/learning?tab=topics"
          className={`pb-2.5 px-3 text-xs font-semibold flex items-center gap-2 border-b-2 transition-colors ${
            activeTab === "topics"
              ? "border-amber-500 text-amber-400"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Topic Confidence ({topics.length})
          <Badge
            variant="outline"
            className="ml-1 text-[10px] border-neutral-800 text-neutral-400"
          >
            {assessedTopicsCount} assessed
          </Badge>
        </QueryNavLink>

        <Link
          href="/interview-questions"
          className="pb-2.5 px-3 text-xs font-semibold flex items-center gap-2 border-b-2 border-transparent text-cyan-400 hover:text-cyan-300 transition-colors"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          Interview Question Bank
        </Link>
      </div>

      {activeTab === "modules" ? (
        <ModuleList initialModules={modules} />
      ) : activeTab === "topics" ? (
        <TopicMatrix initialTopics={topics} />
      ) : (
        <CurriculumView
          tree={tree}
          filteredCategories={filteredCategories}
          filters={filters}
          errors={errors}
        />
      )}
    </div>
  );
}
