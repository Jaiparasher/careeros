import { Suspense } from "react";
import { redirect } from "next/navigation";
import { QueryNavLink } from "@/components/ui/query-nav-link";
import { getRequestUser } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import {
  Code2,
  CheckCircle2,
  AlertCircle,
  Clock,
  ListChecks,
  Layers,
  Flame,
  Target,
  Bookmark,
} from "lucide-react";
import { DSATable } from "./components/dsa-table";
import { RevisionBanner } from "./components/revision-banner";
import { DSAHeaderActions } from "./components/dsa-header-actions";
import {
  getDSAStats,
  getQuestions,
  getDueRevisions,
  type GetQuestionsOptions,
} from "@/features/dsa/service";
import { fetchDSAPracticeAnalytics } from "@/features/dsa/analytics";
import { resolveBuiltInPublicSpec } from "@/features/dsa/specs-catalog";

interface SearchParams {
  tab?: string;
  status?: string;
  difficulty?: string;
  pattern?: string;
  page?: string;
  q?: string;
}

function StatCard({
  icon: Icon,
  label,
  value,
  highlight,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
  highlight?: "green" | "orange" | "blue" | "red";
}) {
  const colorMap = {
    green: "text-green-400",
    orange: "text-orange-400",
    blue: "text-blue-400",
    red: "text-red-400",
  };
  const valueClass = highlight ? colorMap[highlight] : "text-neutral-100";

  return (
    <Card className="border-neutral-800 bg-neutral-900 flex flex-col items-center justify-center p-4 text-center gap-1">
      <Icon className="h-4 w-4 text-neutral-500 mb-1" />
      <span className={`text-2xl font-bold font-mono ${valueClass}`}>{value}</span>
      <span className="text-xs text-neutral-500">{label}</span>
    </Card>
  );
}

