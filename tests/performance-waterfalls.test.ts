import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDSAStats, getDueRevisions, getQuestion } from "@/features/dsa/service";
import { getProjectsSummaryStats } from "@/features/projects/service";
import { getTodayDashboardData } from "@/features/dashboard/today-service";
import { clearCachedProjectJwks, verifySessionUser } from "@/lib/supabase/auth-verify";
import nextConfig from "../next.config";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Performance & Waterfall Optimizations", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("@/components/layout/sidebar");
    vi.doUnmock("@/components/layout/header");
    vi.doUnmock("@/features/interview/service");
    vi.doUnmock("@/features/projects/service");
    vi.doUnmock("next/navigation");
    vi.doUnmock("next/link");
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("renders AppRouteLoading skeleton cleanly with status accessibility attributes", async () => {
    const { default: AppRouteLoading } = await import("@/app/(app)/loading");
    const html = renderToStaticMarkup(AppRouteLoading());

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading page content"');
    expect(html).toContain("Loading...");
  });

  it("streams Header profile lookup in AppLayout without blocking children", async () => {
    vi.resetModules();
    const React = await import("react");
    const profileDeferred = createDeferred<{ display_name: string } | null>();

    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`);
      }),
    }));
    vi.doMock("@/components/layout/sidebar", () => ({
      Sidebar: ({ className }: { className?: string }) =>
        React.createElement("aside", { className }, "SidebarMock"),
    }));
    vi.doMock("@/components/layout/header", () => ({
      Header: ({
        userEmail,
        displayName,
      }: {
        userEmail?: string;
        displayName?: string;
      }) =>
        React.createElement(
          "header",
          null,
          `Header:${displayName ?? userEmail ?? "anon"}`
        ),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: {},
        user: { id: "user-1", email: "dev@example.com" },
        error: null,
      })),
      getRequestProfile: vi.fn(() => profileDeferred.promise),
    }));

    const { default: AppLayout } = await import("@/app/(app)/layout");

    // AppLayout must resolve before getRequestProfile resolves (profile fetch streams inside Suspense)
    const layoutElement = await AppLayout({
      children: React.createElement("div", null, "ChildWorkspaceContent"),
    });

    const html = renderToStaticMarkup(layoutElement);
    expect(html).toContain("ChildWorkspaceContent");
    expect(html).toContain("Header:dev@example.com");

    // Clean up unresolved promise
    profileDeferred.resolve({ display_name: "Dhruv" });
  });

  it("executes getDSAStats queries concurrently and computes accurate counts", async () => {
    const questionsDeferred = createDeferred<{
      data: Array<{ status: string; collection_tags: string[] }>;
      error: null;
    }>();
    const tablesCalled: string[] = [];
    let resolvedRevisionsBeforeQuestionsDone = false;

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        tablesCalled.push(table);
        if (table === "dsa_questions") {
          return {
            select: () => ({
              eq: () => ({
                is: () => questionsDeferred.promise,
              }),
            }),
          };
        }
        if (table === "revision_schedules") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  lt: async () => {
                    resolvedRevisionsBeforeQuestionsDone = true;
                    return { count: 2, error: null };
                  },
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as unknown as Parameters<typeof getDSAStats>[0];

    const statsPromise = getDSAStats(fakeSupabase, "user-1");

    // Allow microtasks to execute so both queries are fired concurrently
    await Promise.resolve();
    await Promise.resolve();

    expect(tablesCalled).toEqual(["dsa_questions", "revision_schedules"]);
    expect(resolvedRevisionsBeforeQuestionsDone).toBe(true);

    questionsDeferred.resolve({
      data: [
        { status: "solved", collection_tags: ["grind75"] },
        { status: "needs_revision", collection_tags: ["grind75"] },
        { status: "attempted", collection_tags: [] },
      ],
      error: null,
    });

    const stats = await statsPromise;
    expect(stats).toEqual({
      total: 3,
      not_started: 0,
      attempted: 1,
      solved: 1,
      needs_revision: 1,
      grind75_linked: 2,
      grind75_solved: 1,
      overdue_revisions: 2,
    });
  });

  it("executes getProjectsSummaryStats queries concurrently and survives missing project_bugs table", async () => {
    const projectsDeferred = createDeferred<{
      data: Array<{ status: string }>;
      error: null;
    }>();
    const tablesCalled: string[] = [];

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        tablesCalled.push(table);
        if (table === "projects") {
          return {
            select: () => ({
              eq: () => projectsDeferred.promise,
            }),
          };
        }
        if (table === "project_features") {
          return {
            select: () => ({
              eq: async () => ({
                data: [{ status: "implemented" }, { status: "planned" }],
                error: null,
              }),
            }),
          };
        }
        if (table === "project_bugs") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => {
                  throw new Error("relation project_bugs does not exist");
                },
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as unknown as Parameters<typeof getProjectsSummaryStats>[0];

    const statsPromise = getProjectsSummaryStats(fakeSupabase, "user-1");
    await Promise.resolve();

    expect(tablesCalled).toEqual(["projects", "project_features", "project_bugs"]);

    projectsDeferred.resolve({
      data: [{ status: "in_progress" }, { status: "completed" }],
      error: null,
    });

    const stats = await statsPromise;
    expect(stats).toEqual({
      total: 2,
      in_progress: 1,
      completed: 1,
      planned: 0,
      totalFeatures: 2,
      activeBugs: 0,
    });
  });

  it("skips seedQuestionBankIfEmpty when bank already has questions, but seeds when empty", async () => {
    vi.resetModules();
    const React = await import("react");

    const seedSpy = vi.fn(async () => ({ inserted: 5, skipped: 0 }));
    const getStatsSpy = vi
      .fn()
      .mockResolvedValueOnce({
        total: 120,
        answered: 10,
        strong: 5,
        needsRevision: 2,
        categoryStats: [],
      })
      .mockResolvedValueOnce({
        total: 0,
        answered: 0,
        strong: 0,
        needsRevision: 0,
        categoryStats: [],
      })
      .mockResolvedValueOnce({
        total: 5,
        answered: 0,
        strong: 0,
        needsRevision: 0,
        categoryStats: [],
      });
    const getQuestionsSpy = vi.fn(async () => ({
      questions: [],
      totalCount: 0,
    }));

    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((u: string) => {
        throw new Error(`REDIRECT:${u}`);
      }),
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
      useSearchParams: vi.fn(() => new URLSearchParams()),
      usePathname: vi.fn(() => "/interview-questions"),
    }));
    vi.doMock("next/link", () => ({
      default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
        React.createElement("a", { href, ...rest }, children),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: {},
        user: { id: "user-1" },
        error: null,
      })),
    }));
    vi.doMock("@/features/interview/service", () => ({
      seedQuestionBankIfEmpty: seedSpy,
      getQuestionBankStats: getStatsSpy,
      getQuestions: getQuestionsSpy,
    }));

    const { default: InterviewQuestionsPage } = await import(
      "@/app/(app)/interview-questions/page"
    );

    // Case 1: existing questions -> never calls seedQuestionBankIfEmpty
    renderToStaticMarkup(
      await InterviewQuestionsPage({ searchParams: Promise.resolve({}) })
    );
    expect(seedSpy).not.toHaveBeenCalled();
    expect(getStatsSpy).toHaveBeenCalledTimes(1);

    // Case 2: empty bank -> calls seedQuestionBankIfEmpty and re-fetches stats/questions
    renderToStaticMarkup(
      await InterviewQuestionsPage({ searchParams: Promise.resolve({}) })
    );
    expect(seedSpy).toHaveBeenCalledTimes(1);
    expect(getStatsSpy).toHaveBeenCalledTimes(3);
  });

  it("skips seedLovableProjectIfEmpty when projects exist, but seeds cleanly when unfiltered bank is empty", async () => {
    vi.resetModules();
    const React = await import("react");

    const seedSpy = vi.fn(async () => ({ seeded: true, projectId: "p-new" }));
    const getProjectsSpy = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: "p-1",
          user_id: "user-1",
          name: "CareerOS",
          project_type: "Web Application",
          summary: "Summary",
          status: "in_progress",
          repository_url: null,
          demo_url: null,
          technologies: ["Java"],
          objectives: [],
          key_achievements: [],
          architecture_details: {},
          interview_prep: {},
          architecture_notes: null,
          challenges: null,
          interview_story_notes: null,
          started_on: null,
          last_updated_on: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: "p-new",
          user_id: "user-1",
          name: "Lovable",
          project_type: "Web Application",
          summary: "Starter project",
          status: "in_progress",
          repository_url: null,
          demo_url: null,
          technologies: [],
          objectives: [],
          key_achievements: [],
          architecture_details: {},
          interview_prep: {},
          architecture_notes: null,
          challenges: null,
          interview_story_notes: null,
          started_on: null,
          last_updated_on: null,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ]);
    const getStatsSpy = vi
      .fn()
      .mockResolvedValueOnce({
        total: 1,
        in_progress: 1,
        completed: 0,
        planned: 0,
        totalFeatures: 0,
        activeBugs: 0,
      })
      .mockResolvedValueOnce({
        total: 0,
        in_progress: 0,
        completed: 0,
        planned: 0,
        totalFeatures: 0,
        activeBugs: 0,
      })
      .mockResolvedValueOnce({
        total: 1,
        in_progress: 1,
        completed: 0,
        planned: 0,
        totalFeatures: 0,
        activeBugs: 0,
      });

    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((u: string) => {
        throw new Error(`REDIRECT:${u}`);
      }),
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
      useSearchParams: vi.fn(() => new URLSearchParams()),
    }));
    vi.doMock("next/link", () => ({
      default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
        React.createElement("a", { href, ...rest }, children),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: {},
        user: { id: "user-1" },
        error: null,
      })),
    }));
    vi.doMock("@/features/projects/service", () => ({
      seedLovableProjectIfEmpty: seedSpy,
      getProjects: getProjectsSpy,
      getProjectsSummaryStats: getStatsSpy,
    }));

    const { default: ProjectsPage } = await import("@/app/(app)/projects/page");

    // Case 1: existing project -> never calls seedLovableProjectIfEmpty
    renderToStaticMarkup(await ProjectsPage({ searchParams: Promise.resolve({}) }));
    expect(seedSpy).not.toHaveBeenCalled();

    // Case 2: empty projects -> calls seedLovableProjectIfEmpty and refreshes
    const htmlSeeded = renderToStaticMarkup(
      await ProjectsPage({ searchParams: Promise.resolve({}) })
    );
    expect(seedSpy).toHaveBeenCalledTimes(1);
    expect(htmlSeeded).toContain("Lovable");
  });

  it("ensures no (app) page bypasses request-scoped getRequestUser with raw supabase.auth.getUser()", () => {
    const pagesUsingRequestAuth = [
      "src/app/(app)/applications/page.tsx",
      "src/app/(app)/applications/[id]/page.tsx",
      "src/app/(app)/projects/page.tsx",
      "src/app/(app)/projects/[id]/page.tsx",
      "src/app/(app)/resume/page.tsx",
      "src/app/(app)/resume/analysis/[id]/page.tsx",
      "src/app/(app)/resume/optimizer/page.tsx",
      "src/app/(app)/resume/optimizer/[id]/page.tsx",
    ];

    for (const relPath of pagesUsingRequestAuth) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");
      expect(content).toContain("getRequestUser");
      expect(content).not.toContain("supabase.auth.getUser");
    }
  });

  it("verifies config enables Next.js 15 dynamic router cache, lucide icon optimization, and preserves 8mb action limit", () => {
    expect(nextConfig.experimental?.staleTimes?.dynamic).toBeGreaterThanOrEqual(30);
    expect(nextConfig.experimental?.optimizePackageImports).toContain("lucide-react");
    expect(nextConfig.experimental?.serverActions?.bodySizeLimit).toBe("8mb");
  });

  it("verifySessionUser caches public JWKS across calls, self-heals on key rotation error, and falls back when getClaims is absent", async () => {
    clearCachedProjectJwks();
    const realFetch = globalThis.fetch;
    const jwk1 = { kty: "EC", crv: "P-256", kid: "kid-1", x: "x1", y: "y1" };
    const jwk2 = { kty: "EC", crv: "P-256", kid: "kid-2", x: "x2", y: "y2" };
    let fetchCalls = 0;

    globalThis.fetch = vi.fn(async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ keys: [fetchCalls === 1 ? jwk1 : jwk2] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const getClaimsSpy = vi
        .fn()
        .mockResolvedValueOnce({
          data: {
            claims: {
              sub: "user-jwks-1",
              email: "dev@careeros.local",
              role: "authenticated",
              aud: "authenticated",
              app_metadata: { provider: "email" },
              user_metadata: { name: "Dhruv" },
            },
          },
          error: null,
        })
        .mockResolvedValueOnce({
          data: {
            claims: {
              sub: "user-jwks-1",
              email: "dev@careeros.local",
            },
          },
          error: null,
        })
        .mockResolvedValueOnce({
          data: null,
          error: { message: "Invalid JWT signature" },
        })
        .mockResolvedValueOnce({
          data: {
            claims: {
              sub: "user-jwks-2",
              email: "rotated@careeros.local",
            },
          },
          error: null,
        });

      const fakeSupabase = {
        auth: {
          getClaims: getClaimsSpy,
        },
      } as unknown as Parameters<typeof verifySessionUser>[0];

      // Call 1 + Call 2 share the cached JWKS (fetch called once)
      const r1 = await verifySessionUser(fakeSupabase);
      const r2 = await verifySessionUser(fakeSupabase);
      expect(r1.user?.id).toBe("user-jwks-1");
      expect(r1.user?.email).toBe("dev@careeros.local");
      expect(r2.user?.id).toBe("user-jwks-1");
      expect(fetchCalls).toBe(1);
      expect(getClaimsSpy).toHaveBeenNthCalledWith(1, undefined, { jwks: { keys: [jwk1] } });
      expect(getClaimsSpy).toHaveBeenNthCalledWith(2, undefined, { jwks: { keys: [jwk1] } });

      // Call 3 fails with stale JWKS -> evicts cache, re-fetches JWKS, retries cleanly
      const r3 = await verifySessionUser(fakeSupabase);
      expect(r3.user?.id).toBe("user-jwks-2");
      expect(fetchCalls).toBe(2);
      expect(getClaimsSpy).toHaveBeenLastCalledWith(undefined, { jwks: { keys: [jwk2] } });

      // Fallback when auth client lacks getClaims (e.g. minimal unit-test mocks)
      const legacyClient = {
        auth: {
          getUser: vi.fn(async () => ({
            data: { user: { id: "legacy-u1", email: "legacy@example.com" } },
            error: null,
          })),
        },
      } as unknown as Parameters<typeof verifySessionUser>[0];
      const legacyRes = await verifySessionUser(legacyClient);
      expect(legacyRes.user?.id).toBe("legacy-u1");
    } finally {
      clearCachedProjectJwks();
      globalThis.fetch = realFetch;
    }
  });

  it("getQuestion fires question, attempts, and revisions queries concurrently", async () => {
    const qDeferred = createDeferred<{ data: Record<string, unknown>; error: null }>();
    const tablesCalled: string[] = [];

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        tablesCalled.push(table);
        if (table === "dsa_questions") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: () => qDeferred.promise,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      }),
    } as unknown as Parameters<typeof getQuestion>[0];

    const pending = getQuestion(fakeSupabase, "u1", "q1");
    await Promise.resolve();

    expect(tablesCalled).toEqual(["dsa_questions", "dsa_attempts", "revision_schedules"]);

    qDeferred.resolve({
      data: {
        id: "q1",
        user_id: "u1",
        title: "Two Sum",
        difficulty: "easy",
        status: "solved",
        patterns: [],
        collection_tags: ["grind75"],
      },
      error: null,
    });

    const result = await pending;
    expect(result.question?.id).toBe("q1");
  });

  it("getDueRevisions uses PostgREST embedded question in one round-trip and skips archived rows", async () => {
    const tablesCalled: string[] = [];

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        tablesCalled.push(table);
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                lte: () => ({
                  order: async () => ({
                    data: [
                      {
                        id: "rev-1",
                        user_id: "u1",
                        question_id: "q-live",
                        scheduled_for: "2026-12-10",
                        interval_days: 3,
                        status: "pending",
                        completed_at: null,
                        notes: null,
                        created_at: "2026-12-01T00:00:00Z",
                        updated_at: "2026-12-01T00:00:00Z",
                        question: {
                          id: "q-live",
                          user_id: "u1",
                          title: "Valid Parentheses",
                          difficulty: "easy",
                          status: "needs_revision",
                          patterns: ["Stack"],
                          archived_at: null,
                          collection_tags: ["grind75"],
                          collection_order: 2,
                        },
                      },
                      {
                        id: "rev-2",
                        user_id: "u1",
                        question_id: "q-arch",
                        scheduled_for: "2026-12-10",
                        interval_days: 3,
                        status: "pending",
                        completed_at: null,
                        notes: null,
                        created_at: "2026-12-01T00:00:00Z",
                        updated_at: "2026-12-01T00:00:00Z",
                        question: {
                          id: "q-arch",
                          user_id: "u1",
                          title: "Archived Q",
                          difficulty: "medium",
                          status: "archived",
                          patterns: [],
                          archived_at: "2026-12-05T00:00:00Z",
                          collection_tags: [],
                          collection_order: null,
                        },
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }),
    } as unknown as Parameters<typeof getDueRevisions>[0];

    const due = await getDueRevisions(fakeSupabase, "u1", "2026-12-12");
    expect(tablesCalled).toEqual(["revision_schedules"]);
    expect(due).toHaveLength(1);
    expect(due[0]!.question.title).toBe("Valid Parentheses");
  });

  it("getTodayDashboardData launches Wave 1 queries concurrently while profilePromise is still pending", async () => {
    const profileDeferred = createDeferred<{ daily_available_minutes: number } | null>();
    const wave1Tables: string[] = [];

    const makeChain = (table: string) => {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.select = vi.fn(() => {
        wave1Tables.push(table);
        return chain;
      });
      chain.eq = vi.fn(self);
      chain.is = vi.fn(self);
      chain.not = vi.fn(self);
      chain.order = vi.fn(self);
      chain.limit = vi.fn(self);
      chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
      chain.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
        Promise.resolve({ data: [], error: null }).then(resolve, reject);
      return chain;
    };

    const fakeSupabase = {
      from: vi.fn((table: string) => makeChain(table)),
    } as unknown as Parameters<typeof getTodayDashboardData>[0];

    const dashPromise = getTodayDashboardData(
      fakeSupabase,
      "u1",
      profileDeferred.promise,
      "2026-12-12"
    );

    // All 8 Wave 1 queries fire immediately before profileDeferred resolves
    await Promise.resolve();
    expect(wave1Tables).toHaveLength(8);

    profileDeferred.resolve({ daily_available_minutes: 90 });
    const data = await dashPromise;
    expect(data.allocation.totalMinutes).toBe(90);
  });
});
