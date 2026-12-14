import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getQuestions, getDueRevisions } from "@/features/dsa/service";
import { syncGrind75Collection } from "@/features/dsa/grind75-sync";
import { generateSprintSchedule } from "@/features/planner/workload";
import { acceptSprintPlan } from "@/features/planner/service";
import type { RecommendationSessionResult } from "@/features/planner/recommendation-schema";
import { OptimizerAssetService } from "@/features/optimizer/asset-service";
import { TectonicWorkerCompilerAdapter } from "@/features/optimizer/compiler-adapter";
import {
  AtsOptimizerService,
  parseOptimizerJsonResponse,
} from "@/features/optimizer/optimizer-service";
import {
  MASTER_OPTIMIZER_SYSTEM_INSTRUCTION,
  countVisibleBodyWords,
  buildMasterOptimizerPrompt,
} from "@/features/optimizer/master-prompt";
import { calculateAtsScore } from "@/features/optimizer/ats-scorer";
import { geminiService, GeminiService, aiRateLimiter, aiGenerateOptionsSchema } from "@/features/ai";

describe("Batch 4.2: Remaining P1 Workflow Reliability Remediation", () => {
  const userId = "123e4567-e89b-12d3-a456-426614174000";

  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
  });

  afterEach(() => {
    vi.resetModules();
  });

  // ---------------------------------------------------------------------------
  // Scope A — P1-06: DSA workflow (Due tab, page bounds, error surfacing)
  // ---------------------------------------------------------------------------
  describe("Scope A (P1-06): DSA workflow reliability", () => {
    it("clamps invalid page numbers (0, negative, NaN) in getQuestions before computing range", async () => {
      const capturedRanges: Array<[number, number]> = [];

      const mockSupabase = {
        from: vi.fn(() => {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.is = vi.fn(self);
          chain.neq = vi.fn(self);
          chain.contains = vi.fn(self);
          chain.ilike = vi.fn(self);
          chain.order = vi.fn(self);
          chain.range = vi.fn((from: number, to: number) => {
            capturedRanges.push([from, to]);
            return Promise.resolve({ data: [], count: 0, error: null });
          });
          return chain;
        }),
      } as unknown as SupabaseClient;

      await getQuestions(mockSupabase, userId, { page: 0, pageSize: 25 });
      await getQuestions(mockSupabase, userId, { page: -4, pageSize: 25 });
      await getQuestions(mockSupabase, userId, { page: Number.NaN, pageSize: 25 });
      await getQuestions(mockSupabase, userId, { page: 2, pageSize: 25 });

      expect(capturedRanges).toEqual([
        [0, 24],
        [0, 24],
        [0, 24],
        [25, 49],
      ]);
    });

    it("getDueRevisions excludes archived questions and preserves full non-archived question metadata", async () => {
      const revisions = [
        {
          id: "rev-archived",
          user_id: userId,
          question_id: "q-archived",
          interval_days: 3,
          ease_factor: 2.5,
          repetition_count: 1,
          scheduled_for: "2026-12-01",
          status: "pending",
          completed_at: null,
          created_at: "2026-11-28T00:00:00Z",
          updated_at: "2026-11-28T00:00:00Z",
        },
        {
          id: "rev-active",
          user_id: userId,
          question_id: "q-active",
          interval_days: 7,
          ease_factor: 2.6,
          repetition_count: 2,
          scheduled_for: "2026-12-05",
          status: "pending",
          completed_at: null,
          created_at: "2026-11-28T00:00:00Z",
          updated_at: "2026-11-28T00:00:00Z",
        },
      ];

      const questions = [
        {
          id: "q-archived",
          user_id: userId,
          title: "Archived Question",
          normalized_url: "https://leetcode.com/problems/archived-q",
          url: "https://leetcode.com/problems/archived-q",
          difficulty: "hard",
          patterns: ["DP"],
          source: "Grind 75",
          status: "archived",
          notes: null,
          optimal_time_complexity: null,
          optimal_space_complexity: null,
          archived_at: "2026-12-02T00:00:00Z",
          collection_tags: ["grind75"],
          collection_order: 55,
          external_problem_slug: "archived-q",
          source_snapshot_date: "2026-01-01",
          created_at: "2026-11-01T00:00:00Z",
          updated_at: "2026-12-02T00:00:00Z",
        },
        {
          id: "q-active",
          user_id: userId,
          title: "Merge Intervals",
          normalized_url: "https://leetcode.com/problems/merge-intervals",
          url: "https://leetcode.com/problems/merge-intervals",
          difficulty: "medium",
          patterns: ["Intervals", "Sorting"],
          source: "Grind 75",
          status: "attempted",
          notes: "Sort by start",
          optimal_time_complexity: "O(n log n)",
          optimal_space_complexity: "O(n)",
          archived_at: null,
          collection_tags: ["grind75"],
          collection_order: 15,
          external_problem_slug: "merge-intervals",
          source_snapshot_date: "2026-01-01",
          created_at: "2026-11-01T00:00:00Z",
          updated_at: "2026-12-04T00:00:00Z",
        },
      ];

      const mockSupabase = {
        from: vi.fn((table: string) => {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.lte = vi.fn(self);
          chain.order = vi.fn(async () => ({
            data: table === "revision_schedules" ? revisions : [],
            error: null,
          }));
          chain.in = vi.fn(async () => ({
            data: table === "dsa_questions" ? questions : [],
            error: null,
          }));
          return chain;
        }),
      } as unknown as SupabaseClient;

      const due = await getDueRevisions(mockSupabase, userId, "2026-12-06");
      expect(due).toHaveLength(1);
      expect(due[0]!.question.id).toBe("q-active");
      expect(due[0]!.question.status).toBe("attempted");
      expect(due[0]!.question.patterns).toEqual(["Intervals", "Sorting"]);
      expect(due[0]!.question.collection_tags).toEqual(["grind75"]);
    });

    it("DSAPage surfaces DB failures with role=alert banner instead of silent empty state", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
        useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
        useSearchParams: () => new URLSearchParams(),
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
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {} as SupabaseClient,
          user: { id: userId, email: "dev@example.com" },
        })),
      }));
      vi.doMock("@/features/dsa/service", () => ({
        getDSAStats: vi.fn(async () => {
          throw new Error("getDSAStats: database timeout");
        }),
        getQuestions: vi.fn(async () => {
          throw new Error("getQuestions: connection refused");
        }),
        getDueRevisions: vi.fn(async () => []),
      }));

      const { default: DSAPage } = await import("@/app/(app)/dsa/page");
      const element = await DSAPage({
        searchParams: Promise.resolve({ tab: "all", page: "0" }),
      });
      const html = renderToStaticMarkup(element);

      expect(html).toContain('role="alert"');
      expect(html).toContain("Unable to load complete DSA workspace data");
      expect(html).toContain("getDSAStats: database timeout");
      expect(html).toContain("getQuestions: connection refused");
    });

    it("DSAPage tab=due deduplicates by question.id, filters by query params, and paginates at 25/page", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      const dueItems = Array.from({ length: 30 }, (_, idx) => {
        const num = idx + 1;
        return {
          id: `rev-${num}`,
          user_id: userId,
          question_id: `q-${num}`,
          interval_days: 3,
          ease_factor: 2.5,
          repetition_count: 1,
          scheduled_for: "2026-12-06",
          status: "pending",
          completed_at: null,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
          question: {
            id: `q-${num}`,
            user_id: userId,
            title: `Problem Alpha ${num}`,
            normalized_url: `https://leetcode.com/problems/problem-${num}`,
            url: `https://leetcode.com/problems/problem-${num}`,
            difficulty: num === 30 ? "hard" : "medium",
            patterns: num === 30 ? ["DP"] : ["Arrays"],
            source: "Grind 75",
            status: num % 2 === 0 ? "solved" : "attempted",
            notes: null,
            optimal_time_complexity: null,
            optimal_space_complexity: null,
            archived_at: null,
            collection_tags: ["grind75"],
            collection_order: num,
            external_problem_slug: `problem-${num}`,
            source_snapshot_date: "2026-01-01",
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
        };
      });
      // Inject a duplicate revision row for Problem 1 to verify deduplication
      dueItems.push({
        ...dueItems[0]!,
        id: "rev-duplicate-1",
      });

      const tableCalls: Array<{
        questions: Array<{ id: string; title: string }>;
        total: number;
        page: number;
      }> = [];

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
        useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
        useSearchParams: () => new URLSearchParams(),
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
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {} as SupabaseClient,
          user: { id: userId, email: "dev@example.com" },
        })),
      }));
      vi.doMock("@/features/dsa/service", () => ({
        getDSAStats: vi.fn(async () => ({
          total: 30,
          not_started: 0,
          attempted: 15,
          solved: 15,
          needs_revision: 0,
          grind75_linked: 30,
          grind75_solved: 15,
          overdue_revisions: 30,
        })),
        getQuestions: vi.fn(async () => ({ data: [], count: 0 })),
        getDueRevisions: vi.fn(async () => dueItems),
      }));
      vi.doMock("@/app/(app)/dsa/components/dsa-table", () => ({
        DSATable: (props: {
          questions: Array<{ id: string; title: string }>;
          total: number;
          page: number;
        }) => {
          tableCalls.push(props);
          return React.createElement(
            "div",
            { "data-testid": "dsa-table-output" },
            `Showing ${(props.page - 1) * 25 + 1}-${Math.min(
              props.page * 25,
              props.total
            )} of ${props.total}: ${props.questions.map((q) => q.title).join("|")}`
          );
        },
      }));

      const { default: DSAPage } = await import("@/app/(app)/dsa/page");

      // Page 2 of Due tab should show only items 26..30 (5 items out of 30 deduplicated)
      const elPage2 = await DSAPage({
        searchParams: Promise.resolve({ tab: "due", page: "2" }),
      });
      const htmlPage2 = renderToStaticMarkup(elPage2);
      expect(htmlPage2).toContain("Showing 26-30 of 30");
      expect(htmlPage2).toContain("Problem Alpha 26");
      expect(htmlPage2).toContain("Problem Alpha 30");
      expect(tableCalls[0]!.questions).toHaveLength(5);
      expect(tableCalls[0]!.questions.some((q) => q.title === "Problem Alpha 1")).toBe(false);

      // Filters on Due tab (difficulty=hard & pattern=DP & q=Alpha 30) clamp page=0->1 and narrow cleanly
      const elFiltered = await DSAPage({
        searchParams: Promise.resolve({
          tab: "due",
          page: "0",
          difficulty: "hard",
          pattern: "DP",
          status: "solved",
          q: "Alpha 30",
        }),
      });
      const htmlFiltered = renderToStaticMarkup(elFiltered);
      expect(htmlFiltered).toContain("Showing 1-1 of 1: Problem Alpha 30");
      expect(tableCalls[1]!.page).toBe(1);
      expect(tableCalls[1]!.total).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // Scope B — P1-07: Planner reliability (Recommendations + DailyAgenda)
  // ---------------------------------------------------------------------------
  describe("Scope B (P1-07): Planner recommendations and DailyAgenda error handling", () => {
    it("throws clear error without calling Gemini when all recommendation sources fail", async () => {
      vi.resetModules();
      const { geminiService: freshGemini } = await import("@/features/ai");
      const geminiSpy = vi
        .spyOn(freshGemini, "generateContent")
        .mockRejectedValue(new Error("Gemini must not be called in offline test"));

      vi.doMock("@/features/dsa/service", () => ({
        getDueRevisions: vi.fn(async () => {
          throw new Error("revision_schedules table read failed");
        }),
      }));
      vi.doMock("@/features/learning/service", () => ({
        getUserTopics: vi.fn(async () => {
          throw new Error("learning_topics RPC error");
        }),
        getUserModules: vi.fn(async () => {
          throw new Error("learning_modules query error");
        }),
      }));

      const { StudyRecommendationService: FreshService } = await import(
        "@/features/planner/recommendation-service"
      );

      const mockSupabase = {
        from: vi.fn((table: string) => {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.in = vi.fn(self);
          chain.neq = vi.fn(self);
          chain.order = vi.fn(self);
          chain.limit = vi.fn(self);
          chain.maybeSingle = vi.fn(async () => ({
            data:
              table === "profiles"
                ? { daily_available_minutes: 90, target_roles: ["Java Backend"] }
                : null,
            error: null,
          }));
          chain.single = chain.maybeSingle;
          chain.then = (resolve: (v: unknown) => void) => {
            if (table === "interview_question_bank") {
              return resolve({ data: null, error: { message: "question bank unavailable" } });
            }
            return resolve({ data: [], error: null });
          };
          return chain;
        }),
      } as unknown as SupabaseClient;

      const service = new FreshService(mockSupabase);
      await expect(
        service.generateRecommendations(userId, { targetDate: "2026-12-06" })
      ).rejects.toThrow(/Unable to load study data for recommendations/i);

      expect(geminiSpy).not.toHaveBeenCalled();
    });

    it("surfaces partialErrors when one source fails while other sources supply candidates", async () => {
      vi.resetModules();
      const { geminiService: freshGemini } = await import("@/features/ai");
      const geminiSpy = vi
        .spyOn(freshGemini, "generateContent")
        .mockResolvedValueOnce({
          text: JSON.stringify({
            rationale: "Prioritized weak Spring topic within capacity.",
            selectedIds: ["topic_t-1"],
          }),
          model: "gemini-2.5-flash",
        });

      vi.doMock("@/features/dsa/service", () => ({
        getDueRevisions: vi.fn(async () => {
          throw new Error("DSA revisions unavailable");
        }),
      }));
      vi.doMock("@/features/learning/service", () => ({
        getUserTopics: vi.fn(async () => [
          {
            id: "t-1",
            name: "Spring Transaction Propagation",
            category: "Spring Boot",
            confidence_score: 2,
            assessment_status: "needs_work",
            priority: "high",
            needs_revision: true,
          },
        ]),
        getUserModules: vi.fn(async () => []),
      }));

      const { StudyRecommendationService: FreshService } = await import(
        "@/features/planner/recommendation-service"
      );

      const mockSupabase = {
        from: vi.fn((table: string) => {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.in = vi.fn(self);
          chain.neq = vi.fn(self);
          chain.order = vi.fn(self);
          chain.limit = vi.fn(self);
          chain.maybeSingle = vi.fn(async () => ({
            data:
              table === "profiles"
                ? { daily_available_minutes: 90, target_roles: ["Java Backend"] }
                : null,
            error: null,
          }));
          chain.single = chain.maybeSingle;
          chain.then = (resolve: (v: unknown) => void) => {
            if (table === "interview_question_bank") {
              return resolve({ data: null, error: { message: "question bank timeout" } });
            }
            return resolve({ data: [], error: null });
          };
          return chain;
        }),
      } as unknown as SupabaseClient;

      const service = new FreshService(mockSupabase);
      const res = await service.generateRecommendations(userId, { targetDate: "2026-12-06" });

      expect(geminiSpy).toHaveBeenCalledTimes(1);
      expect(res.recommendations.length).toBeGreaterThanOrEqual(1);
      expect(res.partialErrors).toBeDefined();
      expect(res.partialErrors?.some((e) => e.includes("Due DSA revisions"))).toBe(true);
      expect(res.partialErrors?.some((e) => e.includes("Interview question bank"))).toBe(true);
    });

    it("RecommendationAdvisorView renders partialErrors warning banner cleanly", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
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

      const { RecommendationAdvisorView } = await import(
        "@/app/(app)/planner/recommendations/components/recommendation-advisor-view"
      );

      const initialResult: RecommendationSessionResult = {
        advisorHeadline: "Prioritized highest urgency weak topics.",
        generationSource: "gemini",
        targetRoles: ["Java Backend"],
        dailyAvailableMinutes: 90,
        currentPlannedMinutes: 0,
        remainingCapacityMinutes: 90,
        recommendations: [],
        partialErrors: ["DSA due revisions: relation timeout"],
        generatedAt: "2026-12-06T00:00:00Z",
      };

      const html = renderToStaticMarkup(
        React.createElement(RecommendationAdvisorView, {
          initialResult,
          dailyAvailableMinutes: 90,
          currentPlannedMinutes: 0,
          targetRoles: ["Java Backend"],
        })
      );

      expect(html).toContain('role="alert"');
      expect(html).toContain("Some study sources failed to load cleanly");
      expect(html).toContain("DSA due revisions: relation timeout");
    });

    it("DailyAgenda handles toggleTaskAction and rescheduleTaskAction errors with visible alert state", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      const agendaSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/app/(app)/planner/components/daily-agenda.tsx"),
        "utf-8"
      );
      expect(agendaSrc).toContain("setActionError");
      expect(agendaSrc).toContain('role="alert"');
      expect(agendaSrc).toContain("if (!res.success)");

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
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

      const { DailyAgenda } = await import(
        "@/app/(app)/planner/components/daily-agenda"
      );
      const html = renderToStaticMarkup(
        React.createElement(DailyAgenda, {
          plan: {
            id: "plan-1",
            user_id: userId,
            name: "30-Day Technical Interview Sprint",
            plan_type: "30_day_sprint",
            starts_on: "2026-12-01",
            target_ends_on: "2026-12-30",
            status: "active",
            target_role: "Java Backend",
            daily_available_minutes: 90,
            settings: {},
            accepted_at: "2026-12-01T00:00:00Z",
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
          agenda: {
            date: "2026-12-06",
            tasks: [],
            totalPlannedMinutes: 0,
            completedMinutes: 0,
            dailyAvailableMinutes: 90,
            capacity: {
              isOverloaded: false,
              excessMinutes: 0,
              utilizationPercent: 0,
            },
          },
          stats: {
            totalTasks: 10,
            completedTasks: 2,
            percentCompleted: 20,
            currentDayNumber: 6,
            totalDays: 30,
          },
        })
      );
      expect(html).toContain("30-Day Technical Interview Sprint");
    });
  });

  // ---------------------------------------------------------------------------
  // Scope C — P1-08: Sprint plan preview/persistence parity & atomic staging
  // ---------------------------------------------------------------------------
  describe("Scope C (P1-08): Sprint plan consistency and safe rollback", () => {
    it.each([30, 45, 60] as const)(
      "persists tasks whose daily sum matches preview estimatedMinutes 1:1 for %dd sprint",
      async (durationDays) => {
        const insertedTasks: Array<Record<string, unknown>> = [];
        const insertedPlans: Array<Record<string, unknown>> = [];
        const planUpdates: Array<Record<string, unknown>> = [];

        const dsaRows = Array.from({ length: 75 }, (_, i) => ({
          id: `dsa-${i + 1}`,
          title: `Grind Problem ${i + 1}`,
          collection_order: i + 1,
          collection_tags: ["grind75"],
          external_problem_slug: `grind-${i + 1}`,
          url: `https://leetcode.com/problems/grind-${i + 1}`,
        }));

        const mockSupabase = {
          from: vi.fn((table: string) => {
            if (table === "dsa_questions") {
              const qChain: Record<string, unknown> = {};
              const self = () => qChain;
              let statusEq: string | null = null;
              qChain.select = vi.fn(self);
              qChain.eq = vi.fn((col: string, val: unknown) => {
                if (col === "status") statusEq = String(val);
                return qChain;
              });
              qChain.neq = vi.fn(self);
              qChain.is = vi.fn(self);
              qChain.not = vi.fn(self);
              qChain.insert = vi.fn(async () => ({ error: null }));
              qChain.update = vi.fn(() => ({
                eq: vi.fn().mockReturnThis(),
                then: (resolve: (v: unknown) => void) => resolve({ error: null }),
              }));
              qChain.then = (resolve: (v: unknown) => void) =>
                resolve({ data: statusEq === "archived" ? [] : dsaRows, error: null });
              return qChain;
            }
            if (table === "interview_question_bank") {
              const iqChain: Record<string, unknown> = {};
              const self = () => iqChain;
              iqChain.select = vi.fn(self);
              iqChain.eq = vi.fn(self);
              iqChain.limit = vi.fn(async () => ({
                data: [
                  { id: "iq-1", question_title: "JVM Memory Model", skill_slug: "java", topic: "JVM" },
                ],
                error: null,
              }));
              return iqChain;
            }
            if (table === "profiles") {
              const pChain: Record<string, unknown> = {};
              const self = () => pChain;
              pChain.select = vi.fn(self);
              pChain.eq = vi.fn(self);
              pChain.single = vi.fn(async () => ({
                data: { daily_available_minutes: 90, target_roles: ["Java Backend"] },
                error: null,
              }));
              return pChain;
            }
            if (table === "study_plans") {
              return {
                select: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    eq: vi.fn(async () => ({
                      data: [{ id: "old-plan-1" }],
                      error: null,
                    })),
                  })),
                })),
                insert: vi.fn((payload: Record<string, unknown>) => {
                  insertedPlans.push(payload);
                  return {
                    select: vi.fn(() => ({
                      single: vi.fn(async () => ({
                        data: { id: "new-plan-1", ...payload },
                        error: null,
                      })),
                    })),
                  };
                }),
                update: vi.fn((payload: Record<string, unknown>) => {
                  planUpdates.push(payload);
                  const updChain: Record<string, unknown> = {};
                  const self = () => updChain;
                  updChain.eq = vi.fn(self);
                  updChain.in = vi.fn(self);
                  updChain.select = vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: { id: "new-plan-1", ...insertedPlans[0], ...payload },
                      error: null,
                    })),
                  }));
                  updChain.then = (resolve: (v: unknown) => void) => resolve({ error: null });
                  return updChain;
                }),
                delete: vi.fn(() => ({
                  eq: vi.fn().mockReturnThis(),
                  then: (resolve: (v: unknown) => void) => resolve({ error: null }),
                })),
              };
            }
            if (table === "study_tasks") {
              return {
                insert: vi.fn(async (rows: Record<string, unknown>[]) => {
                  insertedTasks.push(...rows);
                  return { error: null };
                }),
              };
            }
            return {};
          }),
        } as unknown as SupabaseClient;

        const preview = generateSprintSchedule({
          durationDays,
          dailyAvailableMinutes: 90,
          startDate: new Date("2026-12-06T00:00:00Z"),
        });

        await acceptSprintPlan(mockSupabase, userId, durationDays, "2026-12-06T00:00:00Z");

        // Verify plan was staged as 'draft' BEFORE final 'active' transition
        expect(insertedPlans[0]!.status).toBe("draft");
        expect(planUpdates[0]!.status).toBe("archived");
        expect(planUpdates[1]!.status).toBe("active");

        // Verify per-day persisted task minutes match preview.days[i].estimatedMinutes 1:1
        const persistedByDate = new Map<string, number>();
        for (const t of insertedTasks) {
          const d = String(t.planned_for);
          persistedByDate.set(d, (persistedByDate.get(d) || 0) + Number(t.estimated_minutes));
        }

        let persistedTotal = 0;
        for (const day of preview.days) {
          const daySum = persistedByDate.get(day.date) || 0;
          expect(daySum).toBe(day.estimatedMinutes);
          expect(day.excessMinutes).toBe(Math.max(0, day.estimatedMinutes - 90));
          expect(day.isOverloaded).toBe(day.estimatedMinutes > 90);
          persistedTotal += daySum;
        }
        const previewTotal = preview.days.reduce((s, d) => s + d.estimatedMinutes, 0);
        expect(persistedTotal).toBe(previewTotal);
        expect(preview.averageDailyMinutes).toBe(Math.round(previewTotal / durationDays));
      }
    );

    it("rolls back staged draft plan and tasks without archiving active plans when a task batch fails", async () => {
      let currentOldPlanStatus = "active";
      let taskInsertCalls = 0;
      const deletedTaskPlans: unknown[] = [];
      const deletedPlanIds: unknown[] = [];

      const dsaRows = Array.from({ length: 75 }, (_, i) => ({
        id: `dsa-${i + 1}`,
        title: `Grind Problem ${i + 1}`,
        collection_order: i + 1,
        collection_tags: ["grind75"],
        external_problem_slug: `grind-${i + 1}`,
        url: `https://leetcode.com/problems/grind-${i + 1}`,
      }));

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "dsa_questions") {
            const qChain: Record<string, unknown> = {};
            const self = () => qChain;
            let statusEq: string | null = null;
            qChain.select = vi.fn(self);
            qChain.eq = vi.fn((col: string, val: unknown) => {
              if (col === "status") statusEq = String(val);
              return qChain;
            });
            qChain.neq = vi.fn(self);
            qChain.is = vi.fn(self);
            qChain.not = vi.fn(self);
            qChain.insert = vi.fn(async () => ({ error: null }));
            qChain.update = vi.fn(() => ({
              eq: vi.fn().mockReturnThis(),
              then: (resolve: (v: unknown) => void) => resolve({ error: null }),
            }));
            qChain.then = (resolve: (v: unknown) => void) =>
              resolve({ data: statusEq === "archived" ? [] : dsaRows, error: null });
            return qChain;
          }
          if (table === "interview_question_bank") {
            const iqChain: Record<string, unknown> = {};
            const self = () => iqChain;
            iqChain.select = vi.fn(self);
            iqChain.eq = vi.fn(self);
            iqChain.limit = vi.fn(async () => ({ data: [], error: null }));
            return iqChain;
          }
          if (table === "profiles") {
            const pChain: Record<string, unknown> = {};
            const self = () => pChain;
            pChain.select = vi.fn(self);
            pChain.eq = vi.fn(self);
            pChain.single = vi.fn(async () => ({
              data: { daily_available_minutes: 90, target_roles: ["Java Backend"] },
              error: null,
            }));
            return pChain;
          }
          if (table === "study_plans") {
            return {
              select: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(async () => ({ data: [{ id: "existing-active-plan" }], error: null })),
                })),
              })),
              insert: vi.fn((payload: Record<string, unknown>) => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: { id: "staged-draft-plan", ...payload },
                    error: null,
                  })),
                })),
              })),
              update: vi.fn((payload: Record<string, unknown>) => {
                if (payload.status === "archived") currentOldPlanStatus = "archived";
                return {
                  eq: vi.fn().mockReturnThis(),
                  in: vi.fn().mockReturnThis(),
                  then: (resolve: (v: unknown) => void) => resolve({ error: null }),
                };
              }),
              delete: vi.fn(() => {
                const delChain: Record<string, unknown> = {};
                delChain.eq = vi.fn((col: string, val: unknown) => {
                  if (col === "id") deletedPlanIds.push(val);
                  return delChain;
                });
                delChain.then = (resolve: (v: unknown) => void) => resolve({ error: null });
                return delChain;
              }),
            };
          }
          if (table === "study_tasks") {
            return {
              insert: vi.fn(async () => {
                taskInsertCalls += 1;
                if (taskInsertCalls === 2) {
                  return { error: { message: "simulated batch #2 DB constraint failure" } };
                }
                return { error: null };
              }),
              delete: vi.fn(() => {
                const delChain: Record<string, unknown> = {};
                delChain.eq = vi.fn((col: string, val: unknown) => {
                  if (col === "study_plan_id") deletedTaskPlans.push(val);
                  return delChain;
                });
                delChain.then = (resolve: (v: unknown) => void) => resolve({ error: null });
                return delChain;
              }),
            };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      await expect(
        acceptSprintPlan(mockSupabase, userId, 30, "2026-12-06T00:00:00Z")
      ).rejects.toThrow(/Failed to insert sprint tasks batch: simulated batch #2 DB constraint failure/);

      // Prior active plan was NEVER archived and staged draft tasks + plan were cleaned up
      expect(currentOldPlanStatus).toBe("active");
      expect(deletedTaskPlans).toContain("staged-draft-plan");
      expect(deletedPlanIds).toContain("staged-draft-plan");
    });
  });

  // ---------------------------------------------------------------------------
  // Scope D — P1-09: Grind 75 reliability
  // ---------------------------------------------------------------------------
  describe("Scope D (P1-09): Grind 75 archived conflict safety & sync error reporting", () => {
    it("skips archived Grind 75 items reserving collection_order and preserves active solved/attempt state", async () => {
      const insertedPayloads: Record<string, unknown>[] = [];
      const updatedPayloads: Record<string, unknown>[] = [];

      const activeSolvedTwoSum = {
        id: "active-2sum",
        url: "https://leetcode.com/problems/valid-palindrome/",
        external_problem_slug: null,
        collection_tags: [],
        collection_order: null,
      };
      const archivedOrder1 = {
        id: "archived-1",
        url: "https://leetcode.com/problems/two-sum",
        external_problem_slug: "two-sum",
        collection_tags: ["grind75"],
        collection_order: 1,
      };

      const mockSupabase = {
        from: vi.fn(() => {
          const qChain: Record<string, unknown> = {};
          let statusFilter: string | null = null;
          qChain.select = vi.fn(() => qChain);
          qChain.eq = vi.fn((col: string, val: unknown) => {
            if (col === "status") statusFilter = String(val);
            return qChain;
          });
          qChain.neq = vi.fn(() => qChain);
          qChain.insert = vi.fn(async (payload: Record<string, unknown>) => {
            insertedPayloads.push(payload);
            // Simulate unique index violation if order 1 were re-inserted
            if (payload.collection_order === 1) {
              return {
                error: {
                  message:
                    'duplicate key value violates unique constraint "dsa_questions_user_collection_order_uidx"',
                },
              };
            }
            return { error: null };
          });
          qChain.update = vi.fn((payload: Record<string, unknown>) => {
            updatedPayloads.push(payload);
            return {
              eq: vi.fn().mockReturnThis(),
              then: (resolve: (v: unknown) => void) => resolve({ error: null }),
            };
          });
          qChain.then = (resolve: (v: unknown) => void) => {
            if (statusFilter === "archived") {
              return resolve({ data: [archivedOrder1], error: null });
            }
            return resolve({ data: [activeSolvedTwoSum], error: null });
          };
          return qChain;
        }),
      } as unknown as SupabaseClient;

      const syncRes = await syncGrind75Collection(mockSupabase, userId);

      expect(syncRes.errors).toEqual([]);
      // Archived Two Sum (collection_order=1) was skipped cleanly with zero collision
      expect(insertedPayloads.some((p) => p.collection_order === 1)).toBe(false);
      expect(syncRes.skipped).toBeGreaterThanOrEqual(1);
      // Active valid-palindrome matched by normalized URL was linked without clobbering status/history
      expect(syncRes.linked).toBe(1);
      expect(updatedPayloads).toHaveLength(1);
      expect(updatedPayloads[0]!.collection_tags).toEqual(["grind75"]);
      expect(updatedPayloads[0]).not.toHaveProperty("status");
      expect(updatedPayloads[0]).not.toHaveProperty("archived_at");
    });

    it("syncGrind75Action returns success: false with clear error when sync reports errors", async () => {
      vi.resetModules();
      vi.doMock("next/cache", () => ({
        revalidatePath: vi.fn(),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        createClient: vi.fn(async () => ({
          auth: {
            getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })),
          },
        })),
      }));
      vi.doMock("@/features/dsa/grind75-sync", () => ({
        syncGrind75Collection: vi.fn(async () => ({
          created: 0,
          linked: 0,
          skipped: 74,
          errors: ["Insert best-time: unique constraint violation"],
        })),
      }));

      const { syncGrind75Action } = await import("@/features/dsa/actions");
      const res = await syncGrind75Action();

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain("Grind 75 sync failed (1 error)");
        expect(res.error).toContain("unique constraint violation");
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Scope E — P1-02: ATS Optimizer live DB / compiler / asset preflight reliability
  // ---------------------------------------------------------------------------
  describe("Scope E (P1-02): ATS Optimizer preflight and missing-0016/0017 safety", () => {
    it("TectonicWorkerCompilerAdapter.preflight reports unconfigured when env vars are missing", () => {
      const prevUrl = process.env.LATEX_COMPILER_WORKER_URL;
      const prevAltUrl = process.env.LATEX_COMPILER_URL;
      const prevSecret = process.env.LATEX_COMPILER_SECRET;
      const prevAltSecret = process.env.COMPILER_SECRET;

      try {
        delete process.env.LATEX_COMPILER_WORKER_URL;
        delete process.env.LATEX_COMPILER_URL;
        delete process.env.LATEX_COMPILER_SECRET;
        delete process.env.COMPILER_SECRET;

        const adapter = new TectonicWorkerCompilerAdapter();
        const check = adapter.preflight();
        expect(check.configured).toBe(false);
        expect(check.error).toContain("not configured");
      } finally {
        if (prevUrl !== undefined) process.env.LATEX_COMPILER_WORKER_URL = prevUrl;
        if (prevAltUrl !== undefined) process.env.LATEX_COMPILER_URL = prevAltUrl;
        if (prevSecret !== undefined) process.env.LATEX_COMPILER_SECRET = prevSecret;
        if (prevAltSecret !== undefined) process.env.COMPILER_SECRET = prevAltSecret;
      }
    });

    it("verifyAssetsInfrastructure rejects real-client false positives when Postgres returns 42P01/PGRST205 or missing bucket", async () => {
      const missingTableClient = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            limit: vi.fn(async () => ({
              data: null,
              error: {
                code: "PGRST205",
                message: "Could not find the table 'public.resume_optimization_assets' in the schema cache",
              },
            })),
          })),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        })),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn(async () => ({ data: [], error: null })),
          })),
        },
      } as unknown as SupabaseClient;

      const assetSvcMissingTable = new OptimizerAssetService(missingTableClient);
      // Prove JS-only helper gives true while live probe catches unapplied 0016
      expect(assetSvcMissingTable.hasAssetsTableSupport()).toBe(true);
      const tableInfra = await assetSvcMissingTable.verifyAssetsInfrastructure({
        requireBucketCheck: true,
      });
      expect(tableInfra.ready).toBe(false);
      expect(tableInfra.reason).toContain("migration 0016");

      const missingBucketClient = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            limit: vi.fn(async () => ({ data: [], error: null })),
          })),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        })),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn(async () => ({
              data: null,
              error: { message: "Bucket not found" },
            })),
          })),
        },
      } as unknown as SupabaseClient;

      const bucketInfra = await new OptimizerAssetService(
        missingBucketClient
      ).verifyAssetsInfrastructure({ requireBucketCheck: true });
      expect(bucketInfra.ready).toBe(false);
      expect(bucketInfra.reason).toContain("optimizer-assets");
    });

    it("runOptimization aborts BEFORE calling Gemini when compiler is unconfigured or 0016 assets table is missing", async () => {
      const geminiSpy = vi.spyOn(geminiService, "generateContent");

      const baseSupabase = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            limit: vi.fn(async () => ({
              data: null,
              error: {
                code: "42P01",
                message: 'relation "public.resume_optimization_assets" does not exist',
              },
            })),
          })),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        })),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn(async () => ({ data: [], error: null })),
          })),
        },
      } as unknown as SupabaseClient;

      const prevUrl = process.env.LATEX_COMPILER_WORKER_URL;
      const prevAltUrl = process.env.LATEX_COMPILER_URL;
      const prevSecret = process.env.LATEX_COMPILER_SECRET;
      const prevAltSecret = process.env.COMPILER_SECRET;

      try {
        delete process.env.LATEX_COMPILER_WORKER_URL;
        delete process.env.LATEX_COMPILER_URL;
        delete process.env.LATEX_COMPILER_SECRET;
        delete process.env.COMPILER_SECRET;

        const unconfiguredService = new AtsOptimizerService(
          baseSupabase,
          new TectonicWorkerCompilerAdapter()
        );

        await expect(
          unconfiguredService.runOptimization(userId, {
            targetRole: "Java Backend Engineer",
            companyName: "Stripe",
            rawJdText: "Looking for Java, Spring Boot, PostgreSQL, and Distributed Systems experience.",
            rawTexSource: "\\documentclass{article}\\begin{document}Experience\\end{document}",
          })
        ).rejects.toThrow(/not configured/i);
        expect(geminiSpy).not.toHaveBeenCalled();
      } finally {
        if (prevUrl !== undefined) process.env.LATEX_COMPILER_WORKER_URL = prevUrl;
        if (prevAltUrl !== undefined) process.env.LATEX_COMPILER_URL = prevAltUrl;
        if (prevSecret !== undefined) process.env.LATEX_COMPILER_SECRET = prevSecret;
        if (prevAltSecret !== undefined) process.env.COMPILER_SECRET = prevAltSecret;
      }

      const validPngBase64 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]).toString("base64");

      const configuredService = new AtsOptimizerService(
        baseSupabase,
        new TectonicWorkerCompilerAdapter({
          workerUrl: "https://worker.example.com",
          workerSecret: "secret",
        })
      );

      await expect(
        configuredService.runOptimization(userId, {
          targetRole: "Java Backend Engineer",
          companyName: "Stripe",
          rawJdText: "Looking for Java, Spring Boot, PostgreSQL, and Distributed Systems experience.",
          rawTexSource:
            "\\documentclass{article}\\begin{document}\\includegraphics{avatar.png}Experience\\end{document}",
          resources: [
            { path: "avatar.png", contentBase64: validPngBase64, mimeType: "image/png" },
          ],
        })
      ).rejects.toThrow(/migration 0016/i);

      expect(geminiSpy).not.toHaveBeenCalled();
    });

    it("autoFitOnePageAction and repairSyntaxAction fail cleanly BEFORE Gemini when compiler worker or assets fail preflight", async () => {
      vi.resetModules();
      const { geminiService: freshGemini } = await import("@/features/ai");
      const geminiSpy = vi
        .spyOn(freshGemini, "generateContent")
        .mockRejectedValue(new Error("Gemini must not be called in preflight test"));

      const mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: { id: userId } }, error: null })),
        },
        from: vi.fn((table: string) => {
          if (table === "resume_optimizations") {
            return {
              select: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: { id: "opt-1", user_id: userId, target_role: "SDE", company_name: "Stripe" },
                      error: null,
                    })),
                  })),
                })),
              })),
            };
          }
          if (table === "resume_optimization_versions") {
            return {
              select: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    order: vi.fn(() => ({
                      limit: vi.fn(() => ({
                        single: vi.fn(async () => ({
                          data: {
                            id: "v-1",
                            version_number: 1,
                            page_count: 2,
                            latex_source: "\\documentclass{article}\\begin{document}Hello\\end{document}",
                            compiler_logs: "Syntax error",
                          },
                          error: null,
                        })),
                      })),
                    })),
                  })),
                })),
              })),
            };
          }
          return {};
        }),
      };

      vi.doMock("@/lib/supabase/server", () => ({
        createClient: vi.fn(async () => mockSupabase),
      }));
      vi.doMock("next/cache", () => ({
        revalidatePath: vi.fn(),
      }));

      const prevUrl = process.env.LATEX_COMPILER_WORKER_URL;
      const prevAltUrl = process.env.LATEX_COMPILER_URL;
      const prevSecret = process.env.LATEX_COMPILER_SECRET;
      const prevAltSecret = process.env.COMPILER_SECRET;

      try {
        delete process.env.LATEX_COMPILER_WORKER_URL;
        delete process.env.LATEX_COMPILER_URL;
        delete process.env.LATEX_COMPILER_SECRET;
        delete process.env.COMPILER_SECRET;

        const { autoFitOnePageAction, repairSyntaxAction } = await import(
          "@/features/optimizer/actions"
        );

        const fitRes = await autoFitOnePageAction({ optimizationId: "opt-1", passNumber: 1 });
        expect(fitRes.success).toBe(false);
        expect(fitRes.error).toContain("not configured");

        const repairRes = await repairSyntaxAction({ optimizationId: "opt-1" });
        expect(repairRes.success).toBe(false);
        expect(repairRes.error).toContain("not configured");

        expect(geminiSpy).not.toHaveBeenCalled();
      } finally {
        if (prevUrl !== undefined) process.env.LATEX_COMPILER_WORKER_URL = prevUrl;
        if (prevAltUrl !== undefined) process.env.LATEX_COMPILER_URL = prevAltUrl;
        if (prevSecret !== undefined) process.env.LATEX_COMPILER_SECRET = prevSecret;
        if (prevAltSecret !== undefined) process.env.COMPILER_SECRET = prevAltSecret;
      }

      // Now simulate configured compiler but missing referenced image asset
      const { defaultLatexCompiler: freshCompiler } = await import(
        "@/features/optimizer/compiler-adapter"
      );
      vi.spyOn(freshCompiler as TectonicWorkerCompilerAdapter, "preflight").mockReturnValue({
        configured: true,
      });
      const { autoFitOnePageAction } = await import("@/features/optimizer/actions");

      // Override latest version source with unresolved image reference
      mockSupabase.from = vi.fn((table: string) => {
        if (table === "resume_optimizations") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: { id: "opt-1", user_id: userId, target_role: "SDE", company_name: "Stripe" },
                    error: null,
                  })),
                })),
              })),
            })),
          };
        }
        if (table === "resume_optimization_versions") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  order: vi.fn(() => ({
                    limit: vi.fn(() => ({
                      single: vi.fn(async () => ({
                        data: {
                          id: "v-1",
                          version_number: 1,
                          page_count: 2,
                          latex_source:
                            "\\documentclass{article}\\begin{document}\\includegraphics{missing-logo.png}\\end{document}",
                          compiler_logs: "",
                        },
                        error: null,
                      })),
                    })),
                  })),
                })),
              })),
            })),
          };
        }
        return {};
      });

      const missingAssetFit = await autoFitOnePageAction({
        optimizationId: "opt-1",
        passNumber: 1,
      });
      expect(missingAssetFit.success).toBe(false);
      expect(missingAssetFit.error).toContain("missing-logo.png");
      expect(geminiSpy).not.toHaveBeenCalled();
    });

    it("deleteOptimizationWithAssets and resolveResourcesForCompilation handle missing 0016/0017 tables cleanly while aborting on real DB errors", async () => {
      const makeClientWithAssetErr = (assetErr: { code?: string; message: string } | null) =>
        ({
          from: vi.fn((table: string) => {
            if (table === "resume_optimizations") {
              return {
                select: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    eq: vi.fn(() => ({
                      single: vi.fn(async () => ({
                        data: { id: "opt-1", user_id: userId },
                        error: null,
                      })),
                    })),
                  })),
                })),
                delete: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    eq: vi.fn(async () => ({ error: null })),
                  })),
                })),
              };
            }
            if (table === "resume_optimization_versions") {
              return {
                select: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    eq: vi.fn(async () => ({ data: [], error: null })),
                  })),
                })),
              };
            }
            if (table === "resume_optimization_assets") {
              return {
                select: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    eq: vi.fn(() => {
                      const q: Record<string, unknown> = {};
                      q.neq = vi.fn(() => q);
                      q.order = vi.fn(async () => ({ data: null, error: assetErr }));
                      q.then = (resolve: (v: unknown) => void) =>
                        resolve({ data: null, error: assetErr });
                      return q;
                    }),
                  })),
                })),
                insert: vi.fn(),
                update: vi.fn(),
                delete: vi.fn(),
              };
            }
            return {};
          }),
        }) as unknown as SupabaseClient;

      // Missing table (42P01): deleteOptimizationWithAssets succeeds and resolveResourcesForCompilation allows asset-free compile
      const missingTableSvc = new OptimizerAssetService(
        makeClientWithAssetErr({
          code: "42P01",
          message: 'relation "public.resume_optimization_assets" does not exist',
        })
      );

      const delOk = await missingTableSvc.deleteOptimizationWithAssets(userId, "opt-1");
      expect(delOk).toEqual({ success: true, removedAssets: 0, queuedOrphans: 0 });

      const resolvedPlain = await missingTableSvc.resolveResourcesForCompilation(userId, "opt-1", []);
      expect(resolvedPlain).toEqual({ success: true, resources: [] });

      const resolvedWithAsset = await missingTableSvc.resolveResourcesForCompilation(userId, "opt-1", [
        { path: "photo.png", contentBase64: "AAAA", mimeType: "image/png" },
      ]);
      expect(resolvedWithAsset.success).toBe(false);
      expect(resolvedWithAsset.error).toContain("migration 0016");

      // Genuine permission/DB error still fails closed on deletion
      const realErrorSvc = new OptimizerAssetService(
        makeClientWithAssetErr({
          code: "42501",
          message: "permission denied for table resume_optimization_assets",
        })
      );
      const delErr = await realErrorSvc.deleteOptimizationWithAssets(userId, "opt-1");
      expect(delErr.success).toBe(false);
      expect(delErr.error).toContain("permission denied");
    });

    it("parseOptimizerJsonResponse handles prose wrappers, unescaped LaTeX commands, and MAX_TOKENS truncation", () => {
      const fencedWithProse = `Sure, here is the optimized JSON:
\`\`\`json
{
  "optimizedBody": "\\section{Experience}\n\\usepackage{amsmath} 45\\% speedup & \\& latency",
  "bulletDiff": [],
  "atsObservations": ["Added metrics"]
}
\`\`\`
Hope this helps!`;

      const parsed = parseOptimizerJsonResponse(fencedWithProse) as {
        optimizedBody: string;
        atsObservations: string[];
      };
      expect(parsed.optimizedBody).toContain("\\section{Experience}");
      expect(parsed.optimizedBody).toContain("\\usepackage{amsmath}");
      expect(parsed.optimizedBody).toContain("45\\%");
      expect(parsed.atsObservations).toEqual(["Added metrics"]);

      expect(() =>
        parseOptimizerJsonResponse('{"optimizedBody": "truncated...', "MAX_TOKENS")
      ).toThrow(/MAX_TOKENS/i);
    });

    it("GeminiService forwards responseMimeType and responseJsonSchema when provided", async () => {
      const mockGenerateContent = vi.fn().mockResolvedValue({
        text: JSON.stringify({
          optimizedBody: "\\section{Experience}\\nEngineered APIs.",
          bulletDiff: [],
          atsObservations: ["Aligned keywords"],
        }),
        candidates: [{ finishReason: "STOP" }],
      });

      const svc = new GeminiService({
        apiKey: "mock-key-12345",
        model: "gemini-3.5-flash-lite",
        client: {
          models: { generateContent: mockGenerateContent },
        } as unknown as import("@google/genai").GoogleGenAI,
      });

      const schema = {
        type: "object",
        properties: { optimizedBody: { type: "string" } },
        required: ["optimizedBody"],
      };

      const res = await svc.generateContent({
        prompt: "Optimize resume body",
        maxOutputTokens: 16_384,
        responseMimeType: "application/json",
        responseJsonSchema: schema,
      });

      expect(res.model).toBe("gemini-3.5-flash-lite");
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      const callArg = mockGenerateContent.mock.calls[0]![0] as {
        config: Record<string, unknown>;
      };
      expect(callArg.config.responseMimeType).toBe("application/json");
      expect(callArg.config.responseJsonSchema).toEqual(schema);
      expect(callArg.config.maxOutputTokens).toBe(16_384);
    });

    it("MASTER_OPTIMIZER_SYSTEM_INSTRUCTION and buildMasterOptimizerPrompt enforce format/word locks and pass schema bounds", () => {
      expect(MASTER_OPTIMIZER_SYSTEM_INSTRUCTION.length).toBeLessThanOrEqual(4_000);
      expect(MASTER_OPTIMIZER_SYSTEM_INSTRUCTION).toContain("ZERO FORMAT OR STRUCTURE CHANGES");
      expect(MASTER_OPTIMIZER_SYSTEM_INSTRUCTION).toContain("STRICT WORD & LINE COUNT LOCK");
      expect(MASTER_OPTIMIZER_SYSTEM_INSTRUCTION).toContain("NEVER emit bracketed placeholders");
      expect(MASTER_OPTIMIZER_SYSTEM_INSTRUCTION).toContain("NEVER invent");

      const sampleBody = `
        \\section{Experience}
        \\resumeItem{Built Java backend services handling 10k+ requests/day with 99.9\\% uptime.}
        \\section{Skills}
        Java, SQL, REST APIs
      `;
      const visibleWords = countVisibleBodyWords(sampleBody);
      expect(visibleWords).toBeGreaterThanOrEqual(12);
      expect(visibleWords).toBeLessThanOrEqual(18);

      const baselineAts = calculateAtsScore({
        resumeText: sampleBody,
        jdText: "Looking for Java, Spring Boot, Microservices, PostgreSQL engineer.",
        isAfterOptimization: false,
      });

      const userPrompt = buildMasterOptimizerPrompt({
        companyName: "Stripe",
        targetRole: "Java Backend Engineer",
        rawJdText: "Looking for Java, Spring Boot, Microservices, PostgreSQL engineer.",
        body: sampleBody,
        baselineAts,
      });

      expect(userPrompt).toContain("STRICT WORD-COUNT & SLOT LOCK:");
      expect(userPrompt).toContain(`Original visible body word count: ${visibleWords} words`);
      expect(userPrompt).toContain("Missing JD Keywords to weave in where truthful:");

      const parsed = aiGenerateOptionsSchema.safeParse({
        prompt: userPrompt,
        systemInstruction: MASTER_OPTIMIZER_SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
      });
      expect(parsed.success).toBe(true);
    });
  });
});