export default async function DSAPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const [{ supabase, user }, sp] = await Promise.all([
    getRequestUser(),
    searchParams,
  ]);

  if (!user) redirect("/login");
  const tab = sp.tab ?? "all";
  const parsedPage = Number.parseInt(sp.page ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const pageSize = 25;
  const difficulty = sp.difficulty;
  const status = sp.status;
  const pattern = sp.pattern;
  const search = sp.q;

  const today = new Date().toISOString().slice(0, 10);

  const queryOpts: GetQuestionsOptions = {
    page,
    pageSize,
    difficulty: difficulty || undefined,
    status: status || undefined,
    pattern: pattern || undefined,
    search: search || undefined,
    collection:
      tab === "grind75"
        ? "grind75"
        : tab === "java-backend"
          ? "java-backend"
          : undefined,
    bookmarkedOnly: tab === "bookmarked" ? true : undefined,
  };

  const loadErrors: string[] = [];

  const [stats, questionsResult, dueRevisions, analytics] = await Promise.all([
    getDSAStats(supabase, user.id).catch((err: unknown) => {
      loadErrors.push(err instanceof Error ? err.message : "Failed to load DSA statistics");
      return {
        total: 0,
        not_started: 0,
        attempted: 0,
        solved: 0,
        needs_revision: 0,
        grind75_linked: 0,
        grind75_solved: 0,
        overdue_revisions: 0,
      };
    }),
    tab === "due"
      ? Promise.resolve({ data: [], count: 0 })
      : getQuestions(supabase, user.id, queryOpts).catch((err: unknown) => {
        loadErrors.push(err instanceof Error ? err.message : "Failed to load DSA questions");
        return {
          data: [],
          count: 0,
        };
      }),
    getDueRevisions(supabase, user.id, today).catch((err: unknown) => {
      loadErrors.push(err instanceof Error ? err.message : "Failed to load due revisions");
      return [];
    }),
    fetchDSAPracticeAnalytics(supabase, user.id, today),
  ]);

  const tabs = [
    { key: "all", label: "All Questions" },
    { key: "grind75", label: "Grind 75" },
    { key: "java-backend", label: "Java Backend" },
    { key: "bookmarked", label: "Bookmarked" },
    { key: "due", label: "Due Today" },
  ];

  function tabHref(key: string) {
    const params = new URLSearchParams();
    params.set("tab", key);
    return `/dsa?${params.toString()}`;
  }

  let displayQuestions = questionsResult.data;
  let displayTotal = questionsResult.count;

  if (tab === "due") {
    const seenDueQuestionIds = new Set<string>();
    const dueQuestionRows = dueRevisions
      .map((r) => ({
        ...r.question,
        url: r.question.url ?? null,
        normalized_url: r.question.normalized_url ?? null,
        status: r.question.status ?? ("needs_revision" as const),
        collection_tags: r.question.collection_tags ?? [],
        collection_order: r.question.collection_order ?? null,
        patterns: r.question.patterns ?? [],
        created_at: r.question.created_at ?? r.created_at,
        updated_at: r.question.updated_at ?? r.updated_at,
      }))
      .filter((q) => {
        if (seenDueQuestionIds.has(q.id)) return false;
        seenDueQuestionIds.add(q.id);
        return true;
      });

    const normalizedSearch = search?.trim().toLowerCase() || "";
    const normalizedPattern = pattern?.trim().toLowerCase() || "";

    const filteredDue = dueQuestionRows.filter((q) => {
      if (difficulty && q.difficulty !== difficulty) return false;
      if (status && q.status !== status) return false;
      if (
        normalizedPattern &&
        !q.patterns.some((p) => p.toLowerCase().includes(normalizedPattern))
      ) {
        return false;
      }
      if (normalizedSearch && !q.title.toLowerCase().includes(normalizedSearch)) {
        return false;
      }
      return true;
    });

    displayTotal = filteredDue.length;
    const fromIdx = (page - 1) * pageSize;
    displayQuestions = filteredDue.slice(fromIdx, fromIdx + pageSize);
  }

  const specReadyIds = displayQuestions
    .filter((q) => Boolean(q.spec_id || resolveBuiltInPublicSpec(q)))
    .map((q) => q.id);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-800 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100 flex items-center gap-2">
            <Code2 className="h-6 w-6 text-blue-400" />
            DSA Practice
          </h1>
          <p className="text-sm text-neutral-400 mt-1">
            Track attempts, spaced revisions, and Grind 75 Core 75 progress.
          </p>
        </div>

        {/* Action buttons (Add, Sync Grind 75, Import CSV, Export CSV) */}
        <DSAHeaderActions />
      </div>

      {loadErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-red-800/80 bg-red-950/40 px-4 py-3 text-xs text-red-200 flex items-start gap-2.5"
        >
          <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold block text-red-100">
              Unable to load complete DSA workspace data
            </span>
            <span className="text-red-300/90">{loadErrors.join(" • ")}</span>
          </div>
        </div>
      )}

      {/* Revision Banner */}
      {(dueRevisions.length > 0 || stats.overdue_revisions > 0) && (
        <RevisionBanner
          dueCount={dueRevisions.length}
          overdueCount={stats.overdue_revisions}
        />
      )}

      {/* Stats Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <StatCard icon={Layers} label="Total Questions" value={stats.total} />
        <StatCard icon={CheckCircle2} label="Solved" value={stats.solved} highlight="green" />
        <StatCard
          icon={AlertCircle}
          label="Needs Revision"
          value={stats.needs_revision}
          highlight="orange"
        />
        <StatCard icon={Clock} label="Due Today" value={dueRevisions.length} highlight="blue" />
        <StatCard
          icon={ListChecks}
          label="Grind 75"
          value={`${stats.grind75_solved}/${stats.grind75_linked || 75}`}
          highlight="blue"
        />
      </div>

      {/* Practice Consistency & Topic Focus Strip */}
      <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="inline-flex items-center gap-1.5 text-neutral-300">
            <Flame className="h-3.5 w-3.5 text-orange-400" />
            Streak: <strong className="font-mono text-neutral-100">{analytics.currentStreakDays}d</strong>
            <span className="text-neutral-500">(best {analytics.longestStreakDays}d)</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-neutral-300">
            <Target className="h-3.5 w-3.5 text-green-400" />
            Independent Accuracy:{" "}
            <strong className="font-mono text-neutral-100">
              {analytics.independentAccuracyPercent !== null
                ? `${analytics.independentAccuracyPercent}%`
                : "No graded attempts yet"}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-neutral-300">
            <Bookmark className="h-3.5 w-3.5 text-amber-400" />
            Bookmarked: <strong className="font-mono text-neutral-100">{analytics.bookmarkedCount}</strong>
          </span>
          <span className="text-neutral-400">
            Built-in Specs: <strong className="font-mono text-blue-300">{analytics.specsAvailableCount}</strong>
          </span>
        </div>

        {analytics.weakPatterns.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-neutral-500 mr-1">Focus topics:</span>
            {analytics.weakPatterns.slice(0, 4).map((wp) => (
              <QueryNavLink
                key={wp.pattern}
                href={`/dsa?tab=${tab}&pattern=${encodeURIComponent(wp.pattern)}`}
                className="rounded border border-neutral-700 bg-neutral-950/60 px-2 py-0.5 text-[11px] text-neutral-300 hover:border-blue-600 hover:text-blue-300 transition-colors"
              >
                {wp.pattern} ({wp.solved}/{wp.total})
              </QueryNavLink>
            ))}
          </div>
        )}
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-1 border-b border-neutral-800 overflow-x-auto">
        {tabs.map((t) => (
          <QueryNavLink
            key={t.key}
            href={tabHref(t.key)}
            className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 whitespace-nowrap ${tab === t.key
              ? "border-blue-500 text-blue-400"
              : "border-transparent text-neutral-400 hover:text-neutral-200"
              }`}
          >
            {t.label}
            {t.key === "due" && dueRevisions.length > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-orange-500/20 text-orange-400 text-xs px-1.5 py-0.5 font-mono">
                {dueRevisions.length}
              </span>
            )}
            {t.key === "bookmarked" && analytics.bookmarkedCount > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-amber-500/15 text-amber-300 text-xs px-1.5 py-0.5 font-mono">
                {analytics.bookmarkedCount}
              </span>
            )}
          </QueryNavLink>
        ))}
      </div>

      {/* Filter Row */}
      <form
        key={`${tab}|${search ?? ""}|${difficulty ?? ""}|${status ?? ""}|${pattern ?? ""}`}
        method="GET"
        action="/dsa"
        className="flex flex-wrap gap-2 items-center"
      >
        <input type="hidden" name="tab" value={tab} />
        <input
          name="q"
          aria-label="Search DSA questions"
          defaultValue={search}
          placeholder="Search questions..."
          className="flex-1 min-w-48 rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-blue-600 focus:outline-none"
        />
        <select
          name="difficulty"
          aria-label="Filter by difficulty"
          defaultValue={difficulty ?? ""}
          className="rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 focus:border-blue-600 focus:outline-none"
        >
          <option value="">All Difficulties</option>
          <option value="easy">Easy</option>
          <option value="medium">Medium</option>
          <option value="hard">Hard</option>
        </select>
        <select
          name="status"
          aria-label="Filter by completion status"
          defaultValue={status ?? ""}
          className="rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 focus:border-blue-600 focus:outline-none"
        >
          <option value="">All Statuses</option>
          <option value="not_started">Not Started</option>
          <option value="attempted">Attempted</option>
          <option value="solved">Solved</option>
          <option value="needs_revision">Needs Revision</option>
        </select>
        <input
          name="pattern"
          aria-label="Filter by topic or pattern"
          defaultValue={pattern}
          placeholder="Topic/Pattern..."
          className="rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-blue-600 focus:outline-none w-36"
        />
        <button
          type="submit"
          className="rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 transition-colors"
        >
          Filter
        </button>
        <QueryNavLink
          href={`/dsa?tab=${tab}`}
          className="text-xs text-neutral-500 hover:text-neutral-300 px-2 py-2"
        >
          Reset
        </QueryNavLink>
      </form>

      {/* Question Table */}
      <Suspense
        fallback={
          <div className="rounded-lg border border-neutral-800 bg-neutral-900/50 p-12 text-center text-neutral-500">
            Loading questions...
          </div>
        }
      >
        <DSATable
          questions={displayQuestions}
          total={displayTotal}
          page={page}
          specReadyIds={specReadyIds}
        />
      </Suspense>
    </div>
  );
}
