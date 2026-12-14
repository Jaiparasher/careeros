import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProfileRecord } from "@/features/profile/service";
import type { DSAQuestionRow, RevisionScheduleRow } from "@/features/dsa/service";
import type { LearningTopic, DashboardModuleSummary } from "@/features/learning/service";
import {
  isTopicRevisionDue,
  selectNextLearningTarget,
  summarizeCourseProgress,
} from "@/features/learning/curriculum";
import type { StudyPlanRecord } from "@/features/planner/service";

export interface DailyAllocation {
  totalMinutes: number;
  isConfigured: boolean;
  learnMinutes: number;
  codeMinutes: number;
  backendProjectMinutes: number;
  speakMinutes: number;
}

export interface TodayFocusCard {
  slot: "learn" | "code" | "backend_project" | "speak";
  slotLabel: string;
  allocationPercent: number;
  allocatedMinutes: number;
  title: string;
  description: string;
  badge: string;
  difficulty?: string | null;
  href: string;
  ctaLabel: string;
  isRevisionReplacement: boolean;
  secondaryAction?: {
    label: string;
    href: string;
  } | null;
}

export interface WeakAreaItem {
  topic: string;
  category: string;
  source: "Mock Interview" | "Question Bank" | "Topic Confidence";
  detail: string;
  href: string;
}

export interface RevisionSummary {
  overdueDsaCount: number;
  dueTodayDsaCount: number;
  dueQuestionBankCount: number;
  dueLearningTopicsCount: number;
  totalDueCount: number;
  replacesScheduledSlot: boolean;
  nextUpcomingDate: string | null;
  items: Array<{
    id: string;
    title: string;
    kind: "DSA" | "Concept";
    scheduledFor: string;
    isOverdue: boolean;
    href: string;
  }>;
}

export interface TodayProgressSummary {
  p0Coverage: {
    covered: number;
    total: number;
    percent: number | null;
    sourceLabel: string;
  };
  dsa: {
    grind75Solved: number;
    grind75Total: number;
    grind75Synced: boolean;
    totalSolved: number;
    totalTracked: number;
  };
  learning: {
    aggregateProgress: number;
    completedModules: number;
    totalModules: number;
    inProgressModule: DashboardModuleSummary | null;
    error: string | null;
  };
  recentInterview: {
    sessionId: string;
    category: string;
    score: number | null;
    percentage: number | null;
    completedAt: string | null;
  } | null;
  sprint: {
    hasActivePlan: boolean;
    planName: string | null;
    currentDay: number | null;
    totalDays: number | null;
    completedTasks: number;
    totalTasks: number;
    percentCompleted: number;
    todayPlannedTasks: number;
    todayCompletedTasks: number;
  };
}

export interface TodayDashboardData {
  todayStr: string;
  allocation: DailyAllocation;
  focusCards: [TodayFocusCard, TodayFocusCard, TodayFocusCard, TodayFocusCard];
  weakAreas: WeakAreaItem[];
  revision: RevisionSummary;
  progress: TodayProgressSummary;
  partialErrors: string[];
}

interface QuestionBankSlimRow {
  id: string;
  skill_slug: string;
  skill_name: string;
  skill_category: string;
  topic: string;
  question_title: string;
  question_type: string;
  difficulty: "basic" | "intermediate" | "advanced";
  priority: "critical" | "high" | "medium" | "low";
  status: "not_started" | "learning" | "attempted" | "answered" | "needs_revision" | "strong";
  confidence_score: number | null;
  next_revision_at: string | null;
  estimated_minutes: number;
}

interface InterviewSessionSlimRow {
  id: string;
  category: string;
  difficulty: string;
  status: string;
  overall_score: number | string | null;
  summary_json: {
    overallPercentage?: number;
    scoredCount?: number;
    attemptedCount?: number;
    dimensionAverages?: Record<string, number | null>;
    weakAreas?: string[];
    skillBreakdown?: Array<{
      skill: string;
      averageScore: number;
      questionCount: number;
    }>;
  } | null;
  created_at: string;
  completed_at: string | null;
}

interface SprintTaskSlimRow {
  id: string;
  title: string;
  description: string | null;
  category: string;
  planned_for: string;
  estimated_minutes: number;
  priority: "low" | "normal" | "high";
  status: "pending" | "in_progress" | "completed" | "deferred";
  question_id: string | null;
  interview_question_id: string | null;
}

const JAVA_BACKEND_CATEGORIES = new Set([
  "java-backend",
  "databases",
  "api-and-integration",
  "programming-languages",
  "computer-science",
  "system-design",
  "career-and-projects",
]);

function isJavaBackendQuestion(q: QuestionBankSlimRow): boolean {
  if (q.skill_category === "programming-languages") {
    return q.skill_slug === "java";
  }
  return JAVA_BACKEND_CATEGORIES.has(q.skill_category);
}

