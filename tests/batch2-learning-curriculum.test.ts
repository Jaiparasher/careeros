import { describe, it, expect, vi } from "vitest";
import codingShuttleModulesSeed from "../seed-data/coding-shuttle-modules.json";
import catalogData from "../seed-data/interview-skills-catalog.json";
import learningBaselineData from "../seed-data/learning-baseline.json";
import {
  buildLearningCurriculum,
  deriveLearningPathMeta,
  filterLearningCurriculum,
  getCourseModuleStatus,
  isTopicCompleted,
  isTopicRevisionDue,
  parseValidIsoDatePrefix,
  selectNextLearningTarget,
  summarizeCourseProgress,
} from "@/features/learning/curriculum";
import {
  updateModuleProgressSchema,
  updateTopicAssessmentSchema,
} from "@/features/learning/schema";
import { seedCodingShuttleModules } from "@/features/learning/seed";
import {
  getDashboardCourseProgress,
  getQuestionCountsBySkill,
  seedDefaultTopicsIfEmpty,
  updateModuleProgress,
  updateTopicAssessment,
  type LearningModule,
  type LearningTopic,
} from "@/features/learning/service";
import { buildTodayDashboardResult, type RawTodayInputs } from "@/features/dashboard/today-service";

function makeCourseModulesFromSeed(): LearningModule[] {
  return codingShuttleModulesSeed.modules.map((m, idx) => ({
    id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    user_id: "user-1",
    course_key: m.course_key,
    module_key: m.module_key,
    course_name: codingShuttleModulesSeed.course_name,
    provider: codingShuttleModulesSeed.provider,
    module_number: m.module_number,
    title: m.title,
    completion_percent: m.completion_percent,
    notes: null,
    resource_url: null,
    last_studied_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  }));
}

function makeAllCatalogTopics(): LearningTopic[] {
  const rows: LearningTopic[] = [];
  const seen = new Set<string>();
  let idx = 1;

  for (const cat of catalogData.categories) {
    for (const skill of cat.skills) {
      for (const topicName of skill.topics) {
        const key = `${cat.name}:::${topicName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const priority: LearningTopic["priority"] =
          skill.priority === "critical"
            ? "high"
            : skill.priority === "low"
              ? "low"
              : "medium";
        rows.push({
          id: `10000000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
          user_id: "user-1",
          name: topicName,
          category: cat.name,
          priority,
          confidence_score: null,
          assessment_status: "not_assessed",
          interview_ready: false,
          evidence_notes: null,
          last_revised_at: null,
          next_revision_at: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        });
        idx += 1;
      }
    }
  }

  return rows;
}

