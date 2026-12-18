import fs from "fs";
import path from "path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculateDailyAllocation,
  buildTodayDashboardResult,
  getTodayDashboardData,
  type RawTodayInputs,
} from "@/features/dashboard/today-service";

// Mock next/headers & @supabase/ssr cleanly for P1 request helper testing
const mockCookiesGetAll = vi.fn(() => []);
const mockCookiesSet = vi.fn();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    getAll: mockCookiesGetAll,
    set: mockCookiesSet,
  })),
}));

let mockAuthUser: { id: string; email: string } | null = null;
let mockAuthGetUserSpy = vi.fn();
let mockProfileMaybeSingleSpy = vi.fn();
let mockProfileEqSpy = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getUser: mockAuthGetUserSpy,
    },
    from: vi.fn((table: string) => {
      if (table === "profiles") {
        return {
          select: vi.fn(() => ({
            eq: mockProfileEqSpy.mockReturnValue({
              maybeSingle: mockProfileMaybeSingleSpy,
            }),
          })),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    }),
  })),
}));

function makeBaseInputs(overrides: Partial<RawTodayInputs> = {}): RawTodayInputs {
  return {
    todayStr: "2026-12-04",
    dailyAvailableMinutes: 120,
    modules: [
      { module_number: 1, title: "Spring Intro", completion_percent: 100 },
      { module_number: 7, title: "Spring Boot Testing", completion_percent: 11 },
    ],
    modulesError: null,
    topics: [
      {
        id: "topic-1",
        user_id: "u1",
        name: "Collections Framework",
        category: "Programming Languages",
        priority: "high",
        confidence_score: 4,
        assessment_status: "progressing",
        interview_ready: false,
        evidence_notes: null,
        last_revised_at: null,
        next_revision_at: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
    dsaQuestions: [
      {
        id: "dsa-1",
        user_id: "u1",
        title: "Two Sum",
        normalized_url: "https://leetcode.com/problems/two-sum",
        url: "https://leetcode.com/problems/two-sum",
        difficulty: "easy",
        patterns: ["Hash Map"],
        source: "Grind 75",
        status: "not_started",
        notes: null,
        optimal_time_complexity: "O(n)",
        optimal_space_complexity: "O(n)",
        archived_at: null,
        collection_tags: ["grind75"],
        collection_order: 1,
        external_problem_slug: "two-sum",
        source_snapshot_date: "2026-01-01",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      {
        id: "dsa-2",
        user_id: "u1",
        title: "Valid Parentheses",
        normalized_url: "https://leetcode.com/problems/valid-parentheses",
        url: "https://leetcode.com/problems/valid-parentheses",
        difficulty: "easy",
        patterns: ["Stack"],
        source: "Grind 75",
        status: "not_started",
        notes: null,
        optimal_time_complexity: "O(n)",
        optimal_space_complexity: "O(n)",
        archived_at: null,
        collection_tags: ["grind75"],
        collection_order: 2,
        external_problem_slug: "valid-parentheses",
        source_snapshot_date: "2026-01-01",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
    pendingDsaRevisions: [],
    questionBank: [
      {
        id: "qb-java-1",
        skill_slug: "java",
        skill_name: "Java",
        skill_category: "programming-languages",
        topic: "Collections",
        question_title: "How does HashMap work internally in Java 8+?",
        question_type: "conceptual",
        difficulty: "intermediate",
        priority: "critical",
        status: "not_started",
        confidence_score: null,
        next_revision_at: null,
        estimated_minutes: 12,
      },
      {
        id: "qb-sb-1",
        skill_slug: "spring-boot",
        skill_name: "Spring Boot",
        skill_category: "java-backend",
        topic: "Exception Handling",
        question_title: "Implement @RestControllerAdvice global error handling",
        question_type: "practical_scenario",
        difficulty: "intermediate",
        priority: "critical",
        status: "not_started",
        confidence_score: null,
        next_revision_at: null,
        estimated_minutes: 15,
      },
      {
        id: "qb-sd-1",
        skill_slug: "lld",
        skill_name: "Low-Level Design",
        skill_category: "system-design",
        topic: "Design Patterns",
        question_title: "Compare Strategy Pattern and State Pattern",
        question_type: "conceptual",
        difficulty: "intermediate",
        priority: "high",
        status: "not_started",
        confidence_score: null,
        next_revision_at: null,
        estimated_minutes: 15,
      },
    ],
    interviewSessions: [],
    activePlan: null,
    completedTaskQuestionIds: [],
    activePlanTasks: [],
    partialErrors: [],
    ...overrides,
  };
}

describe("Batch 1: Navigation Simplification, Today Dashboard & Performance Fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser = { id: "user-a", email: "usera@example.com" };
    mockAuthGetUserSpy = vi.fn(async () => ({
      data: { user: mockAuthUser },
      error: null,
    }));
    mockProfileMaybeSingleSpy = vi.fn(async () => ({
      data: { id: "user-a", display_name: "Jai", daily_available_minutes: 120 },
      error: null,
    }));
    mockProfileEqSpy = vi.fn();
  });

  describe("1. Daily Allocation Calculation (30 / 25 / 30 / 15)", () => {
    it("allocates a 120-minute budget into 36 / 30 / 36 / 18 minutes exactly", () => {
      const alloc = calculateDailyAllocation(120);
      expect(alloc).toEqual({
        totalMinutes: 120,
        isConfigured: true,
        learnMinutes: 36,
        codeMinutes: 30,
        backendProjectMinutes: 36,
        speakMinutes: 18,
      });
      expect(
        alloc.learnMinutes + alloc.codeMinutes + alloc.backendProjectMinutes + alloc.speakMinutes
      ).toBe(120);
    });

    it("scales dynamically to custom budgets and does not hardcode 120 when unset", () => {
      const ninety = calculateDailyAllocation(90);
      expect(ninety.isConfigured).toBe(true);
      expect(
        ninety.learnMinutes + ninety.codeMinutes + ninety.backendProjectMinutes + ninety.speakMinutes
      ).toBe(90);

      const unset = calculateDailyAllocation(null);
      expect(unset.isConfigured).toBe(false);
      expect(unset.totalMinutes).toBe(0);
      expect(unset.learnMinutes).toBe(0);
    });
  });

  describe("2. Today Dashboard Scenarios & Data Integrity", () => {
    it("handles no active plan and missing interview evaluations cleanly", () => {
      const result = buildTodayDashboardResult(makeBaseInputs());

      expect(result.progress.sprint.hasActivePlan).toBe(false);
      expect(result.progress.recentInterview).toBeNull();
      expect(result.revision.totalDueCount).toBe(0);
      expect(result.revision.replacesScheduledSlot).toBe(false);
      expect(result.focusCards).toHaveLength(4);
      expect(result.focusCards[0].slot).toBe("learn");
      expect(result.focusCards[0].title).toContain("HashMap");
      expect(result.focusCards[1].slot).toBe("code");
      expect(result.focusCards[1].title).toBe("Two Sum");
      expect(result.focusCards[2].slot).toBe("backend_project");
      expect(result.focusCards[2].title).toContain("@RestControllerAdvice");
      expect(result.focusCards[3].slot).toBe("speak");
      expect(result.focusCards[3].href).toBe("/interview");
    });

    it("handles active study plan progress and scheduled daily tasks", () => {
      const result = buildTodayDashboardResult(
        makeBaseInputs({
          activePlan: {
            id: "plan-1",
            user_id: "u1",
            name: "30-Day Sprint",
            plan_type: "30_day_sprint",
            starts_on: "2026-12-01",
            target_ends_on: "2026-12-30",
            status: "active",
            target_role: "Java Backend Developer",
            daily_available_minutes: 120,
            settings: {},
            accepted_at: "2026-12-01T00:00:00Z",
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
          activePlanTasks: [
            {
              id: "t1",
              title: "DSA Practice: Valid Parentheses",
              description: null,
              category: "grind75",
              planned_for: "2026-12-04",
              estimated_minutes: 25,
              priority: "high",
              status: "pending",
              question_id: "dsa-2",
              interview_question_id: null,
            },
            {
              id: "t2",
              title: "Done yesterday",
              description: null,
              category: "java",
              planned_for: "2026-12-03",
              estimated_minutes: 30,
              priority: "normal",
              status: "completed",
              question_id: null,
              interview_question_id: null,
            },
          ],
        })
      );

      expect(result.progress.sprint.hasActivePlan).toBe(true);
      expect(result.progress.sprint.currentDay).toBe(4);
      expect(result.progress.sprint.totalDays).toBe(30);
      expect(result.progress.sprint.percentCompleted).toBe(50);
      expect(result.focusCards[1].title).toBe("Valid Parentheses");
    });

    it("replaces new coding inside the Code slot when DSA revisions are overdue without inflating total minutes", () => {
      const result = buildTodayDashboardResult(
        makeBaseInputs({
          pendingDsaRevisions: [
            {
              id: "rev-1",
              user_id: "u1",
              question_id: "dsa-2",
              scheduled_for: "2026-12-01",
              interval_days: 3,
              status: "pending",
              completed_at: null,
              notes: null,
              created_at: "2026-11-28T00:00:00Z",
              updated_at: "2026-11-28T00:00:00Z",
            },
          ],
        })
      );

      expect(result.revision.overdueDsaCount).toBe(1);
      expect(result.revision.replacesScheduledSlot).toBe(true);
      expect(result.focusCards[1].title).toBe("Valid Parentheses");
      expect(result.focusCards[1].isRevisionReplacement).toBe(true);
      expect(result.focusCards[1].badge).toBe("Revision Replaces New");
      expect(result.focusCards[1].allocatedMinutes).toBe(30);
      expect(result.allocation.totalMinutes).toBe(120);
    });

    it("advances focus tasks when earlier questions are completed and caps Weak Areas at 3", () => {
      const base = makeBaseInputs();
      base.dsaQuestions[0]!.status = "solved";
      base.questionBank[0]!.status = "strong";
      base.questionBank.push(
        {
          id: "qb-java-2",
          skill_slug: "java",
          skill_name: "Java",
          skill_category: "programming-languages",
          topic: "Concurrency",
          question_title: "Explain volatile vs synchronized",
          question_type: "conceptual",
          difficulty: "intermediate",
          priority: "critical",
          status: "needs_revision",
          confidence_score: 2,
          next_revision_at: null,
          estimated_minutes: 12,
        },
        {
          id: "qb-sql-1",
          skill_slug: "sql",
          skill_name: "SQL",
          skill_category: "databases",
          topic: "Indexing",
          question_title: "How do B-Tree indexes work?",
          question_type: "conceptual",
          difficulty: "intermediate",
          priority: "critical",
          status: "needs_revision",
          confidence_score: 1,
          next_revision_at: null,
          estimated_minutes: 12,
        }
      );

      const result = buildTodayDashboardResult({
        ...base,
        interviewSessions: [
          {
            id: "sess-1",
            category: "Java Backend",
            difficulty: "medium",
            status: "completed",
            overall_score: "6.4",
            summary_json: {
              overallPercentage: 64,
              weakAreas: ["Hibernate N+1", "Kafka Rebalancing"],
              skillBreakdown: [{ skill: "Hibernate", averageScore: 5.5, questionCount: 2 }],
            },
            created_at: "2026-12-03T10:00:00Z",
            completed_at: "2026-12-03T10:20:00Z",
          },
        ],
      });

      expect(result.focusCards[1].title).toBe("Valid Parentheses");
      expect(result.focusCards[0].title).toContain("volatile vs synchronized");
      expect(result.weakAreas.length).toBeLessThanOrEqual(3);
      expect(result.weakAreas.length).toBe(3);
      expect(result.progress.recentInterview?.score).toBe(6.4);
      expect(result.progress.p0Coverage.total).toBe(4);
      expect(result.progress.p0Coverage.covered).toBe(1);
    });
  });

  describe("3. P2 Parallel Dashboard Queries & Dependency Separation", () => {
    it("executes Wave 1 independent queries concurrently without duplicate profile fetches", async () => {
      const queriedTables: string[] = [];
      let currentInFlight = 0;
      let maxInFlight = 0;

      const makeChain = (table: string) => {
        const result =
          table === "study_plans"
            ? { data: null, error: null }
            : { data: [], error: null };

        const terminal = async () => {
          currentInFlight++;
          maxInFlight = Math.max(maxInFlight, currentInFlight);
          await new Promise((r) => setTimeout(r, 15));
          currentInFlight--;
          return result;
        };

        const chain: Record<string, unknown> = {};
        const self = () => chain;
        chain.select = vi.fn(self);
        chain.eq = vi.fn(self);
        chain.is = vi.fn(self);
        chain.not = vi.fn(self);
        chain.order = vi.fn(self);
        chain.limit = vi.fn(self);
        chain.maybeSingle = vi.fn(terminal);
        chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
          terminal().then(resolve, reject);

        return chain;
      };

      const mockSupabase = {
        from: vi.fn((table: string) => {
          queriedTables.push(table);
          return makeChain(table);
        }),
      } as unknown as SupabaseClient;

      const data = await getTodayDashboardData(
        mockSupabase,
        "user-1",
        { daily_available_minutes: 120 },
        "2026-12-04"
      );

      expect(maxInFlight).toBeGreaterThanOrEqual(4);
      expect(queriedTables).not.toContain("profiles");
      expect(data.partialErrors).toEqual([]);
      // Only 1 query per independent Wave 1 table when no active plan
      expect(queriedTables.filter((t) => t === "dsa_questions")).toHaveLength(1);
      expect(queriedTables.filter((t) => t === "revision_schedules")).toHaveLength(1);
      expect(queriedTables.filter((t) => t === "study_tasks")).toHaveLength(1);
    });

    it("executes Wave 2 study_tasks query when an active plan exists and preserves partialErrors", async () => {
      const queriedTables: string[] = [];
      let studyTasksCalls = 0;

      const makeChain = (table: string) => {
        const resolveResult = () => {
          if (table === "study_plans") {
            return {
              data: {
                id: "plan-active",
                name: "30-Day Sprint",
                plan_type: "30_day_sprint",
                starts_on: "2026-12-01",
                target_ends_on: "2026-12-30",
                status: "active",
                daily_available_minutes: 120,
              },
              error: null,
            };
          }
          if (table === "learning_modules") {
            return { data: null, error: { message: "modules timeout" } };
          }
          return { data: [], error: null };
        };

        const chain: Record<string, unknown> = {};
        const self = () => chain;
        chain.select = vi.fn(self);
        chain.eq = vi.fn(self);
        chain.is = vi.fn(self);
        chain.not = vi.fn(self);
        chain.order = vi.fn(self);
        chain.limit = vi.fn(self);
        chain.maybeSingle = vi.fn(async () => resolveResult());
        chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
          Promise.resolve(resolveResult()).then(resolve, reject);
        return chain;
      };

      const mockSupabase = {
        from: vi.fn((table: string) => {
          queriedTables.push(table);
          if (table === "study_tasks") studyTasksCalls++;
          return makeChain(table);
        }),
      } as unknown as SupabaseClient;

      const data = await getTodayDashboardData(
        mockSupabase,
        "user-1",
        { daily_available_minutes: 90 },
        "2026-12-04"
      );

      expect(data.progress.sprint.hasActivePlan).toBe(true);
      expect(studyTasksCalls).toBe(2); // Wave 1 completed DSA task links + Wave 2 active plan tasks
      expect(data.progress.learning.error).toContain("modules timeout");
      expect(data.partialErrors.length).toBe(1);
    });
  });

  describe("4. P1 Request-Scoped Auth & Profile Isolation", () => {
    it("queries profiles scoped strictly to authenticated user.id and returns null when unauthenticated", async () => {
      const { getRequestUser, getRequestProfile } = await import("@/lib/supabase/server");

      const authRes = await getRequestUser();
      expect(authRes.user?.id).toBe("user-a");

      const profile = await getRequestProfile();
      expect(profile?.id).toBe("user-a");
      expect(mockProfileEqSpy).toHaveBeenCalledWith("id", "user-a");

      // Simulate unauthenticated call — must not hit profiles table
      mockAuthUser = null;
      mockProfileEqSpy.mockClear();
      const unauthUser = await getRequestUser();
      expect(unauthUser.user).toBeNull();
      const unauthProfile = await getRequestProfile();
      expect(unauthProfile).toBeNull();
      expect(mockProfileEqSpy).not.toHaveBeenCalled();
    });

    it("deduplicates getRequestUser and getRequestProfile within one React render request without cross-request leakage", async () => {
      const { AsyncLocalStorage } = await import("async_hooks");
      const requestStore = new AsyncLocalStorage<Map<(...args: never[]) => unknown, unknown>>();

      vi.resetModules();
      vi.doMock("react", async () => {
        const actual = await vi.importActual<typeof import("react")>("react");
        return {
          ...actual,
          cache: <T extends (...args: never[]) => unknown>(fn: T): T => {
            return ((...args: Parameters<T>) => {
              const store = requestStore.getStore();
              if (!store) return fn(...args);
              if (store.has(fn)) return store.get(fn);
              const val = fn(...args);
              store.set(fn, val);
              return val;
            }) as unknown as T;
          },
        };
      });

      const { getRequestUser, getRequestProfile } = await import("@/lib/supabase/server");

      // Request 1 (User A): simulated AppLayout + DashboardPage sharing same request scope
      mockAuthUser = { id: "user-a", email: "usera@example.com" };
      mockProfileMaybeSingleSpy.mockResolvedValue({
        data: { id: "user-a", display_name: "Alice", daily_available_minutes: 120 },
        error: null,
      });

      const req1 = await requestStore.run(new Map(), async () => {
        const [layoutAuth, pageAuth] = await Promise.all([getRequestUser(), getRequestUser()]);
        const [layoutProfile, pageProfile] = await Promise.all([
          getRequestProfile(),
          getRequestProfile(),
        ]);
        return { layoutAuth, pageAuth, layoutProfile, pageProfile };
      });

      expect(req1.layoutAuth.user?.id).toBe("user-a");
      expect(req1.pageAuth.user?.id).toBe("user-a");
      expect(req1.layoutProfile?.display_name).toBe("Alice");
      expect(req1.pageProfile?.display_name).toBe("Alice");
      expect(mockAuthGetUserSpy).toHaveBeenCalledTimes(1);
      expect(mockProfileMaybeSingleSpy).toHaveBeenCalledTimes(1);

      // Request 2 (User B): distinct request scope — must NOT see Alice's cached data
      mockAuthGetUserSpy.mockClear();
      mockProfileMaybeSingleSpy.mockClear();
      mockAuthUser = { id: "user-b", email: "userb@example.com" };
      mockProfileMaybeSingleSpy.mockResolvedValue({
        data: { id: "user-b", display_name: "Bob", daily_available_minutes: 60 },
        error: null,
      });

      const req2 = await requestStore.run(new Map(), async () => {
        const auth = await getRequestUser();
        const profile = await getRequestProfile();
        return { auth, profile };
      });

      expect(req2.auth.user?.id).toBe("user-b");
      expect(req2.profile?.display_name).toBe("Bob");
      expect(mockAuthGetUserSpy).toHaveBeenCalledTimes(1);
      expect(mockProfileMaybeSingleSpy).toHaveBeenCalledTimes(1);

      vi.doUnmock("react");
      vi.resetModules();
    });
  });

  describe("5. Navigation & UI Source Constraints", () => {
    it("sidebar exposes only the 5 primary destinations plus collapsible Career Tools without phase badges", () => {
      const sidebarContent = fs.readFileSync(
        path.resolve(process.cwd(), "src/components/layout/sidebar.tsx"),
        "utf-8"
      );

      expect(sidebarContent).toContain('"Today"');
      expect(sidebarContent).toContain('"/dashboard"');
      expect(sidebarContent).toContain('"Learn"');
      expect(sidebarContent).toContain('"/learning"');
      expect(sidebarContent).toContain('"Code"');
      expect(sidebarContent).toContain('"/dsa"');
      expect(sidebarContent).toContain('"Speak"');
      expect(sidebarContent).toContain('"/interview"');
      expect(sidebarContent).toContain('"Progress"');
      expect(sidebarContent).toContain('"/planner"');
      expect(sidebarContent).toContain("Career Tools");
      expect(sidebarContent).toContain('"/applications"');
      expect(sidebarContent).toContain('"/projects"');
      expect(sidebarContent).toContain('"/resume"');
      expect(sidebarContent).toContain('"/resume/optimizer"');

      expect(sidebarContent).not.toContain('phase: "P2"');
      expect(sidebarContent).not.toContain('phase: "P3"');
      expect(sidebarContent).not.toContain('phase: "P4"');
      expect(sidebarContent).toContain("Workspace Ready");
    });

    it("Learn page links cleanly to Interview Question Bank and Dashboard avoids hardcoded 376/42 counts", () => {
      const learningContent = fs.readFileSync(
        path.resolve(process.cwd(), "src/app/(app)/learning/page.tsx"),
        "utf-8"
      );
      const dashboardContent = fs.readFileSync(
        path.resolve(process.cwd(), "src/app/(app)/dashboard/page.tsx"),
        "utf-8"
      );

      expect(learningContent).toContain('href="/interview-questions"');
      expect(learningContent).toContain("Interview Question Bank");
      expect(dashboardContent).not.toContain("376 Questions");
      expect(dashboardContent).not.toContain("42 skills");
      expect(dashboardContent).not.toContain("120 min default");
    });

    it("renders Sidebar collapsed on /dashboard and auto-expanded Career Tools on /applications", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      let currentPath = "/dashboard";
      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        usePathname: () => currentPath,
      }));
      vi.doMock("next/link", () => ({
        default: (props: {
          href: string;
          children: React.ReactNode;
          prefetch?: boolean;
          className?: string;
        }) => {
          const anchorProps = { ...props };
          delete anchorProps.prefetch;
          return React.createElement("a", anchorProps, props.children);
        },
      }));

      const { Sidebar } = await import("@/components/layout/sidebar");

      const htmlDash = renderToStaticMarkup(React.createElement(Sidebar));
      expect(htmlDash).toContain("Today");
      expect(htmlDash).toContain("Learn");
      expect(htmlDash).toContain("Code");
      expect(htmlDash).toContain("Speak");
      expect(htmlDash).toContain("Progress");
      expect(htmlDash).toContain("Career Tools");
      // Career Tools collapsed by default on /dashboard
      expect(htmlDash).toContain('aria-expanded="false"');
      expect(htmlDash).not.toContain("ATS Optimizer");

      // Career Tools auto-expanded when inside a Career Tools route
      currentPath = "/applications";
      const htmlApps = renderToStaticMarkup(React.createElement(Sidebar));
      expect(htmlApps).toContain('aria-expanded="true"');
      expect(htmlApps).toContain("Applications");
      expect(htmlApps).toContain("Projects");
      expect(htmlApps).toContain("Resume Manager");
      expect(htmlApps).toContain("ATS Optimizer");

      vi.doUnmock("next/navigation");
      vi.doUnmock("next/link");
      vi.resetModules();
    });

    it("renders DashboardPage Server Component HTML across Welcome, Today's Focus, Weak Areas, Revision, and Progress", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
      }));
      vi.doMock("next/link", () => ({
        default: (props: {
          href: string;
          children: React.ReactNode;
          prefetch?: boolean;
          className?: string;
        }) => {
          const anchorProps = { ...props };
          delete anchorProps.prefetch;
          return React.createElement("a", anchorProps, props.children);
        },
      }));

      const makeTableChain = (table: string) => {
        const resolveData = () => {
          if (table === "learning_modules") {
            return {
              data: [
                { module_number: 1, title: "Spring Core", completion_percent: 100 },
                { module_number: 7, title: "Spring Boot Testing", completion_percent: 11 },
              ],
              error: null,
            };
          }
          if (table === "dsa_questions") {
            return {
              data: [
                {
                  id: "d1",
                  title: "Two Sum",
                  difficulty: "easy",
                  patterns: ["Hash Map"],
                  status: "not_started",
                  collection_tags: ["grind75"],
                  collection_order: 1,
                },
              ],
              error: null,
            };
          }
          if (table === "study_plans") return { data: null, error: null };
          return { data: [], error: null };
        };

        const chain: Record<string, unknown> = {};
        const self = () => chain;
        chain.select = vi.fn(self);
        chain.eq = vi.fn(self);
        chain.is = vi.fn(self);
        chain.not = vi.fn(self);
        chain.order = vi.fn(self);
        chain.limit = vi.fn(self);
        chain.maybeSingle = vi.fn(async () => resolveData());
        chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
          Promise.resolve(resolveData()).then(resolve, reject);
        return chain;
      };

      const fakeSupabase = { from: vi.fn((table: string) => makeTableChain(table)) };
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: fakeSupabase,
          user: { id: "user-a", email: "jai@example.com" },
          error: null,
        })),
        getRequestProfile: vi.fn(async () => ({
          id: "user-a",
          display_name: "Jai",
          target_roles: ["Java Backend Developer"],
          daily_available_minutes: 120,
        })),
      }));

      const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
      const element = await DashboardPage();
      const html = renderToStaticMarkup(element);

      expect(html).toContain("Welcome back, Jai");
      expect(html).toContain("120 min");
      expect(html).toContain("36 min");
      expect(html).toContain("30 min");
      expect(html).toContain("18 min");
      expect(html).toContain("No active study plan scheduled");
      expect(html).toContain("Learn (30%)");
      expect(html).toContain("Code (25%)");
      expect(html).toContain("Backend / Project (30%)");
      expect(html).toContain("Speak (15%)");
      expect(html).toContain("Weak Areas");
      expect(html).toContain("Spaced Revision");
      expect(html).toContain("Progress Summary");

      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/navigation");
      vi.doUnmock("next/link");
      vi.resetModules();
    });
  });
});
