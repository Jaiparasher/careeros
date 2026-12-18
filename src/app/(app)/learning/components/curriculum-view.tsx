import Link from "next/link";
import { QueryNavLink } from "@/components/ui/query-nav-link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  HelpCircle,
  Layers,
  RefreshCw,
  ShieldCheck,
  Star,
} from "lucide-react";
import {
  parseValidIsoDatePrefix,
  type CurriculumCategoryNode,
  type CurriculumFilterOptions,
  type CurriculumTree,
  type ProgressStatus,
} from "@/features/learning/curriculum";
import {
  CourseModuleInlineEditor,
  LearningFilterBar,
  SeedLearningButton,
  TopicAssessmentInlineEditor,
} from "./learning-controls";

function StatusBadge({ status }: { status: ProgressStatus }) {
  if (status === "completed") {
    return (
      <Badge
        variant="outline"
        className="text-[10px] border-emerald-700/80 bg-emerald-950/30 text-emerald-300"
      >
        <CheckCircle2 className="h-3 w-3 mr-1" />
        Completed
      </Badge>
    );
  }
  if (status === "in_progress") {
    return (
      <Badge
        variant="outline"
        className="text-[10px] border-amber-700/80 bg-amber-950/30 text-amber-300"
      >
        <Clock className="h-3 w-3 mr-1" />
        In Progress
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="text-[10px] border-neutral-700 text-neutral-400"
    >
      <BookOpen className="h-3 w-3 mr-1" />
      Not Started
    </Badge>
  );
}

interface CurriculumViewProps {
  tree: CurriculumTree;
  filteredCategories: CurriculumCategoryNode[];
  filters: CurriculumFilterOptions;
  errors: string[];
}

export function CurriculumView({
  tree,
  filteredCategories,
  filters,
  errors,
}: CurriculumViewProps) {
  const { overview, categories, partialEmptyHints } = tree;
  const hasActiveFilter = Boolean(
    filters.categorySlug ||
      filters.search?.trim() ||
      (filters.status && filters.status !== "all") ||
      (filters.track && filters.track !== "all")
  );

  return (
    <div className="space-y-6">
      {/* Error State Banner (never masked with fake numbers) */}
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-900/70 bg-rose-950/30 p-3.5 text-xs text-rose-200 flex items-start gap-2.5"
        >
          <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">Some learning records could not be loaded cleanly</p>
            <p className="text-rose-300/90">{errors.join(" • ")}</p>
          </div>
        </div>
      )}

      {/* A. Learning Overview */}
      <section aria-labelledby="learning-overview-heading" className="space-y-3">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-800/80 pb-3.5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Active Learning Path
                </span>
                <span className="text-neutral-700">•</span>
                <span className="text-xs text-neutral-400">
                  {categories.length} {categories.length === 1 ? "Category" : "Categories"}
                </span>
              </div>
              <h2
                id="learning-overview-heading"
                className="text-lg font-bold text-neutral-100"
              >
                {overview.pathName}
              </h2>
              <p className="text-xs text-neutral-400">{overview.pathDescription}</p>
            </div>

            {overview.nextTarget && (
              <Link
                href={overview.nextTarget.href}
                className="inline-flex items-center gap-2 rounded-lg border border-amber-800/70 bg-amber-950/30 hover:bg-amber-950/50 px-3.5 py-2 text-xs text-amber-200 transition-colors shrink-0"
              >
                <div className="text-left">
                  <span className="block text-[10px] uppercase tracking-wider text-amber-400 font-semibold">
                    {overview.nextTarget.isRevisionDue ? "Due Revision First" : "Up Next"}
                  </span>
                  <span className="font-semibold line-clamp-1 max-w-[220px]">
                    {overview.nextTarget.title}
                  </span>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              </Link>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3 space-y-1">
              <span className="text-[11px] text-neutral-400 block">Course Completion</span>
              <div className="text-xl font-bold font-mono text-neutral-100">
                {overview.totalCourseModules > 0
                  ? `${overview.overallCourseCompletionPercent.toFixed(1)}%`
                  : "0.0%"}
              </div>
              <span className="text-[11px] text-neutral-500 block">
                {overview.completedCourseModules} done • {overview.inProgressCourseModules} active of{" "}
                {overview.totalCourseModules}
              </span>
            </div>

            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3 space-y-1">
              <span className="text-[11px] text-neutral-400 block">Curriculum Modules</span>
              <div className="text-xl font-bold font-mono text-neutral-100">
                {overview.completedCurriculumModules} / {overview.totalCurriculumModules}
              </div>
              <span className="text-[11px] text-neutral-500 block">
                {overview.inProgressCurriculumModules} in progress
              </span>
            </div>

            <div className="rounded-lg border border-neutral-800 bg-neutral-950/70 p-3 space-y-1">
              <span className="text-[11px] text-neutral-400 block">Topic Readiness (Rule 8)</span>
              <div className="text-xl font-bold font-mono text-emerald-400">
                {overview.completedTopics} / {overview.totalTopics}
              </div>
              <span className="text-[11px] text-neutral-500 block">
                {overview.remainingTopics} remaining ({overview.topicsProgressPercent}%)
              </span>
            </div>

            <Link
              href={
                overview.revisionDueTopics > 0
                  ? "/learning?status=revision_due"
                  : "/learning?tab=topics"
              }
              className="rounded-lg border border-neutral-800 bg-neutral-950/70 hover:border-neutral-700 p-3 space-y-1 transition-colors"
            >
              <span className="text-[11px] text-neutral-400 flex items-center justify-between">
                <span>Topic Revisions Due</span>
                <RefreshCw className="h-3 w-3 text-neutral-500" />
              </span>
              <div
                className={`text-xl font-bold font-mono ${
                  overview.revisionDueTopics > 0 ? "text-amber-400" : "text-neutral-200"
                }`}
              >
                {overview.revisionDueTopics}
              </div>
              <span className="text-[11px] text-neutral-500 block">
                {overview.revisionDueTopics > 0
                  ? "Click to focus due revisions"
                  : "All assessed topics up to date"}
              </span>
            </Link>
          </div>
        </div>
      </section>

      {/* Partial Seed Actions (when either modules or topics are missing — never auto-seeded on GET) */}
      {(!partialEmptyHints.hasCourseModules || !partialEmptyHints.hasTopics) && (
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-amber-200">
              {!partialEmptyHints.hasCourseModules && !partialEmptyHints.hasTopics
                ? "No learning modules or skill topics initialized yet"
                : !partialEmptyHints.hasTopics
                  ? "Interview skill topics are not seeded yet"
                  : "Coding Shuttle course modules are not seeded yet"}
            </p>
            <p className="text-xs text-neutral-400">
              Initialize from your verified baseline files without overwriting any existing progress.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!partialEmptyHints.hasCourseModules && (
              <SeedLearningButton kind="modules" label="Initialize Course Modules" />
            )}
            {!partialEmptyHints.hasTopics && (
              <SeedLearningButton kind="topics" label="Initialize Skill Topics" />
            )}
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <LearningFilterBar
        categories={categories.map((c) => ({ slug: c.slug, name: c.name }))}
        initialSearch={filters.search ?? ""}
        initialCategory={filters.categorySlug ?? ""}
        initialStatus={filters.status ?? "all"}
        initialTrack={filters.track ?? "all"}
      />

      {/* B. Learning Path Categories Overview Grid (shown when viewing full curriculum) */}
      {!filters.categorySlug && filteredCategories.length > 0 && (
        <section aria-labelledby="categories-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="categories-heading"
              className="text-xs font-semibold uppercase tracking-wider text-neutral-400"
            >
              Learning Categories ({filteredCategories.length})
            </h2>
            <span className="text-[11px] text-neutral-500">
              Select a category to focus its modules and topics
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredCategories.map((cat) => (
              <QueryNavLink
                key={cat.slug}
                href={`/learning?category=${encodeURIComponent(cat.slug)}`}
                className="rounded-xl border border-neutral-800 bg-neutral-900/75 hover:border-neutral-700 hover:bg-neutral-900 p-4 flex flex-col justify-between gap-3 transition-colors"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-neutral-500">
                      0{cat.order} •{" "}
                      {cat.track === "core" ? "Core Backend" : "Supporting"}
                    </span>
                    <StatusBadge status={cat.status} />
                  </div>
                  <h3 className="text-sm font-semibold text-neutral-100">{cat.name}</h3>
                  <p className="text-xs text-neutral-400 line-clamp-2 leading-relaxed">
                    {cat.description}
                  </p>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span>
                      {cat.moduleCount} {cat.moduleCount === 1 ? "module" : "modules"}
                      {cat.topicCount > 0 ? ` • ${cat.topicCount} topics` : ""}
                    </span>
                    <span className="font-mono font-semibold text-neutral-200">
                      {cat.progressPercent}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        cat.status === "completed"
                          ? "bg-emerald-500"
                          : cat.status === "in_progress"
                            ? "bg-amber-500"
                            : "bg-neutral-700"
                      }`}
                      style={{ width: `${cat.progressPercent}%` }}
                    />
                  </div>
                </div>
              </QueryNavLink>
            ))}
          </div>
        </section>
      )}

      {/* C & D. Ordered Modules & Topic Lists */}
      {categories.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-8 text-center space-y-3">
          <Layers className="h-8 w-8 text-neutral-500 mx-auto" />
          <h3 className="text-sm font-semibold text-neutral-200">No learning content yet</h3>
          <p className="text-xs text-neutral-400 max-w-md mx-auto">
            Initialize your Coding Shuttle course modules or interview skill topics above to build your Java Backend curriculum.
          </p>
        </div>
      ) : filteredCategories.length === 0 ? (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-8 text-center space-y-3">
          <BookOpen className="h-8 w-8 text-neutral-500 mx-auto" />
          <h3 className="text-sm font-semibold text-neutral-200">
            {filters.categorySlug
              ? "No modules in this category match your filters"
              : "No modules or topics match your search"}
          </h3>
          <p className="text-xs text-neutral-400">
            Try clearing your search, switching status filter, or viewing all categories.
          </p>
          <div>
            <QueryNavLink
              href="/learning"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs text-neutral-200"
            >
              View All Categories
            </QueryNavLink>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {filters.categorySlug && (
            <div className="flex items-center justify-between">
              <QueryNavLink
                href="/learning"
                className="text-xs text-amber-400 hover:text-amber-300 font-medium"
              >
                ← Back to all categories
              </QueryNavLink>
            </div>
          )}

          {filteredCategories.map((cat) => (
            <section key={cat.slug} className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-800 pb-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-neutral-100">{cat.name}</h2>
                    <StatusBadge status={cat.status} />
                    {cat.revisionDueCount > 0 && (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-amber-800 text-amber-300"
                      >
                        {cat.revisionDueCount} revision due
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-neutral-400 mt-0.5">{cat.description}</p>
                </div>
                <span className="text-xs font-mono text-neutral-300 shrink-0">
                  {cat.completedModuleCount}/{cat.moduleCount} modules • {cat.progressPercent}%
                </span>
              </div>

              <div className="space-y-3">
                {cat.modules.map((mod) => {
                  const shouldExpandTopics =
                    Boolean(filters.categorySlug) ||
                    hasActiveFilter ||
                    mod.status === "in_progress" ||
                    mod.revisionDueCount > 0;

                  return (
                    <Card
                      key={mod.id}
                      className="border-neutral-800 bg-neutral-900/90 text-neutral-100"
                    >
                      <CardHeader className="pb-2.5 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-neutral-950 border border-neutral-800 text-neutral-400">
                              #{mod.order}
                            </span>
                            <CardTitle className="text-sm sm:text-base font-semibold text-neutral-100">
                              {mod.title}
                            </CardTitle>
                            <StatusBadge status={mod.status} />
                            <Badge
                              variant="outline"
                              className="text-[10px] border-neutral-800 text-neutral-400"
                            >
                              {mod.kind === "course_module" ? "Course Module" : "Skill Topics"}
                            </Badge>
                            {mod.revisionDueCount > 0 && (
                              <Badge
                                variant="outline"
                                className="text-[10px] border-amber-800/80 text-amber-300"
                              >
                                {mod.revisionDueCount} due
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-3 text-xs shrink-0">
                            {mod.kind === "topic_module" && (
                              <span className="text-neutral-400 font-mono">
                                {mod.completedTopicCount}/{mod.topicCount} topics
                              </span>
                            )}
                            <span className="font-mono font-bold text-neutral-200">
                              {mod.progressPercent}%
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-400">
                          <span>
                            {mod.subtitle}
                            {mod.prerequisites.length > 0
                              ? ` • Prerequisites: ${mod.prerequisites.join(", ")}`
                              : ""}
                          </span>
                          {mod.questionBankSkillSlug && (
                            <Link
                              href={`/interview-questions?skill=${encodeURIComponent(
                                mod.questionBankSkillSlug
                              )}`}
                              className="inline-flex items-center gap-1 text-cyan-400 hover:text-cyan-300 font-medium"
                            >
                              <HelpCircle className="h-3.5 w-3.5" />
                              Practice Questions
                              {mod.questionCount > 0 ? ` (${mod.questionCount})` : ""}
                            </Link>
                          )}
                        </div>

                        <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              mod.status === "completed"
                                ? "bg-emerald-500"
                                : mod.status === "in_progress"
                                  ? "bg-amber-500"
                                  : "bg-neutral-700"
                            }`}
                            style={{ width: `${mod.progressPercent}%` }}
                          />
                        </div>
                      </CardHeader>

                      <CardContent className="pt-0">
                        {mod.courseModule && (
                          <div className="space-y-2">
                            {mod.courseModule.notes && (
                              <p className="text-xs text-neutral-400 italic">
                                Note: {mod.courseModule.notes}
                              </p>
                            )}
                            <CourseModuleInlineEditor
                              moduleId={mod.courseModule.id}
                              initialPercent={Number(mod.courseModule.completion_percent)}
                              initialNotes={mod.courseModule.notes}
                            />
                          </div>
                        )}

                        {mod.topics.length > 0 && (
                          <details open={shouldExpandTopics} className="group pt-1">
                            <summary className="cursor-pointer list-none text-xs font-medium text-neutral-300 hover:text-neutral-100 py-1.5 flex items-center justify-between select-none">
                              <span>
                                Topics in Learning Order ({mod.topics.length})
                              </span>
                              <span className="text-[11px] text-neutral-500 group-open:hidden">
                                Expand topics →
                              </span>
                              <span className="text-[11px] text-neutral-500 hidden group-open:inline">
                                Hide topics
                              </span>
                            </summary>

                            <ul className="mt-2 divide-y divide-neutral-800/80 border border-neutral-800/80 rounded-lg bg-neutral-950/60">
                              {mod.topics.map((topic) => (
                                <li
                                  key={topic.id}
                                  className="px-3 py-2.5 flex flex-col gap-1"
                                >
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                      <span className="text-[11px] font-mono text-neutral-500">
                                        {topic.order}.
                                      </span>
                                      <span className="text-xs font-medium text-neutral-100">
                                        {topic.name}
                                      </span>
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] ${
                                          topic.priority === "high"
                                            ? "border-rose-900/70 text-rose-300"
                                            : topic.priority === "low"
                                              ? "border-neutral-800 text-neutral-500"
                                              : "border-neutral-700 text-neutral-400"
                                        }`}
                                      >
                                        {topic.priority}
                                      </Badge>
                                      {topic.isRevisionDue && (
                                        <Badge
                                          variant="outline"
                                          className="text-[10px] border-amber-700/80 bg-amber-950/30 text-amber-300"
                                        >
                                          Revision Due
                                        </Badge>
                                      )}
                                      {parseValidIsoDatePrefix(topic.nextRevisionAt) && (
                                        <span className="text-[10px] font-mono text-neutral-500">
                                          Revise: {parseValidIsoDatePrefix(topic.nextRevisionAt)}
                                        </span>
                                      )}
                                      {topic.interviewReady && (
                                        <Badge className="bg-emerald-900/50 text-emerald-300 border border-emerald-700/80 text-[10px]">
                                          <ShieldCheck className="h-3 w-3 mr-0.5" />
                                          Ready
                                        </Badge>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2.5 shrink-0 text-xs">
                                      {topic.confidenceScore ? (
                                        <span className="inline-flex items-center font-mono font-bold text-amber-400">
                                          {topic.confidenceScore}
                                          <Star className="h-3 w-3 fill-amber-400 ml-0.5" />
                                        </span>
                                      ) : (
                                        <span className="text-[11px] text-neutral-500">
                                          Unrated
                                        </span>
                                      )}
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] capitalize ${
                                          topic.assessmentStatus === "strong"
                                            ? "border-emerald-700 text-emerald-400"
                                            : topic.assessmentStatus === "progressing"
                                              ? "border-cyan-700 text-cyan-400"
                                              : topic.assessmentStatus === "needs_work"
                                                ? "border-amber-700 text-amber-400"
                                                : "border-neutral-800 text-neutral-500"
                                        }`}
                                      >
                                        {topic.assessmentStatus.replace("_", " ")}
                                      </Badge>
                                      <TopicAssessmentInlineEditor
                                        topic={topic.rawTopic}
                                        isRevisionDue={topic.isRevisionDue}
                                      />
                                    </div>
                                  </div>

                                  {topic.evidenceNotes && (
                                    <p className="text-[11px] text-neutral-400 italic pl-5">
                                      Evidence: {topic.evidenceNotes}
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