describe("Batch 2: Learning Architecture & Curriculum Hierarchy", () => {
  it("organizes all 20 Coding Shuttle modules and all 228 unique catalog topics into ordered categories without duplicates or locks", () => {
    const modules = makeCourseModulesFromSeed();
    const topics = makeAllCatalogTopics();
    expect(topics).toHaveLength(228);

    const tree = buildLearningCurriculum({
      modules,
      topics,
      questionCountsBySkill: { java: 12, "spring-boot": 9, sql: 8 },
      targetRoles: ["Java Backend Developer"],
      todayStr: "2026-12-05",
    });

    expect(tree.overview.pathName).toBe("Java Backend Developer Path");
    expect(tree.overview.totalCourseModules).toBe(20);
    expect(tree.overview.overallCourseCompletionPercent).toBe(40.55);
    expect(tree.overview.completedCourseModules).toBe(8);
    expect(tree.overview.inProgressCourseModules).toBe(1);
    expect(tree.overview.notStartedCourseModules).toBe(11);
    expect(tree.overview.totalTopics).toBe(228);
    expect(tree.overview.completedTopics).toBe(0);
    expect(tree.overview.remainingTopics).toBe(228);
    expect(tree.categories.map((c) => c.slug)).toEqual([
      "java-fundamentals",
      "sql-databases",
      "spring-boot",
      "rest-and-security",
      "microservices-kafka",
      "devops-cloud",
      "system-design",
      "projects-behavioral",
      "frontend-supporting",
    ]);

    const seenCourseModules = new Set<number>();
    const seenTopicIds: string[] = [];
    for (const cat of tree.categories) {
      for (let i = 0; i < cat.modules.length; i += 1) {
        const mod = cat.modules[i];
        expect(mod.isLocked).toBe(false);
        expect(mod.order).toBe(i + 1);
        if (mod.courseModule) {
          seenCourseModules.add(mod.courseModule.module_number);
        }
        for (const t of mod.topics) {
          seenTopicIds.push(t.id);
        }
      }
    }

    expect(seenCourseModules.size).toBe(20);
    expect(seenTopicIds).toHaveLength(228);
    expect(new Set(seenTopicIds).size).toBe(228);

    // Linked question counts attach to skill topic modules
    const javaCat = tree.categories.find((c) => c.slug === "java-fundamentals")!;
    const javaTopicMod = javaCat.modules.find((m) => m.questionBankSkillSlug === "java")!;
    expect(javaTopicMod.questionCount).toBe(12);
  });

  it("keeps course completion and topic readiness strictly separate (Rule 8) and derives accurate statuses", () => {
    expect(getCourseModuleStatus(0)).toBe("not_started");
    expect(getCourseModuleStatus(11)).toBe("in_progress");
    expect(getCourseModuleStatus(100)).toBe("completed");

    const springTopic: LearningTopic = {
      id: "t-spring-1",
      user_id: "u1",
      name: "IoC and dependency injection",
      category: "Java Backend Ecosystem",
      priority: "high",
      confidence_score: 2,
      assessment_status: "needs_work",
      interview_ready: false,
      evidence_notes: "Review BeanPostProcessor",
      last_revised_at: "2026-12-01T00:00:00Z",
      next_revision_at: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    const javaTopicReady: LearningTopic = {
      id: "t-java-1",
      user_id: "u1",
      name: "Collections Framework",
      category: "Programming Languages",
      priority: "high",
      confidence_score: 5,
      assessment_status: "strong",
      interview_ready: true,
      evidence_notes: null,
      last_revised_at: "2026-12-02T00:00:00Z",
      next_revision_at: "2026-12-10T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-02T00:00:00Z",
    };

    expect(isTopicCompleted(springTopic)).toBe(false);
    expect(isTopicCompleted(javaTopicReady)).toBe(true);
    expect(isTopicRevisionDue(springTopic, "2026-12-05")).toBe(true);
    expect(isTopicRevisionDue(javaTopicReady, "2026-12-05")).toBe(false);

    const mod1Completed: LearningModule = {
      id: "m-1",
      user_id: "u1",
      course_key: "coding-shuttle-cohort-4",
      module_key: "coding-shuttle-cohort-4-module-01",
      course_name: "Spring Boot 0 to 100 Cohort 4.0",
      provider: "Coding Shuttle",
      module_number: 1,
      title: "Introduction to Spring Boot 3.X",
      completion_percent: 100,
      notes: null,
      resource_url: null,
      last_studied_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    const tree = buildLearningCurriculum({
      modules: [mod1Completed],
      topics: [springTopic, javaTopicReady],
      todayStr: "2026-12-05",
    });

    // Module 1 completed does not make Spring Boot topics ready
    expect(tree.overview.completedCourseModules).toBe(1);
    expect(tree.overview.overallCourseCompletionPercent).toBe(100);
    expect(tree.overview.completedTopics).toBe(1);
    expect(tree.overview.revisionDueTopics).toBe(1);

    const springCat = tree.categories.find((c) => c.slug === "spring-boot")!;
    expect(springCat.modules.find((m) => m.kind === "course_module")?.status).toBe("completed");
    expect(springCat.modules.find((m) => m.kind === "topic_module")?.status).toBe("in_progress");
  });

  it("handles completely empty state, partial states, unknown custom topics, and missing optional metadata without crashing", () => {
    const emptyTree = buildLearningCurriculum({
      modules: [],
      topics: [],
      targetRoles: [],
      todayStr: "2026-12-05",
    });
    expect(emptyTree.categories).toEqual([]);
    expect(emptyTree.overview.overallCourseCompletionPercent).toBe(0);
    expect(emptyTree.overview.totalCurriculumModules).toBe(0);
    expect(emptyTree.overview.nextTarget).toBeNull();
    expect(emptyTree.partialEmptyHints).toEqual({
      hasCourseModules: false,
      hasTopics: false,
    });

    const fullStackMeta = deriveLearningPathMeta(["Java Backend", "Full Stack Engineer"]);
    expect(fullStackMeta.pathName).toContain("Full-Stack");

    const customTopic: LearningTopic = {
      id: "custom-1",
      user_id: "u1",
      name: "Hexagonal Architecture Deep Dive",
      category: "Unmapped Custom Domain",
      priority: "medium",
      confidence_score: null,
      assessment_status: "not_assessed",
      interview_ready: false,
      evidence_notes: null,
      last_revised_at: null,
      next_revision_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const customTree = buildLearningCurriculum({
      modules: [],
      topics: [customTopic],
      todayStr: "2026-12-05",
    });
    expect(customTree.categories).toHaveLength(1);
    expect(customTree.categories[0].slug).toBe("custom-topics");
    expect(customTree.categories[0].modules[0].topics[0].name).toBe(
      "Hexagonal Architecture Deep Dive"
    );
  });

  it("filters curriculum accurately by search, category, track, completion status, and revision_due", () => {
    const modules = makeCourseModulesFromSeed();
    const topics = makeAllCatalogTopics().map((t) => {
      if (t.name === "Concurrency, threads and executors") {
        return {
          ...t,
          assessment_status: "strong" as const,
          interview_ready: true,
          confidence_score: 5,
        };
      }
      if (t.name === "Java 8+: lambdas, streams and Optional") {
        return {
          ...t,
          assessment_status: "needs_work" as const,
          confidence_score: 2,
          next_revision_at: "2026-12-04T00:00:00Z",
        };
      }
      return t;
    });

    const tree = buildLearningCurriculum({
      modules,
      topics,
      todayStr: "2026-12-05",
    });

    const coreOnly = filterLearningCurriculum(tree, { track: "core" });
    expect(coreOnly.every((c) => c.track === "core")).toBe(true);
    expect(coreOnly.some((c) => c.slug === "frontend-supporting")).toBe(false);

    const searchResult = filterLearningCurriculum(tree, { search: "lambdas, streams" });
    expect(searchResult).toHaveLength(1);
    expect(searchResult[0].slug).toBe("java-fundamentals");
    expect(searchResult[0].modules).toHaveLength(1);
    expect(searchResult[0].modules[0].topics.map((t) => t.name)).toEqual([
      "Java 8+: lambdas, streams and Optional",
    ]);

    const revisionDueOnly = filterLearningCurriculum(tree, { status: "revision_due" });
    expect(revisionDueOnly).toHaveLength(1);
    expect(revisionDueOnly[0].modules.every((m) => m.kind === "topic_module")).toBe(true);
    expect(revisionDueOnly[0].modules[0].topics.map((t) => t.name)).toEqual([
      "Java 8+: lambdas, streams and Optional",
    ]);

    const completedFiltered = filterLearningCurriculum(tree, {
      categorySlug: "java-fundamentals",
      status: "completed",
    });
    expect(completedFiltered).toHaveLength(1);
    // Module 18 is not completed (0%), while Java Skill Topics shows only completed topic while preserving non-completed module status
    const javaTopicsMod = completedFiltered[0].modules.find((m) => m.kind === "topic_module")!;
    expect(javaTopicsMod.status).toBe("in_progress");
    expect(javaTopicsMod.topics.map((t) => t.name)).toEqual([
      "Concurrency, threads and executors",
    ]);
  });

  it("validates nextRevisionDays, updates next_revision_at cleanly, normalizes skill question counts, and excludes nonexistent status column on module seed", async () => {
    expect(
      updateTopicAssessmentSchema.safeParse({
        topicId: "10000000-0000-4000-8000-000000000001",
        assessmentStatus: "progressing",
        nextRevisionDays: 3,
      }).success
    ).toBe(true);

    expect(
      updateTopicAssessmentSchema.safeParse({
        topicId: "10000000-0000-4000-8000-000000000001",
        assessmentStatus: "progressing",
        nextRevisionDays: 120,
      }).success
    ).toBe(false);

    // Seed payload must not write nonexistent `status` column
    const mockInsert = vi.fn().mockResolvedValue({ error: null });
    const mockSupabaseSeed = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
        })),
        insert: mockInsert,
      })),
    };
    // @ts-expect-error test mock
    const seedRes = await seedCodingShuttleModules(mockSupabaseSeed, "u1");
    expect(seedRes.insertedCount).toBe(20);
    const firstInsertedRow = mockInsert.mock.calls[0][0][0] as Record<string, unknown>;
    expect("status" in firstInsertedRow).toBe(false);

    // updateTopicAssessment computes next_revision_at when nextRevisionDays provided and clears on null
    const singleSpy = vi.fn().mockResolvedValue({
      data: { id: "t1", assessment_status: "progressing" },
      error: null,
    });
    const updatePayloads: Array<Record<string, unknown>> = [];
    const mockSupabaseTopic = {
      from: vi.fn(() => ({
        update: vi.fn((payload: Record<string, unknown>) => {
          updatePayloads.push(payload);
          return {
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: singleSpy,
                })),
              })),
            })),
          };
        }),
      })),
    };

    // @ts-expect-error test mock
    await updateTopicAssessment(mockSupabaseTopic, "u1", {
      topicId: "10000000-0000-4000-8000-000000000001",
      assessmentStatus: "progressing",
      nextRevisionDays: 3,
    });
    expect(typeof updatePayloads[0].next_revision_at).toBe("string");

    // @ts-expect-error test mock
    await updateTopicAssessment(mockSupabaseTopic, "u1", {
      topicId: "10000000-0000-4000-8000-000000000001",
      assessmentStatus: "strong",
      nextRevisionDays: null,
    });
    expect(updatePayloads[1].next_revision_at).toBeNull();

    // getQuestionCountsBySkill normalizes underscores to hyphens
    const mockSupabaseQuestions = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn().mockResolvedValue({
              data: [
                { skill_slug: "spring_boot" },
                { skill_slug: "spring-boot" },
                { skill_slug: "java" },
                { skill_slug: null },
              ],
              error: null,
            }),
          })),
        })),
      })),
    };
    // @ts-expect-error test mock
    const qCounts = await getQuestionCountsBySkill(mockSupabaseQuestions, "u1");
    expect(qCounts).toEqual({ "spring-boot": 2, java: 1 });

    // seedDefaultTopicsIfEmpty skips when topics already exist, inserts 228 when empty
    const topicInsertSpy = vi.fn().mockResolvedValue({ error: null });
    const mockSupabaseEmptyTopics = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            order: vi.fn(() => ({
              order: vi.fn().mockResolvedValue({ data: [], error: null }),
            })),
          })),
        })),
        insert: topicInsertSpy,
      })),
    };
    // @ts-expect-error test mock
    const insertedTopicCount = await seedDefaultTopicsIfEmpty(mockSupabaseEmptyTopics, "u1");
    expect(insertedTopicCount).toBe(228);
    expect(topicInsertSpy).toHaveBeenCalledTimes(1);
  });

  it("shares deterministic progression and summary calculations cleanly between curriculum.ts and today-service.ts", async () => {
    const modules = makeCourseModulesFromSeed();
    const courseSummary = summarizeCourseProgress(modules);
    expect(courseSummary.aggregateProgress).toBe(40.55);
    expect(courseSummary.inProgressModule?.module_number).toBe(7);

    // getDashboardCourseProgress delegates to summarizeCourseProgress
    const mockSupabaseCourse = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            order: vi.fn().mockResolvedValue({
              data: modules.map((m) => ({
                module_number: m.module_number,
                title: m.title,
                completion_percent: m.completion_percent,
              })),
              error: null,
            }),
          })),
        })),
      })),
    };
    // @ts-expect-error test mock
    const dashCourse = await getDashboardCourseProgress(mockSupabaseCourse, "u1");
    expect(dashCourse.aggregateProgress).toBe(40.55);
    expect(dashCourse.inProgressModule?.module_number).toBe(7);

    // Shared progression target: due revision first, advancing to next high-priority topic once resolved
    const javaTopicDue: LearningTopic = {
      id: "t-java-due",
      user_id: "u1",
      name: "JVM memory, garbage collection and class loading",
      category: "Programming Languages",
      priority: "high",
      confidence_score: 2,
      assessment_status: "needs_work",
      interview_ready: false,
      evidence_notes: null,
      last_revised_at: "2026-12-01T00:00:00Z",
      next_revision_at: "2026-12-04T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    const nextTopic: LearningTopic = {
      id: "t-java-next",
      user_id: "u1",
      name: "Collections Framework",
      category: "Programming Languages",
      priority: "high",
      confidence_score: null,
      assessment_status: "not_assessed",
      interview_ready: false,
      evidence_notes: null,
      last_revised_at: null,
      next_revision_at: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };

    const target1 = selectNextLearningTarget({
      modules,
      topics: [nextTopic, javaTopicDue],
      todayStr: "2026-12-05",
    });
    expect(target1?.kind).toBe("revision_topic");
    expect(target1?.title).toBe("JVM memory, garbage collection and class loading");

    const baseToday: RawTodayInputs = {
      todayStr: "2026-12-05",
      dailyAvailableMinutes: 120,
      modules: modules.map((m) => ({
        module_number: m.module_number,
        title: m.title,
        completion_percent: m.completion_percent,
      })),
      modulesError: null,
      topics: [nextTopic, javaTopicDue],
      dsaQuestions: [],
      pendingDsaRevisions: [],
      questionBank: [],
      interviewSessions: [],
      activePlan: null,
      completedTaskQuestionIds: [],
      activePlanTasks: [],
      partialErrors: [],
    };
    const dashResult1 = buildTodayDashboardResult(baseToday);
    expect(dashResult1.focusCards[0].title).toContain(
      "JVM memory, garbage collection and class loading"
    );

    // Once due topic becomes strong/ready with future revision, both selectNextLearningTarget and Today Dashboard advance
    const resolvedDueTopic: LearningTopic = {
      ...javaTopicDue,
      assessment_status: "strong",
      interview_ready: true,
      confidence_score: 5,
      next_revision_at: "2026-12-20T00:00:00Z",
    };
    const target2 = selectNextLearningTarget({
      modules,
      topics: [nextTopic, resolvedDueTopic],
      todayStr: "2026-12-05",
    });
    expect(target2?.kind).toBe("topic");
    expect(target2?.title).toBe("Collections Framework");

    const dashResult2 = buildTodayDashboardResult({
      ...baseToday,
      topics: [nextTopic, resolvedDueTopic],
    });
    expect(dashResult2.focusCards[0].title).toContain("Collections Framework");
    expect(dashResult2.progress.learning.aggregateProgress).toBe(40.55);
  });

  it("renders LearningPage Server Component HTML across happy path, empty state, and partial query error state (SSR mock test)", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");

    const seedModules = makeCourseModulesFromSeed();
    const sampleTopics = makeAllCatalogTopics().slice(0, 6);
    sampleTopics[0] = {
      ...sampleTopics[0],
      assessment_status: "needs_work",
      confidence_score: 2,
      evidence_notes: "Needs deeper concurrency practice",
    };

    let mode: "happy" | "empty" | "partial_error" = "happy";

    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
      }),
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
      useSearchParams: vi.fn(() => new URLSearchParams()),
    }));
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
        ...rest
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href, ...rest }, children),
    }));

    const makeTableChain = (table: string) => {
      const resolveData = () => {
        if (table === "learning_modules") {
          if (mode === "partial_error") {
            return { data: null, error: { message: "Simulated modules timeout" } };
          }
          return { data: mode === "empty" ? [] : seedModules, error: null };
        }
        if (table === "learning_topics") {
          return { data: mode === "empty" ? [] : sampleTopics, error: null };
        }
        if (table === "interview_question_bank") {
          return {
            data: mode === "empty" ? [] : [{ skill_slug: "java" }, { skill_slug: "java" }],
            error: null,
          };
        }
        return { data: [], error: null };
      };

      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.select = vi.fn(self);
      chain.eq = vi.fn(self);
      chain.order = vi.fn(self);
      chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
        Promise.resolve(resolveData()).then(resolve, reject);
      return chain;
    };

    const fakeSupabase = { from: vi.fn((table: string) => makeTableChain(table)) };
    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: fakeSupabase,
        user: { id: "user-1", email: "jai@example.com" },
        error: null,
      })),
      getRequestProfile: vi.fn(async () => ({
        id: "user-1",
        display_name: "Jai",
        target_roles: ["Java Backend Developer"],
        daily_available_minutes: 120,
      })),
    }));

    const { default: LearningPage } = await import("@/app/(app)/learning/page");

    // 1. Happy path
    const htmlHappy = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({}) })
    );
    expect(htmlHappy).toContain("Java Backend Developer Path");
    expect(htmlHappy).toContain("40.5%");
    expect(htmlHappy).toContain("Java Fundamentals &amp; Concurrency");
    expect(htmlHappy).toContain("Spring Boot Testing");
    expect(htmlHappy).toContain("Module 7");
    expect(htmlHappy).toContain("Practice Questions (2)");

    // 2. Empty path
    mode = "empty";
    const htmlEmpty = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({}) })
    );
    expect(htmlEmpty).toContain("No learning modules or skill topics initialized yet");
    expect(htmlEmpty).toContain("No learning content yet");
    expect(htmlEmpty).toContain("Initialize Course Modules");
    expect(htmlEmpty).toContain("Initialize Skill Topics");

    // 3. Partial error path (error banner shown visibly alongside surviving topics)
    mode = "partial_error";
    const htmlError = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({}) })
    );
    expect(htmlError).toContain("Some learning records could not be loaded cleanly");
    expect(htmlError).toContain("Simulated modules timeout");

    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("next/navigation");
    vi.doUnmock("next/link");
    vi.resetModules();
  }, 15_000);
});

