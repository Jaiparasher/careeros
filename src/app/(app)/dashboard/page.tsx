import Link from "next/link";
import { redirect } from "next/navigation";
import { getRequestProfile, getRequestUser } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Clock,
  RefreshCw,
} from "lucide-react";
import {
  getTodayDashboardData,
  type TodayFocusCard,
} from "@/features/dashboard/today-service";

function formatReadableDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function getSlotAccent(slot: TodayFocusCard["slot"]): {
  badgeClass: string;
  ctaClass: string;
} {
  switch (slot) {
    case "learn":
      return {
        badgeClass: "border-cyan-800/80 bg-cyan-950/30 text-cyan-300",
        ctaClass: "text-cyan-400 hover:text-cyan-300",
      };
    case "code":
      return {
        badgeClass: "border-blue-800/80 bg-blue-950/30 text-blue-300",
        ctaClass: "text-blue-400 hover:text-blue-300",
      };
    case "backend_project":
      return {
        badgeClass: "border-emerald-800/80 bg-emerald-950/30 text-emerald-300",
        ctaClass: "text-emerald-400 hover:text-emerald-300",
      };
    case "speak":
      return {
        badgeClass: "border-amber-800/80 bg-amber-950/30 text-amber-300",
        ctaClass: "text-amber-400 hover:text-amber-300",
      };
  }
}