/**
 * Splits a user's configured daily study minutes using the Java Backend 1-3 YOE distribution:
 * 30% Concepts/Learning, 25% Coding, 30% Backend/Project, 15% System Design/Behavioural.
 * Does not fabricate or hardcode 120 when `dailyAvailableMinutes` is unset/zero.
 */
export function calculateDailyAllocation(
  dailyAvailableMinutes?: number | null
): DailyAllocation {
  const valid =
    typeof dailyAvailableMinutes === "number" &&
    Number.isFinite(dailyAvailableMinutes) &&
    dailyAvailableMinutes > 0;

  if (!valid) {
    return {
      totalMinutes: 0,
      isConfigured: false,
      learnMinutes: 0,
      codeMinutes: 0,
      backendProjectMinutes: 0,
      speakMinutes: 0,
    };
  }

  const totalMinutes = Math.round(dailyAvailableMinutes);
  const learnMinutes = Math.round(totalMinutes * 0.3);
  const codeMinutes = Math.round(totalMinutes * 0.25);
  const backendProjectMinutes = Math.round(totalMinutes * 0.3);
  const speakMinutes = Math.max(0, totalMinutes - learnMinutes - codeMinutes - backendProjectMinutes);

  return {
    totalMinutes,
    isConfigured: true,
    learnMinutes,
    codeMinutes,
    backendProjectMinutes,
    speakMinutes,
  };
}

export interface RawTodayInputs {
  todayStr: string;
  dailyAvailableMinutes: number | null;
  modules: DashboardModuleSummary[];
  modulesError: string | null;
  topics: LearningTopic[];
  dsaQuestions: DSAQuestionRow[];
  pendingDsaRevisions: RevisionScheduleRow[];
  questionBank: QuestionBankSlimRow[];
  interviewSessions: InterviewSessionSlimRow[];
  activePlan: StudyPlanRecord | null;
  completedTaskQuestionIds: string[];
  activePlanTasks: SprintTaskSlimRow[];
  partialErrors: string[];
}