describe("Batch 2.1: Audit Regressions, Safety & Complete Coverage", () => {
  it("accounts for all 229 catalog entries (228 unique, 1 deduplicated Generics), all 42 skills, all 20 modules, and all 21 learning-baseline topics", () => {
    let rawCatalogEntries = 0;
    const uniqueCatalogKeys = new Set<string>();
    const dupKeys: string[] = [];
    let catalogSkillsCount = 0;

    for (const cat of catalogData.categories) {
      for (const sk of cat.skills) {
        catalogSkillsCount += 1;
        for (const t of sk.topics) {
          rawCatalogEntries += 1;
          const k = `${cat.name}:::${t}`;
          if (uniqueCatalogKeys.has(k)) dupKeys.push(k);
          else uniqueCatalogKeys.add(k);
        }
      }
    }

    expect(rawCatalogEntries).toBe(229);
    expect(uniqueCatalogKeys.size).toBe(228);
    expect(dupKeys).toEqual(["Programming Languages:::Generics"]);
    expect(catalogSkillsCount).toBe(42);

    const modules = makeCourseModulesFromSeed();
    const catalogTopics = makeAllCatalogTopics();
    const tree = buildLearningCurriculum({
      modules,
      topics: catalogTopics,
      todayStr: "2026-12-05",
    });

    const topicCountsByCategory = Object.fromEntries(
      tree.categories.map((c) => [c.slug, c.topicCount])
    );
    expect(topicCountsByCategory).toEqual({
      "java-fundamentals": 9,
      "sql-databases": 33,
      "spring-boot": 11,
      "rest-and-security": 29,
      "microservices-kafka": 12,
      "devops-cloud": 34,
      "system-design": 21,
      "projects-behavioral": 25,
      "frontend-supporting": 54,
    });
    expect(
      Object.values(topicCountsByCategory).reduce((sum, count) => sum + count, 0)
    ).toBe(228);

    // Every topic in seed-data/learning-baseline.json maps into its core domain without landing in custom-topics
    const baselineTopics: LearningTopic[] = learningBaselineData.learning_topics.map((lt, idx) => ({
      id: `20000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      user_id: "user-1",
      name: lt.name,
      category: lt.category,
      priority: lt.priority as LearningTopic["priority"],
      confidence_score: null,
      assessment_status: "not_assessed",
      interview_ready: false,
      evidence_notes: null,
      last_revised_at: null,
      next_revision_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    }));

    expect(baselineTopics).toHaveLength(21);
    const baselineTree = buildLearningCurriculum({
      modules: [],
      topics: baselineTopics,
      todayStr: "2026-12-05",
    });
    expect(baselineTree.overview.totalTopics).toBe(21);
    expect(baselineTree.categories.some((c) => c.slug === "custom-topics")).toBe(false);
  });

  it("supports atomic concurrent module/topic seeding, completes partial topic sets, and never overwrites existing user progress", async () => {
    // 1. Module seeder uses ignoreDuplicates upsert when supported and handles 23505 races safely
    const mockUpsertMod = vi.fn().mockResolvedValue({ error: null });
    const mockSupabaseUpsert = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({
            data: [{ module_key: "coding-shuttle-cohort-4-module-07" }],
            error: null,
          }),
        })),
        upsert: mockUpsertMod,
        insert: vi.fn(),
      })),
    };
    // @ts-expect-error test mock
    const modSeedRes = await seedCodingShuttleModules(mockSupabaseUpsert, "user-1");
    expect(modSeedRes.existingCount).toBe(1);
    expect(modSeedRes.insertedCount).toBe(19);
    expect(mockUpsertMod).toHaveBeenCalledWith(expect.any(Array), {
      onConflict: "user_id,module_key",
      ignoreDuplicates: true,
    });
    expect(
      (mockUpsertMod.mock.calls[0][0] as Array<{ module_number: number }>).some(
        (m) => m.module_number === 7
      )
    ).toBe(false);

    // Concurrent 23505 race fallback on insert-only mock client does not fail
    const mockSupabaseRace = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
        })),
        insert: vi.fn().mockResolvedValue({
          error: { code: "23505", message: "duplicate key value violates unique constraint" },
        }),
      })),
    };
    // @ts-expect-error test mock
    const raceRes = await seedCodingShuttleModules(mockSupabaseRace, "user-1");
    expect(raceRes.error).toBeUndefined();

    // 2. Topic seeder completes partial set without touching existing assessments/notes/revisions
    const allCatalog = makeAllCatalogTopics();
    const existingSubset = allCatalog.slice(0, 5).map((t) => ({
      ...t,
      confidence_score: 4,
      assessment_status: "strong" as const,
      interview_ready: true,
      evidence_notes: "Verified in mock interview",
      next_revision_at: "2026-12-20T00:00:00Z",
    }));

    const topicUpsertSpy = vi.fn().mockResolvedValue({ error: null });
    const mockSupabasePartialTopics = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            order: vi.fn(() => ({
              order: vi.fn().mockResolvedValue({ data: existingSubset, error: null }),
            })),
          })),
        })),
        upsert: topicUpsertSpy,
        insert: vi.fn(),
      })),
    };
    // @ts-expect-error test mock
    const afterPartial = await seedDefaultTopicsIfEmpty(mockSupabasePartialTopics, "user-1");
    expect(afterPartial).toBe(228);
    expect(topicUpsertSpy).toHaveBeenCalledTimes(1);
    const insertedMissing = topicUpsertSpy.mock.calls[0][0] as Array<{ name: string }>;
    expect(insertedMissing).toHaveLength(223);
    expect(insertedMissing.some((r) => r.name === existingSubset[0].name)).toBe(false);
    expect(topicUpsertSpy).toHaveBeenCalledWith(expect.any(Array), {
      onConflict: "user_id,name,category",
      ignoreDuplicates: true,
    });

    // When all 228 already exist, zero DB writes are issued
    const topicNoWriteSpy = vi.fn();
    const mockSupabaseCompleteTopics = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            order: vi.fn(() => ({
              order: vi.fn().mockResolvedValue({ data: allCatalog, error: null }),
            })),
          })),
        })),
        upsert: topicNoWriteSpy,
        insert: topicNoWriteSpy,
      })),
    };
    // @ts-expect-error test mock
    const completeCount = await seedDefaultTopicsIfEmpty(mockSupabaseCompleteTopics, "user-1");
    expect(completeCount).toBe(228);
    expect(topicNoWriteSpy).not.toHaveBeenCalled();
  });

  it("handles invalid dates, deferred needs_work revisions, 1/3/7/14-day schedules, and combined curriculum filters safely", async () => {
    expect(parseValidIsoDatePrefix("2026-12-05T14:30:00Z")).toBe("2026-12-05");
    expect(parseValidIsoDatePrefix("   ")).toBeNull();
    expect(parseValidIsoDatePrefix("not-a-date")).toBeNull();
    expect(parseValidIsoDatePrefix("02-12-2027")).toBeNull();
    expect(parseValidIsoDatePrefix("2026-02-30T00:00:00Z")).toBeNull();

    // Invalid next_revision_at must never trigger false overdue alerts
    expect(
      isTopicRevisionDue(
        { assessment_status: "progressing", next_revision_at: "   " },
        "2026-12-05"
      )
    ).toBe(false);
    expect(
      isTopicRevisionDue(
        { assessment_status: "progressing", next_revision_at: "02-12-2027" },
        "2026-12-05"
      )
    ).toBe(false);

    // needs_work without future schedule is immediately due; explicit future schedule defers until that day
    expect(
      isTopicRevisionDue(
        { assessment_status: "needs_work", next_revision_at: null },
        "2026-12-05"
      )
    ).toBe(true);
    expect(
      isTopicRevisionDue(
        { assessment_status: "needs_work", next_revision_at: "2026-12-12T00:00:00Z" },
        "2026-12-05"
      )
    ).toBe(false);
    expect(
      isTopicRevisionDue(
        { assessment_status: "needs_work", next_revision_at: "2026-12-12T00:00:00Z" },
        "2026-12-12"
      )
    ).toBe(true);

    // 1, 3, 7, 14-day UTC date arithmetic and undefined preservation
    const capturedPayloads: Array<Record<string, unknown>> = [];
    const mockSupabaseUpdate = {
      from: vi.fn(() => ({
        update: vi.fn((payload: Record<string, unknown>) => {
          capturedPayloads.push(payload);
          return {
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "t1", assessment_status: payload.assessment_status },
                    error: null,
                  }),
                })),
              })),
            })),
          };
        }),
      })),
    };

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T23:30:00Z"));
    try {
      for (const days of [1, 3, 7, 14] as const) {
        // @ts-expect-error test mock
        await updateTopicAssessment(mockSupabaseUpdate, "u1", {
          topicId: "10000000-0000-4000-8000-000000000001",
          assessmentStatus: "progressing",
          nextRevisionDays: days,
        });
      }
      // Undefined leaves next_revision_at untouched in update payload
      // @ts-expect-error test mock
      await updateTopicAssessment(mockSupabaseUpdate, "u1", {
        topicId: "10000000-0000-4000-8000-000000000001",
        assessmentStatus: "strong",
        interviewReady: true,
      });
    } finally {
      vi.useRealTimers();
    }

    expect((capturedPayloads[0].next_revision_at as string).slice(0, 10)).toBe("2026-12-06");
    expect((capturedPayloads[1].next_revision_at as string).slice(0, 10)).toBe("2026-12-08");
    expect((capturedPayloads[2].next_revision_at as string).slice(0, 10)).toBe("2026-12-12");
    expect((capturedPayloads[3].next_revision_at as string).slice(0, 10)).toBe("2026-12-19");
    expect("next_revision_at" in capturedPayloads[4]).toBe(false);

    // Combined filter check: invalid date row never breaks curriculum + track/status/query combination works accurately
    const topics = makeAllCatalogTopics().map((t) =>
      t.name === "Java 8+: lambdas, streams and Optional"
        ? { ...t, assessment_status: "progressing" as const, next_revision_at: "bad-date" }
        : t
    );
    const tree = buildLearningCurriculum({
      modules: makeCourseModulesFromSeed(),
      topics,
      todayStr: "2026-12-05",
    });
    expect(
      filterLearningCurriculum(tree, {
        track: "core",
        status: "in_progress",
        search: "lambdas",
      }).map((c) => c.slug)
    ).toEqual(["java-fundamentals"]);

    expect(
      filterLearningCurriculum(tree, {
        track: "supporting",
        status: "in_progress",
        search: "lambdas",
      })
    ).toEqual([]);
  });

  it("enforces server-side auth, Zod boundaries, user_id scoping, and cache revalidation in learning server actions", async () => {
    vi.resetModules();

    const revalidatePathSpy = vi.fn();
    vi.doMock("next/cache", () => ({
      revalidatePath: revalidatePathSpy,
    }));

    let authedUser: { id: string } | null = null;
    const eqCalls: Array<[string, unknown]> = [];

    vi.doMock("@/lib/supabase/server", () => ({
      createClient: vi.fn(async () => ({
        auth: {
          getUser: vi.fn(async () => ({
            data: { user: authedUser },
            error: null,
          })),
        },
        from: vi.fn(() => ({
          update: vi.fn(() => {
            const chain: Record<string, unknown> = {};
            chain.eq = vi.fn((col: string, val: unknown) => {
              eqCalls.push([col, val]);
              return chain;
            });
            chain.select = vi.fn(() => ({
              single: vi.fn(async () => ({
                data: { id: "10000000-0000-4000-8000-000000000001", assessment_status: "strong" },
                error: null,
              })),
            }));
            return chain;
          }),
        })),
      })),
    }));

    const {
      updateModuleProgressAction,
      updateTopicAssessmentAction,
      seedCourseModulesAction,
      seedDefaultTopicsAction,
    } = await import("@/features/learning/actions");

    // 1. Unauthenticated caller rejected across all actions
    const unauthMod = await updateModuleProgressAction({
      moduleId: "00000000-0000-4000-8000-000000000001",
      completionPercent: 50,
    });
    expect(unauthMod.success).toBe(false);
    expect(await seedCourseModulesAction()).toMatchObject({ success: false });
    expect(await seedDefaultTopicsAction()).toMatchObject({ success: false });

    // 2. Invalid Zod boundaries rejected before DB hit
    authedUser = { id: "real-user-123" };
    expect(
      updateModuleProgressSchema.safeParse({
        moduleId: "not-a-uuid",
        completionPercent: 50,
      }).success
    ).toBe(false);
    const badPercent = await updateModuleProgressAction({
      moduleId: "00000000-0000-4000-8000-000000000001",
      completionPercent: 105,
    });
    expect(badPercent.success).toBe(false);

    const badRevDays = await updateTopicAssessmentAction({
      topicId: "10000000-0000-4000-8000-000000000001",
      assessmentStatus: "progressing",
      nextRevisionDays: 0,
    });
    expect(badRevDays.success).toBe(false);

    // 3. Valid update enforces server user_id scope and revalidates all affected routes
    const okRes = await updateTopicAssessmentAction({
      topicId: "10000000-0000-4000-8000-000000000001",
      assessmentStatus: "strong",
      interviewReady: true,
      nextRevisionDays: 14,
      evidenceNotes: "Answered cleanly in review",
    });
    expect(okRes.success).toBe(true);
    expect(eqCalls).toContainEqual(["id", "10000000-0000-4000-8000-000000000001"]);
    expect(eqCalls).toContainEqual(["user_id", "real-user-123"]);
    expect(revalidatePathSpy).toHaveBeenCalledWith("/learning");
    expect(revalidatePathSpy).toHaveBeenCalledWith("/dashboard");
    expect(revalidatePathSpy).toHaveBeenCalledWith("/planner");
    expect(revalidatePathSpy).toHaveBeenCalledWith("/planner/recommendations");

    // 4. updateModuleProgress filters strictly by authenticated user.id
    eqCalls.length = 0;
    const mockModClient = {
      from: vi.fn(() => ({
        update: vi.fn(() => {
          const chain: Record<string, unknown> = {};
          chain.eq = vi.fn((col: string, val: unknown) => {
            eqCalls.push([col, val]);
            return chain;
          });
          chain.select = vi.fn(() => ({
            single: vi.fn(async () => ({
              data: { id: "m1", completion_percent: 80 },
              error: null,
            })),
          }));
          return chain;
        }),
      })),
    };
    // @ts-expect-error test mock
    await updateModuleProgress(mockModClient, "auth-user-xyz", {
      moduleId: "00000000-0000-4000-8000-000000000007",
      completionPercent: 80,
      notes: "Completed testing videos",
    });
    expect(eqCalls).toContainEqual(["id", "00000000-0000-4000-8000-000000000007"]);
    expect(eqCalls).toContainEqual(["user_id", "auth-user-xyz"]);

    vi.doUnmock("next/cache");
    vi.doUnmock("@/lib/supabase/server");
    vi.resetModules();
  });

  it("escapes user evidence notes safely, handles invalid dates in UI, hides category cards on zero-match search, and exposes accessible filter labels (SSR mock test)", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");

    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
      }),
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
      useSearchParams: vi.fn(() => new URLSearchParams()),
    }));
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
        ...rest
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href, ...rest }, children),
    }));

    const weirdTopics = makeAllCatalogTopics().slice(0, 2);
    weirdTopics[0] = {
      ...weirdTopics[0],
      assessment_status: "progressing",
      next_revision_at: "not-a-valid-date",
      evidence_notes: "<script>alert(1)</script>",
    };
    weirdTopics[1] = {
      ...weirdTopics[1],
      assessment_status: "progressing",
      next_revision_at: "2026-12-12T00:00:00Z",
    };

    let returnEmptyModules = false;
    const makeTableChain = (table: string) => {
      const resolveData = () => {
        if (table === "learning_modules") {
          return { data: returnEmptyModules ? [] : makeCourseModulesFromSeed(), error: null };
        }
        if (table === "learning_topics") {
          return { data: weirdTopics, error: null };
        }
        return { data: [], error: null };
      };
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.select = vi.fn(self);
      chain.eq = vi.fn(self);
      chain.order = vi.fn(self);
      chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
        Promise.resolve(resolveData()).then(resolve, reject);
      return chain;
    };

    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: { from: vi.fn((t: string) => makeTableChain(t)) },
        user: { id: "user-1", email: "jai@example.com" },
        error: null,
      })),
      getRequestProfile: vi.fn(async () => ({
        id: "user-1",
        display_name: "Jai",
        target_roles: ["Java Backend Developer"],
        daily_available_minutes: 120,
      })),
    }));

    const { default: LearningPage } = await import("@/app/(app)/learning/page");

    // 1. Valid dates render cleanly; invalid dates never render false overdue/Revise labels; HTML in evidence_notes is escaped
    const htmlCategory = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({ category: "java-fundamentals" }) })
    );
    expect(htmlCategory).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(htmlCategory).not.toContain("<script>alert(1)</script>");
    expect(htmlCategory).toContain("Revise: 2026-12-12");
    expect(htmlCategory).not.toContain("not-a-valid-date");
    expect(htmlCategory).toContain('aria-label="Search modules or topics"');
    expect(htmlCategory).toContain('aria-label="Filter by category"');
    expect(htmlCategory).toContain('aria-label="Filter by completion status"');
    expect(htmlCategory).toContain('aria-label="Filter by learning track"');

    // 2. Zero-match search hides category grid instead of contradicting empty search message
    const htmlNoMatch = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({ q: "nonexistent-xyz-topic" }) })
    );
    expect(htmlNoMatch).toContain("No modules or topics match your search");
    expect(htmlNoMatch).not.toContain("Learning Categories (");

    // 3. Empty ModuleList tab renders explicit initialization prompt
    returnEmptyModules = true;
    const htmlEmptyModulesTab = renderToStaticMarkup(
      await LearningPage({ searchParams: Promise.resolve({ tab: "modules" }) })
    );
    expect(htmlEmptyModulesTab).toContain("No Course Modules Seeded Yet");
    expect(htmlEmptyModulesTab).toContain("Initialize Course Modules");

    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("next/navigation");
    vi.doUnmock("next/link");
    vi.resetModules();
  }, 15_000);
});