export default async function DashboardPage() {
  const { supabase, user } = await getRequestUser();

  if (!user) {
    redirect("/login");
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const profilePromise = getRequestProfile();
  const [profile, data] = await Promise.all([
    profilePromise,
    getTodayDashboardData(supabase, user.id, profilePromise, todayStr),
  ]);

  if (!profile) {
    redirect("/onboarding");
  }
  const { allocation, focusCards, weakAreas, revision, progress, partialErrors } = data;

  const targetRoleLabel =
    profile.target_roles?.find((r) => r.toLowerCase().includes("java")) ||
    profile.target_roles?.[0] ||
    "Java Backend Developer";

  return (
    <div className="space-y-6">
      {/* A. Welcome Section */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-800 pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-neutral-500" />
              {formatReadableDate(todayStr)}
            </span>
            <span className="text-neutral-700">•</span>
            <span>{targetRoleLabel}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100">
            Welcome back, {profile.display_name || "Engineer"}
          </h1>
          <p className="text-sm text-neutral-400">
            {progress.sprint.hasActivePlan
              ? `Sprint Day ${progress.sprint.currentDay} of ${progress.sprint.totalDays} (${progress.sprint.percentCompleted}% overall)`
              : "Daily Java Backend focus workspace"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {allocation.isConfigured ? (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-300">
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              <span>Daily Budget:</span>
              <strong className="font-mono text-neutral-100">{allocation.totalMinutes} min</strong>
            </div>
          ) : (
            <Link
              href="/settings"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-950/40 border border-amber-800/70 text-amber-300 hover:bg-amber-950/60 transition-colors"
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Set daily study budget in Settings</span>
            </Link>
          )}
        </div>
      </section>

      {/* No Active Study Plan Prompt */}
      {!progress.sprint.hasActivePlan && (
        <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-medium text-neutral-200">
              No active study plan scheduled
            </p>
            <p className="text-xs text-neutral-400">
              Today&apos;s four blocks use your current topics and Grind 75 queue. Configure a 30/45/60-day sprint to save a daily calendar.
            </p>
          </div>
          <Link
            href="/planner/sprint"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-700 bg-neutral-950 hover:bg-neutral-800 text-xs font-medium text-neutral-200 shrink-0 transition-colors"
          >
            Configure Sprint
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Non-blocking Partial Fetch Notice */}
      {partialErrors.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-rose-900/60 bg-rose-950/20 px-4 py-2.5 text-xs text-rose-300 flex items-center gap-2"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>Some workspace slices could not load completely: {partialErrors[0]}</span>
        </div>
      )}

      {/* B. Today's Focus — Four Actionable Preparation Cards */}
      <section aria-labelledby="todays-focus-heading" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <h2
            id="todays-focus-heading"
            className="text-sm font-semibold uppercase tracking-wider text-neutral-300"
          >
            Today&apos;s Focus
          </h2>
          <span className="text-xs text-neutral-500">
            Allocation: 30% Learn • 25% Code • 30% Backend/Project • 15% Speak
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {focusCards.map((card) => {
            const accent = getSlotAccent(card.slot);
            return (
              <Card
                key={card.slot}
                className="border-neutral-800 bg-neutral-900/90 text-neutral-100 flex flex-col justify-between"
              >
                <CardHeader className="pb-2 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-semibold ${accent.badgeClass}`}
                      >
                        {card.slotLabel}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="text-[10px] border-neutral-700 text-neutral-300"
                      >
                        {card.badge}
                      </Badge>
                      {card.difficulty && (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-neutral-800 text-neutral-400 capitalize"
                        >
                          {card.difficulty}
                        </Badge>
                      )}
                    </div>
                    <span className="text-xs font-mono text-neutral-400 shrink-0">
                      {allocation.isConfigured
                        ? `${card.allocatedMinutes} min`
                        : `${card.allocationPercent}%`}
                    </span>
                  </div>

                  <CardTitle className="text-base font-semibold text-neutral-100 leading-snug line-clamp-2">
                    {card.title}
                  </CardTitle>
                </CardHeader>

                <CardContent className="pt-0 flex flex-col justify-between flex-1 gap-4">
                  <p className="text-xs text-neutral-400 leading-relaxed line-clamp-2">
                    {card.description}
                  </p>

                  <div className="pt-2 border-t border-neutral-800/80 flex items-center justify-between gap-2">
                    {card.secondaryAction ? (
                      <Link
                        href={card.secondaryAction.href}
                        className="text-[11px] text-neutral-400 hover:text-neutral-200 transition-colors"
                      >
                        {card.secondaryAction.label}
                      </Link>
                    ) : (
                      <span />
                    )}
                    <Link
                      href={card.href}
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${accent.ctaClass}`}
                    >
                      <span>{card.ctaLabel}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* C. Weak Areas & D. Revision */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* C. Weak Areas (Max 3) */}
        <Card className="border-neutral-800 bg-neutral-900/80 text-neutral-100">
          <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-semibold text-neutral-200">
              Weak Areas (Top {weakAreas.length > 0 ? weakAreas.length : 3})
            </CardTitle>
            <Link
              href="/learning?tab=topics"
              className="text-xs text-neutral-400 hover:text-neutral-200 transition-colors"
            >
              Assess Topics →
            </Link>
          </CardHeader>
          <CardContent className="pt-0">
            {weakAreas.length === 0 ? (
              <p className="text-xs text-neutral-400 leading-relaxed py-2">
                No weak topics flagged yet. Mark confidence ratings in{" "}
                <Link href="/learning?tab=topics" className="text-neutral-200 underline">
                  Learn
                </Link>{" "}
                or complete a session in{" "}
                <Link href="/interview" className="text-neutral-200 underline">
                  Speak
                </Link>
                .
              </p>
            ) : (
              <ul className="divide-y divide-neutral-800/80">
                {weakAreas.map((area) => (
                  <li
                    key={`${area.source}:${area.topic}`}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-100 truncate">
                        {area.topic}
                      </p>
                      <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                        {area.source} • {area.detail}
                      </p>
                    </div>
                    <Link
                      href={area.href}
                      className="text-xs text-amber-400 hover:text-amber-300 shrink-0 font-medium"
                    >
                      Review →
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* D. Revision */}
        <Card className="border-neutral-800 bg-neutral-900/80 text-neutral-100">
          <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-semibold text-neutral-200 flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 text-neutral-400" />
              Spaced Revision
            </CardTitle>
            <Badge
              variant="outline"
              className={
                revision.overdueDsaCount > 0
                  ? "border-rose-800 text-rose-300 text-[11px]"
                  : revision.totalDueCount > 0
                    ? "border-amber-800 text-amber-300 text-[11px]"
                    : "border-neutral-700 text-neutral-400 text-[11px]"
              }
            >
              {revision.totalDueCount > 0 ? `${revision.totalDueCount} due` : "Up to date"}
            </Badge>
          </CardHeader>
          <CardContent className="pt-0 space-y-3">
            {revision.replacesScheduledSlot && (
              <p className="text-[11px] text-neutral-400 bg-neutral-950/70 border border-neutral-800 rounded-md px-3 py-2">
                Due revisions replace new items inside today&apos;s Learn or Code time budget rather than adding extra hours.
              </p>
            )}

            {revision.items.length > 0 ? (
              <ul className="divide-y divide-neutral-800/80">
                {revision.items.map((item) => (
                  <li
                    key={item.id}
                    className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-neutral-200 truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {item.kind} • {item.isOverdue ? `Overdue (${item.scheduledFor})` : `Due ${item.scheduledFor}`}
                      </p>
                    </div>
                    <Link
                      href={item.href}
                      className="text-xs text-blue-400 hover:text-blue-300 shrink-0 font-medium"
                    >
                      Revise →
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-neutral-400 py-1">
                {revision.nextUpcomingDate
                  ? `No revisions due today. Next DSA revision scheduled for ${revision.nextUpcomingDate}.`
                  : "No pending spaced revisions right now. Logging DSA attempts will schedule 1 → 3 → 7 → 14 → 30 day reviews."}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* E. Progress Summary — Useful Metrics Only */}
      <section aria-labelledby="progress-summary-heading" className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2
            id="progress-summary-heading"
            className="text-xs font-semibold uppercase tracking-wider text-neutral-400"
          >
            Progress Summary
          </h2>
          <Link
            href="/planner"
            className="text-xs text-neutral-400 hover:text-neutral-200 transition-colors"
          >
            Open Full Progress →
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Core (P0) Coverage</span>
            <div className="text-lg font-bold font-mono text-neutral-100">
              {progress.p0Coverage.total > 0
                ? `${progress.p0Coverage.covered} / ${progress.p0Coverage.total}`
                : "Not seeded"}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {progress.p0Coverage.percent !== null
                ? `${progress.p0Coverage.percent}% • ${progress.p0Coverage.sourceLabel}`
                : progress.p0Coverage.sourceLabel}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4 space-y-1">
            <span className="text-[11px] text-neutral-400 block">DSA &amp; Grind 75</span>
            <div className="text-lg font-bold font-mono text-neutral-100">
              {progress.dsa.grind75Synced
                ? `${progress.dsa.grind75Solved} / ${progress.dsa.grind75Total} Grind`
                : `${progress.dsa.totalSolved} / ${progress.dsa.totalTracked} DSA`}
            </div>
            <span className="text-[11px] text-neutral-500 block">
              {progress.dsa.grind75Synced
                ? `${progress.dsa.totalSolved} / ${progress.dsa.totalTracked} total solved`
                : "Grind 75 not synced yet"}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Course Learning</span>
            <div className="text-lg font-bold font-mono text-neutral-100">
              {progress.learning.error
                ? "Unavailable"
                : `${progress.learning.aggregateProgress.toFixed(1)}%`}
            </div>
            <span className="text-[11px] text-neutral-500 block truncate">
              {progress.learning.error
                ? "Retry in Learn"
                : `${progress.learning.completedModules} / ${progress.learning.totalModules} modules done`}
            </span>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/70 p-4 space-y-1">
            <span className="text-[11px] text-neutral-400 block">Recent Mock Interview</span>
            {progress.recentInterview ? (
              <>
                <div className="text-lg font-bold font-mono text-neutral-100">
                  {progress.recentInterview.score !== null
                    ? `${progress.recentInterview.score} / 10`
                    : progress.recentInterview.percentage !== null
                      ? `${progress.recentInterview.percentage}%`
                      : "Unscored"}
                </div>
                <span className="text-[11px] text-neutral-500 block truncate">
                  {progress.recentInterview.category} •{" "}
                  <Link
                    href={`/interview/${progress.recentInterview.sessionId}`}
                    className="text-neutral-300 hover:underline"
                  >
                    Review
                  </Link>
                </span>
              </>
            ) : (
              <>
                <div className="text-lg font-bold font-mono text-neutral-100">None yet</div>
                <span className="text-[11px] text-neutral-500 block">
                  <Link href="/interview" className="text-neutral-300 hover:underline">
                    Start first mock interview →
                  </Link>
                </span>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