export function buildTodayDashboardResult(input: RawTodayInputs): TodayDashboardData {
  const {
    todayStr,
    dailyAvailableMinutes,
    modules,
    modulesError,
    topics,
    dsaQuestions,
    pendingDsaRevisions,
    questionBank,
    interviewSessions,
    activePlan,
    completedTaskQuestionIds,
    activePlanTasks,
    partialErrors,
  } = input;

  const allocation = calculateDailyAllocation(dailyAvailableMinutes);
  const completedTaskSet = new Set(completedTaskQuestionIds);
  const dsaById = new Map(dsaQuestions.map((q) => [q.id, q]));

  // ─── 1. Learning Progress & DSA / Sprint Stats (via shared curriculum logic) ─
  const courseSummary = summarizeCourseProgress(modules);
  const aggregateProgress = courseSummary.aggregateProgress;
  const completedModules = courseSummary.completedCount;
  const inProgressModule = courseSummary.inProgressModule;
  const nextIncompleteModule = courseSummary.nextIncompleteModule;

  const grind75Rows = dsaQuestions.filter((q) => q.collection_tags?.includes("grind75"));
  const grind75Solved = grind75Rows.filter(
    (q) => q.status === "solved" || completedTaskSet.has(q.id)
  ).length;
  const totalSolvedDsa = dsaQuestions.filter(
    (q) => q.status === "solved" || completedTaskSet.has(q.id)
  ).length;

  // Sprint progress
  let sprintSummary: TodayProgressSummary["sprint"] = {
    hasActivePlan: false,
    planName: null,
    currentDay: null,
    totalDays: null,
    completedTasks: 0,
    totalTasks: 0,
    percentCompleted: 0,
    todayPlannedTasks: 0,
    todayCompletedTasks: 0,
  };

  const pendingTodayTasks = activePlanTasks.filter(
    (t) => t.planned_for === todayStr && t.status !== "completed" && t.status !== "deferred"
  );

  if (activePlan) {
    const start = new Date(activePlan.starts_on);
    const end = new Date(activePlan.target_ends_on);
    const now = new Date(`${todayStr}T00:00:00.000Z`);
    const totalDays = Math.max(
      1,
      Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1
    );
    const diffDays = Math.max(
      1,
      Math.ceil((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1
    );
    const totalTasks = activePlanTasks.length;
    const completedTasks = activePlanTasks.filter((t) => t.status === "completed").length;
    const todayTasks = activePlanTasks.filter((t) => t.planned_for === todayStr);

    sprintSummary = {
      hasActivePlan: true,
      planName: activePlan.name,
      currentDay: Math.min(diffDays, totalDays),
      totalDays,
      completedTasks,
      totalTasks,
      percentCompleted: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      todayPlannedTasks: todayTasks.length,
      todayCompletedTasks: todayTasks.filter((t) => t.status === "completed").length,
    };
  }

  // ─── 2. Revision Calculation (DSA + Concept Revisions) ─────────────────────
  const overdueDsa = pendingDsaRevisions.filter((r) => r.scheduled_for < todayStr);
  const dueTodayDsa = pendingDsaRevisions.filter((r) => r.scheduled_for === todayStr);
  const upcomingDsa = pendingDsaRevisions.find((r) => r.scheduled_for > todayStr) ?? null;

  const dueConceptQuestions = questionBank.filter(
    (q) => q.status === "needs_revision" || (q.next_revision_at !== null && q.next_revision_at <= todayStr)
  );
  const dueLearningTopics = topics.filter((t) => isTopicRevisionDue(t, todayStr));

  const dueRevisionItems: RevisionSummary["items"] = [];
  for (const rev of [...overdueDsa, ...dueTodayDsa].slice(0, 3)) {
    const q = dsaById.get(rev.question_id);
    dueRevisionItems.push({
      id: rev.id,
      title: q?.title || "DSA Problem Revision",
      kind: "DSA",
      scheduledFor: rev.scheduled_for,
      isOverdue: rev.scheduled_for < todayStr,
      href: `/dsa/${rev.question_id}`,
    });
  }
  for (const q of dueConceptQuestions.slice(0, Math.max(0, 4 - dueRevisionItems.length))) {
    dueRevisionItems.push({
      id: q.id,
      title: q.question_title,
      kind: "Concept",
      scheduledFor: q.next_revision_at || todayStr,
      isOverdue: Boolean(q.next_revision_at && q.next_revision_at < todayStr),
      href: `/interview-questions/${q.id}`,
    });
  }

  const totalDueRevisions =
    overdueDsa.length + dueTodayDsa.length + dueConceptQuestions.length + dueLearningTopics.length;
  const revisionReplacesCoding = overdueDsa.length + dueTodayDsa.length > 0;
  const revisionReplacesLearn = dueConceptQuestions.length + dueLearningTopics.length > 0;

  // ─── 3. Card 1: LEARN (30%) ────────────────────────────────────────────────
  const usedQuestionIds = new Set<string>();
  const dueJavaQuestion =
    dueConceptQuestions.find(isJavaBackendQuestion) ?? dueConceptQuestions[0] ?? null;

  const incompleteCriticalJavaQuestion =
    questionBank.find(
      (q) =>
        isJavaBackendQuestion(q) &&
        q.priority === "critical" &&
        q.status !== "strong" &&
        q.status !== "answered"
    ) ??
    questionBank.find(
      (q) => isJavaBackendQuestion(q) && q.status !== "strong" && q.status !== "answered"
    ) ??
    null;

  const learningTarget = selectNextLearningTarget({
    modules,
    topics,
    todayStr,
  });

  let learnCard: TodayFocusCard;
  if (dueJavaQuestion) {
    usedQuestionIds.add(dueJavaQuestion.id);
    learnCard = {
      slot: "learn",
      slotLabel: "Learn (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.learnMinutes,
      title: dueJavaQuestion.question_title,
      description: `Revision due for ${dueJavaQuestion.skill_name} (${dueJavaQuestion.topic}) — replaces a new concept today.`,
      badge: "Revision Replaces New",
      difficulty: dueJavaQuestion.difficulty,
      href: `/interview-questions/${dueJavaQuestion.id}`,
      ctaLabel: "Continue",
      isRevisionReplacement: true,
    };
  } else if (learningTarget?.isRevisionDue) {
    learnCard = {
      slot: "learn",
      slotLabel: "Learn (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.learnMinutes,
      title: learningTarget.title,
      description: learningTarget.subtitle,
      badge: "Revision Replaces New",
      href: learningTarget.href,
      ctaLabel: "Continue",
      isRevisionReplacement: true,
    };
  } else if (incompleteCriticalJavaQuestion) {
    usedQuestionIds.add(incompleteCriticalJavaQuestion.id);
    learnCard = {
      slot: "learn",
      slotLabel: "Learn (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.learnMinutes,
      title: incompleteCriticalJavaQuestion.question_title,
      description: `P0 focus: ${incompleteCriticalJavaQuestion.skill_name} — ${incompleteCriticalJavaQuestion.topic}.`,
      badge: "P0 Java Backend",
      difficulty: incompleteCriticalJavaQuestion.difficulty,
      href: `/interview-questions/${incompleteCriticalJavaQuestion.id}`,
      ctaLabel: "Continue",
      isRevisionReplacement: false,
    };
  } else if (learningTarget) {
    learnCard = {
      slot: "learn",
      slotLabel: "Learn (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.learnMinutes,
      title: learningTarget.title,
      description: learningTarget.subtitle,
      badge: learningTarget.kind === "course_module" ? "Course Module" : "P0 Topic",
      href: learningTarget.href,
      ctaLabel: "Continue",
      isRevisionReplacement: false,
    };
  } else {
    learnCard = {
      slot: "learn",
      slotLabel: "Learn (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.learnMinutes,
      title: "Review Java & Spring Concepts",
      description: "Browse the structured curriculum, topic confidence matrix, or question bank.",
      badge: "Java Backend",
      href: "/learning",
      ctaLabel: "Continue",
      isRevisionReplacement: false,
    };
  }

  // ─── 4. Card 2: CODE (25%) ─────────────────────────────────────────────────
  const firstDueDsaRev = overdueDsa[0] ?? dueTodayDsa[0] ?? null;
  const pendingTodayDsaTask = pendingTodayTasks.find(
    (t) => (t.category === "grind75" || t.category === "dsa") && t.question_id
  );
  const nextUnsolvedGrind =
    grind75Rows.find((q) => q.status !== "solved" && !completedTaskSet.has(q.id)) ?? null;
  const nextUnsolvedAnyDsa =
    dsaQuestions.find((q) => q.status !== "solved" && !completedTaskSet.has(q.id)) ?? null;

  let codeCard: TodayFocusCard;
  if (firstDueDsaRev) {
    const revQ = dsaById.get(firstDueDsaRev.question_id);
    const isOverdue = firstDueDsaRev.scheduled_for < todayStr;
    codeCard = {
      slot: "code",
      slotLabel: "Code (25%)",
      allocationPercent: 25,
      allocatedMinutes: allocation.codeMinutes,
      title: revQ?.title || "Scheduled DSA Revision",
      description: `${isOverdue ? "Overdue" : "Due today"} (${firstDueDsaRev.interval_days}-day spaced repetition) — replaces new DSA coding today.`,
      badge: "Revision Replaces New",
      difficulty: revQ?.difficulty || null,
      href: `/dsa/${firstDueDsaRev.question_id}`,
      ctaLabel: "Solve",
      isRevisionReplacement: true,
    };
  } else if (pendingTodayDsaTask && pendingTodayDsaTask.question_id) {
    const taskQ = dsaById.get(pendingTodayDsaTask.question_id);
    codeCard = {
      slot: "code",
      slotLabel: "Code (25%)",
      allocationPercent: 25,
      allocatedMinutes: allocation.codeMinutes,
      title: taskQ?.title || pendingTodayDsaTask.title,
      description: taskQ?.patterns?.length
        ? `Sprint DSA problem • Pattern: ${taskQ.patterns.slice(0, 2).join(", ")}`
        : "Scheduled Grind 75 coding problem in today's sprint.",
      badge: taskQ?.collection_order ? `Grind 75 #${taskQ.collection_order}` : "Sprint Coding",
      difficulty: taskQ?.difficulty || null,
      href: `/dsa/${pendingTodayDsaTask.question_id}`,
      ctaLabel: "Solve",
      isRevisionReplacement: false,
    };
  } else if (nextUnsolvedGrind) {
    codeCard = {
      slot: "code",
      slotLabel: "Code (25%)",
      allocationPercent: 25,
      allocatedMinutes: allocation.codeMinutes,
      title: nextUnsolvedGrind.title,
      description: nextUnsolvedGrind.patterns?.length
        ? `Grind 75 #${nextUnsolvedGrind.collection_order ?? ""} • ${nextUnsolvedGrind.patterns.slice(0, 2).join(", ")}`
        : `Next uncompleted Grind 75 problem #${nextUnsolvedGrind.collection_order ?? ""}`,
      badge: `Grind 75 #${nextUnsolvedGrind.collection_order ?? ""}`.trim(),
      difficulty: nextUnsolvedGrind.difficulty,
      href: `/dsa/${nextUnsolvedGrind.id}`,
      ctaLabel: "Solve",
      isRevisionReplacement: false,
    };
  } else if (nextUnsolvedAnyDsa) {
    codeCard = {
      slot: "code",
      slotLabel: "Code (25%)",
      allocationPercent: 25,
      allocatedMinutes: allocation.codeMinutes,
      title: nextUnsolvedAnyDsa.title,
      description: nextUnsolvedAnyDsa.patterns?.length
        ? `Pattern focus: ${nextUnsolvedAnyDsa.patterns.slice(0, 2).join(", ")}`
        : "Next uncompleted DSA problem in your tracker.",
      badge: "DSA Practice",
      difficulty: nextUnsolvedAnyDsa.difficulty,
      href: `/dsa/${nextUnsolvedAnyDsa.id}`,
      ctaLabel: "Solve",
      isRevisionReplacement: false,
    };
  } else {
    codeCard = {
      slot: "code",
      slotLabel: "Code (25%)",
      allocationPercent: 25,
      allocatedMinutes: allocation.codeMinutes,
      title: grind75Rows.length === 0 ? "Sync Grind 75 Collection" : "All Tracked DSA Solved",
      description:
        grind75Rows.length === 0
          ? "Import the 75 Core problems in Code to begin pattern-based Java DSA practice."
          : "Revisit solved patterns or add targeted Java coding problems.",
      badge: "DSA & Coding",
      href: "/dsa?tab=grind75",
      ctaLabel: "Solve",
      isRevisionReplacement: false,
    };
  }

  // ─── 5. Card 3: BACKEND / PROJECT (30%) ────────────────────────────────────
  const pendingBackendTask = pendingTodayTasks.find(
    (t) =>
      (t.category === "spring_boot" ||
        t.category === "java" ||
        t.category === "cs_fundamentals" ||
        t.category === "project" ||
        t.category === "interview_question") &&
      (!t.interview_question_id || !usedQuestionIds.has(t.interview_question_id))
  );

  const practicalBackendQuestion =
    questionBank.find(
      (q) =>
        !usedQuestionIds.has(q.id) &&
        q.status !== "strong" &&
        q.status !== "answered" &&
        (q.question_type === "practical_scenario" ||
          q.question_type === "project_deep_dive" ||
          q.question_type === "debugging" ||
          q.question_type === "sql_exercise") &&
        isJavaBackendQuestion(q)
    ) ??
    questionBank.find(
      (q) =>
        !usedQuestionIds.has(q.id) &&
        q.status !== "strong" &&
        q.status !== "answered" &&
        (q.skill_category === "java-backend" ||
          q.skill_category === "databases" ||
          q.skill_category === "career-and-projects")
    ) ??
    null;

  let backendProjectCard: TodayFocusCard;
  if (pendingBackendTask) {
    backendProjectCard = {
      slot: "backend_project",
      slotLabel: "Backend / Project (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.backendProjectMinutes,
      title: pendingBackendTask.title,
      description:
        pendingBackendTask.description || "Scheduled backend / project practice task for today.",
      badge: "Sprint Backend Task",
      href: pendingBackendTask.interview_question_id
        ? `/interview-questions/${pendingBackendTask.interview_question_id}`
        : "/planner",
      ctaLabel: "Start",
      isRevisionReplacement: false,
    };
  } else if (practicalBackendQuestion) {
    usedQuestionIds.add(practicalBackendQuestion.id);
    backendProjectCard = {
      slot: "backend_project",
      slotLabel: "Backend / Project (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.backendProjectMinutes,
      title: practicalBackendQuestion.question_title,
      description: `${practicalBackendQuestion.skill_name} • Practical backend & architecture defense.`,
      badge:
        practicalBackendQuestion.question_type === "project_deep_dive"
          ? "Project Deep-Dive"
          : "Backend Practice",
      difficulty: practicalBackendQuestion.difficulty,
      href: `/interview-questions/${practicalBackendQuestion.id}`,
      ctaLabel: "Start",
      isRevisionReplacement: false,
    };
  } else if (nextIncompleteModule) {
    backendProjectCard = {
      slot: "backend_project",
      slotLabel: "Backend / Project (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.backendProjectMinutes,
      title: `Module ${nextIncompleteModule.module_number}: ${nextIncompleteModule.title}`,
      description: `Hands-on Spring Boot implementation (${nextIncompleteModule.completion_percent}% complete).`,
      badge: "Backend Course",
      href: "/learning",
      ctaLabel: "Start",
      isRevisionReplacement: false,
    };
  } else {
    backendProjectCard = {
      slot: "backend_project",
      slotLabel: "Backend / Project (30%)",
      allocationPercent: 30,
      allocatedMinutes: allocation.backendProjectMinutes,
      title: "Spring Boot & Project Deep-Dive",
      description: "Practise REST error handling, JPA queries, or TCS / Lovable project tradeoffs.",
      badge: "Backend / Project",
      href: "/projects",
      ctaLabel: "Start",
      isRevisionReplacement: false,
    };
  }

  // ─── 6. Card 4: SPEAK (15%) ────────────────────────────────────────────────
  const completedInterviews = interviewSessions.filter((s) => s.status === "completed");
  const latestCompletedInterview = completedInterviews[0] ?? null;

  const inProgressInterview =
    interviewSessions.find((s) => s.status === "in_progress") ?? null;
  const speakQuestion =
    questionBank.find(
      (q) =>
        !usedQuestionIds.has(q.id) &&
        q.status !== "strong" &&
        (q.skill_category === "system-design" ||
          q.skill_slug === "behavioral" ||
          q.skill_category === "career-and-projects")
    ) ??
    questionBank.find((q) => !usedQuestionIds.has(q.id) && q.status !== "strong") ??
    null;

  const isUuidId = (val: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

  const feedbackSecondaryAction = latestCompletedInterview
    ? {
      label: "Review Last Feedback",
      href: `/interview/${latestCompletedInterview.id}`,
    }
    : null;

  let speakCard: TodayFocusCard;
  if (inProgressInterview) {
    speakCard = {
      slot: "speak",
      slotLabel: "Speak (15%)",
      allocationPercent: 15,
      allocatedMinutes: allocation.speakMinutes,
      title: `Continue ${inProgressInterview.category} Practice`,
      description:
        "Resume your paused or unfinished interview session and complete remaining answers.",
      badge: "In Progress",
      difficulty: inProgressInterview.difficulty,
      href: `/interview/${inProgressInterview.id}`,
      ctaLabel: "Continue",
      isRevisionReplacement: false,
      secondaryAction: { label: "All Sessions", href: "/interview" },
    };
  } else if (speakQuestion) {
    const firstWeakArticulation = latestCompletedInterview?.summary_json?.weakAreas?.[0];
    const targetHref = isUuidId(speakQuestion.id)
      ? `/interview?questionId=${encodeURIComponent(speakQuestion.id)}`
      : "/interview";
    speakCard = {
      slot: "speak",
      slotLabel: "Speak (15%)",
      allocationPercent: 15,
      allocatedMinutes: allocation.speakMinutes,
      title: speakQuestion.question_title,
      description: firstWeakArticulation
        ? `Practise aloud (${speakQuestion.skill_name}) • Recent weak area: ${firstWeakArticulation}.`
        : `Explain aloud (${speakQuestion.skill_name}) using structure cues or voice input.`,
      badge:
        speakQuestion.skill_category === "system-design"
          ? "System Design"
          : speakQuestion.skill_category === "career-and-projects"
            ? "Behavioural / Project"
            : "Articulation Drill",
      difficulty: speakQuestion.difficulty,
      href: targetHref,
      ctaLabel: "Practice",
      isRevisionReplacement: false,
      secondaryAction: feedbackSecondaryAction,
    };
  } else {
    speakCard = {
      slot: "speak",
      slotLabel: "Speak (15%)",
      allocationPercent: 15,
      allocatedMinutes: allocation.speakMinutes,
      title: latestCompletedInterview
        ? `Revisit ${latestCompletedInterview.category} Feedback or Practise Next`
        : "Java Backend Technical Mock Round",
      description: latestCompletedInterview
        ? "Review previous rubric gaps or start a fresh verbal articulation round."
        : "Test verbal clarity on Core Java, Spring Boot, SQL tradeoffs & follow-ups.",
      badge: "Voice Practice",
      href: "/interview",
      ctaLabel: "Practice",
      isRevisionReplacement: false,
      secondaryAction: feedbackSecondaryAction,
    };
  }

  // ─── 7. Weak Areas (Max 3, Real Signals Only) ──────────────────────────────
  const weakAreas: WeakAreaItem[] = [];
  const seenWeak = new Set<string>();

  const pushWeak = (item: WeakAreaItem) => {
    const key = item.topic.trim().toLowerCase();
    if (!key || seenWeak.has(key) || weakAreas.length >= 3) return;
    seenWeak.add(key);
    weakAreas.push(item);
  };

  // Signal 1: Latest completed interview weak areas & verbal articulation rubric dimensions
  if (latestCompletedInterview?.summary_json) {
    const breakdown = latestCompletedInterview.summary_json.skillBreakdown ?? [];
    for (const s of breakdown.filter((b) => b.questionCount > 0 && b.averageScore < 7.0)) {
      pushWeak({
        topic: s.skill,
        category: latestCompletedInterview.category,
        source: "Mock Interview",
        detail: `Scored ${s.averageScore.toFixed(1)}/10 across ${s.questionCount} question${s.questionCount > 1 ? "s" : ""}`,
        href: `/interview/${latestCompletedInterview.id}`,
      });
    }
    const dimLabels: Record<string, string> = {
      clarity: "Verbal Clarity",
      tradeoff_awareness: "Trade-off Awareness",
      practical_depth: "Practical Depth",
      completeness: "Answer Completeness",
      technical_correctness: "Technical Correctness",
    };
    const dimAvgs = latestCompletedInterview.summary_json.dimensionAverages ?? {};
    for (const [dimKey, avg] of Object.entries(dimAvgs)) {
      if (typeof avg === "number" && avg < 3.5 && dimLabels[dimKey]) {
        pushWeak({
          topic: `${dimLabels[dimKey]} (${avg.toFixed(1)}/5)`,
          category: latestCompletedInterview.category,
          source: "Mock Interview",
          detail: "Flagged below 3.5/5 in latest mock interview rubric",
          href: `/interview/${latestCompletedInterview.id}`,
        });
      }
    }
    for (const w of latestCompletedInterview.summary_json.weakAreas ?? []) {
      pushWeak({
        topic: w,
        category: latestCompletedInterview.category,
        source: "Mock Interview",
        detail: "Flagged below 7.0/10 in latest mock session",
        href: `/interview/${latestCompletedInterview.id}`,
      });
    }
  }

  // Signal 2: Question bank needs_revision or low confidence (<= 2)
  for (const q of questionBank) {
    if (weakAreas.length >= 3) break;
    if (
      q.status === "needs_revision" ||
      (q.confidence_score !== null && q.confidence_score <= 2)
    ) {
      pushWeak({
        topic: `${q.skill_name}: ${q.topic}`,
        category: q.skill_category,
        source: "Question Bank",
        detail:
          q.status === "needs_revision"
            ? "Marked needs revision"
            : `Low recall confidence (${q.confidence_score}/5)`,
        href: `/interview-questions/${q.id}`,
      });
    }
  }

  // Signal 3: Learning topics needs_work or low confidence (<= 2)
  for (const t of topics) {
    if (weakAreas.length >= 3) break;
    if (
      t.assessment_status === "needs_work" ||
      (t.confidence_score !== null && t.confidence_score <= 2)
    ) {
      pushWeak({
        topic: t.name,
        category: t.category,
        source: "Topic Confidence",
        detail:
          t.assessment_status === "needs_work"
            ? "Assessment marked needs work"
            : `Low confidence rating (${t.confidence_score}/5)`,
        href: "/learning?tab=topics",
      });
    }
  }

  // ─── 8. Core / P0 Coverage Calculation (Strict Non-Fabricated) ─────────────
  const p0BankQuestions = questionBank.filter((q) => q.priority === "critical");
  const p0BankCovered = p0BankQuestions.filter(
    (q) => q.status === "answered" || q.status === "strong"
  ).length;

  const highPriorityTopics = topics.filter((t) => t.priority === "high");
  const highTopicsCovered = highPriorityTopics.filter(
    (t) => t.assessment_status === "strong" || Boolean(t.interview_ready)
  ).length;

  const p0Coverage =
    p0BankQuestions.length > 0
      ? {
        covered: p0BankCovered,
        total: p0BankQuestions.length,
        percent: Math.round((p0BankCovered / p0BankQuestions.length) * 100),
        sourceLabel: "Critical question bank",
      }
      : highPriorityTopics.length > 0
        ? {
          covered: highTopicsCovered,
          total: highPriorityTopics.length,
          percent: Math.round((highTopicsCovered / highPriorityTopics.length) * 100),
          sourceLabel: "High-priority topics",
        }
        : {
          covered: 0,
          total: 0,
          percent: null,
          sourceLabel: "Open Learn to initialize bank",
        };

  // Recent interview score (never fabricate score when scoredCount === 0)
  let recentInterview: TodayProgressSummary["recentInterview"] = null;
  if (latestCompletedInterview) {
    const rawScore = latestCompletedInterview.overall_score;
    const numericScore =
      typeof rawScore === "number"
        ? rawScore
        : typeof rawScore === "string" && rawScore.trim() !== ""
          ? Number(rawScore)
          : null;
    const scoredCnt =
      latestCompletedInterview.summary_json?.scoredCount ??
      latestCompletedInterview.summary_json?.attemptedCount;
    const isUnscored = scoredCnt === 0;
    const validScore =
      !isUnscored && numericScore !== null && Number.isFinite(numericScore)
        ? numericScore
        : null;
    const pct = isUnscored
      ? null
      : (latestCompletedInterview.summary_json?.overallPercentage ??
        (validScore !== null ? Math.round((validScore / 10) * 100) : null));

    recentInterview = {
      sessionId: latestCompletedInterview.id,
      category: latestCompletedInterview.category,
      score: validScore,
      percentage: pct,
      completedAt: latestCompletedInterview.completed_at,
    };
  }

  return {
    todayStr,
    allocation,
    focusCards: [learnCard, codeCard, backendProjectCard, speakCard],
    weakAreas,
    revision: {
      overdueDsaCount: overdueDsa.length,
      dueTodayDsaCount: dueTodayDsa.length,
      dueQuestionBankCount: dueConceptQuestions.length,
      dueLearningTopicsCount: dueLearningTopics.length,
      totalDueCount: totalDueRevisions,
      replacesScheduledSlot: revisionReplacesCoding || revisionReplacesLearn,
      nextUpcomingDate: upcomingDsa?.scheduled_for ?? null,
      items: dueRevisionItems,
    },
    progress: {
      p0Coverage,
      dsa: {
        grind75Solved,
        grind75Total: grind75Rows.length,
        grind75Synced: grind75Rows.length > 0,
        totalSolved: totalSolvedDsa,
        totalTracked: dsaQuestions.length,
      },
      learning: {
        aggregateProgress,
        completedModules,
        totalModules: modules.length,
        inProgressModule,
        error: modulesError,
      },
      recentInterview,
      sprint: sprintSummary,
    },
    partialErrors,
  };
}

/**
 * Fetches all independent Today Dashboard slices concurrently in one Promise.all wave,
 * then executes at most 1 dependent query if an active study plan exists.
 */
export async function getTodayDashboardData(
  supabase: SupabaseClient,
  userId: string,
  profileOrPromise:
    | Pick<ProfileRecord, "daily_available_minutes">
    | Promise<Pick<ProfileRecord, "daily_available_minutes"> | null>,
  todayStr: string = new Date().toISOString().slice(0, 10)
): Promise<TodayDashboardData> {
  const partialErrors: string[] = [];

  const [
    modulesRes,
    topicsRes,
    dsaRes,
    revisionsRes,
    qbRes,
    sessionsRes,
    activePlanRes,
    completedTasksRes,
    resolvedProfile,
  ] = await Promise.all([
    supabase
      .from("learning_modules")
      .select("module_number, title, completion_percent")
      .eq("user_id", userId)
      .order("module_number", { ascending: true }),
    supabase
      .from("learning_topics")
      .select("id, name, category, priority, confidence_score, assessment_status, interview_ready, next_revision_at")
      .eq("user_id", userId)
      .order("category", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("dsa_questions")
      .select("id, title, difficulty, patterns, status, collection_tags, collection_order")
      .eq("user_id", userId)
      .is("archived_at", null)
      .order("collection_order", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    supabase
      .from("revision_schedules")
      .select("id, question_id, scheduled_for, interval_days")
      .eq("user_id", userId)
      .eq("status", "pending")
      .order("scheduled_for", { ascending: true })
      .limit(50),
    supabase
      .from("interview_question_bank")
      .select(
        "id, skill_slug, skill_name, skill_category, topic, question_title, question_type, difficulty, priority, status, confidence_score, next_revision_at, estimated_minutes"
      )
      .eq("user_id", userId)
      .eq("is_active", true),
    supabase
      .from("interview_sessions")
      .select("id, category, difficulty, status, overall_score, summary_json, created_at, completed_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("study_plans")
      .select("id, name, plan_type, starts_on, target_ends_on, status, daily_available_minutes")
      .eq("user_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("study_tasks")
      .select("question_id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .not("question_id", "is", null),
    Promise.resolve(profileOrPromise),
  ]);

  let modulesError: string | null = null;
  if (modulesRes.error) {
    modulesError = `Failed to load course modules: ${modulesRes.error.message}`;
    partialErrors.push(modulesError);
  }
  if (topicsRes.error) partialErrors.push(`Learning topics: ${topicsRes.error.message}`);
  if (dsaRes.error) partialErrors.push(`DSA questions: ${dsaRes.error.message}`);
  if (revisionsRes.error) partialErrors.push(`DSA revisions: ${revisionsRes.error.message}`);
  if (qbRes.error) partialErrors.push(`Question bank: ${qbRes.error.message}`);
  if (sessionsRes.error) partialErrors.push(`Mock interviews: ${sessionsRes.error.message}`);
  if (activePlanRes.error) partialErrors.push(`Study plan: ${activePlanRes.error.message}`);
  if (completedTasksRes.error) partialErrors.push(`Completed tasks: ${completedTasksRes.error.message}`);

  const activePlan = (activePlanRes.data as StudyPlanRecord | null) ?? null;

  // Dependent Wave 2: only fetch sprint tasks when profile & active plan exist
  let activePlanTasks: SprintTaskSlimRow[] = [];
  if (resolvedProfile && activePlan) {
    const planTasksRes = await supabase
      .from("study_tasks")
      .select(
        "id, title, description, category, planned_for, estimated_minutes, priority, status, question_id, interview_question_id"
      )
      .eq("user_id", userId)
      .eq("study_plan_id", activePlan.id)
      .order("created_at", { ascending: true });

    if (planTasksRes.error) {
      partialErrors.push(`Sprint tasks: ${planTasksRes.error.message}`);
    } else {
      activePlanTasks = (planTasksRes.data || []) as SprintTaskSlimRow[];
    }
  }

  const modules: DashboardModuleSummary[] = ((modulesRes.data ?? []) as Array<{
    module_number: number;
    title: string;
    completion_percent: number;
  }>).map((m) => ({
    module_number: Number(m.module_number),
    title: String(m.title),
    completion_percent: Number(m.completion_percent) || 0,
  }));

  const completedTaskQuestionIds = ((completedTasksRes.data ?? []) as Array<{ question_id: string | null }>)
    .map((t) => t.question_id)
    .filter((id): id is string => Boolean(id));

  return buildTodayDashboardResult({
    todayStr,
    dailyAvailableMinutes: resolvedProfile?.daily_available_minutes ?? null,
    modules,
    modulesError,
    topics: (topicsRes.data ?? []) as LearningTopic[],
    dsaQuestions: (dsaRes.data ?? []) as DSAQuestionRow[],
    pendingDsaRevisions: (revisionsRes.data ?? []) as RevisionScheduleRow[],
    questionBank: (qbRes.data ?? []) as QuestionBankSlimRow[],
    interviewSessions: (sessionsRes.data ?? []) as InterviewSessionSlimRow[],
    activePlan,
    completedTaskQuestionIds,
    activePlanTasks,
    partialErrors,
  });
}
