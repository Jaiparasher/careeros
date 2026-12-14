import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
  getRequestUser: vi.fn(async () => ({
    supabase: mockSupabase,
    user: mockUser,
  })),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import {
  DSA_PROBLEM_SPECS_CATALOG,
  getInternalSpecBySlug,
  resolveBuiltInPublicSpec,
  listJavaBackendSpecs,
} from "@/features/dsa/specs-catalog";
import { SUPPORTED_CODE_LANGUAGES, toPublicProblemSpec } from "@/features/dsa/specs-types";
import { seedJavaBackendProblems, resolveQuestionPublicSpec } from "@/features/dsa/specs-service";
import { computeDSAPracticeAnalytics } from "@/features/dsa/analytics";
import { toggleBookmarkAction } from "@/features/dsa/actions";
import { getQuestions } from "@/features/dsa/service";

describe("Phase 1: DSA Practice Catalog, Bookmarks, Hints, Editorials & Streaks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = { id: "11111111-1111-4111-8111-111111111111", email: "dev@careeros.local" };
    mockSupabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: mockUser } })) },
    };
  });

  it("validates migration 0019 SQL via PostgreSQL AST (pglast) and enforces RLS policies", () => {
    const sqlPath = path.resolve(
      process.cwd(),
      "supabase/migrations/0019_dsa_practice_specs_and_bookmarks.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf-8");

    const out = execFileSync(
      "python",
      [
        "-c",
        `import pglast; stmts = pglast.parse_sql(open(r'${sqlPath.replace(/'/g, "\\'")}', encoding='utf-8').read()); print(len(stmts))`,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(Number(out)).toBeGreaterThan(10);
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("dsa_problem_specs_owner_check");
    expect(sql).toContain("is_system = false");
    expect(sql).toContain("(select auth.uid()) = user_id");
    expect(sql).toContain("add column if not exists is_bookmarked");
  });

  it("provides 20+ original specifications with all 4 languages and strips hidden tests from public projections", () => {
    expect(DSA_PROBLEM_SPECS_CATALOG.length).toBeGreaterThanOrEqual(20);
    const seenSlugs = new Set<string>();

    for (const spec of DSA_PROBLEM_SPECS_CATALOG) {
      expect(seenSlugs.has(spec.slug)).toBe(false);
      seenSlugs.add(spec.slug);
      expect(spec.hints.length).toBeGreaterThanOrEqual(3);
      expect(spec.sampleTests.length).toBeGreaterThanOrEqual(1);
      expect(spec.hiddenTests.length).toBeGreaterThanOrEqual(1);

      for (const lang of SUPPORTED_CODE_LANGUAGES) {
        expect(spec.starterCode[lang].trim().length).toBeGreaterThan(10);
        expect(spec.driverCode[lang].trim().length).toBeGreaterThan(10);
      }

      const pub = toPublicProblemSpec(spec) as unknown as Record<string, unknown>;
      expect(pub.hiddenTests).toBeUndefined();
    }

    const twoSum = resolveBuiltInPublicSpec({
      url: "https://leetcode.com/problems/two-sum/",
      title: "Two Sum",
    });
    expect(twoSum?.slug).toBe("two-sum");
    expect(listJavaBackendSpecs().length).toBe(4);
    expect(getInternalSpecBySlug("rate-limiter-sliding-window")?.hiddenTests.length).toBeGreaterThan(0);
  });

  it("computes deterministic streaks, accuracy, and weak patterns without fabricated metrics", () => {
    const emptyAnalytics = computeDSAPracticeAnalytics([], [], "2026-12-14");
    expect(emptyAnalytics.independentAccuracyPercent).toBeNull();
    expect(emptyAnalytics.currentStreakDays).toBe(0);
    expect(emptyAnalytics.longestStreakDays).toBe(0);

    const populated = computeDSAPracticeAnalytics(
      [
        {
          status: "solved",
          patterns: ["Array", "Hash Table"],
          is_bookmarked: true,
          external_problem_slug: "two-sum",
          url: "https://leetcode.com/problems/two-sum/",
          title: "Two Sum",
        },
        {
          status: "needs_revision",
          patterns: ["Graph"],
          is_bookmarked: false,
          external_problem_slug: "course-schedule",
          url: null,
          title: "Course Schedule",
        },
      ],
      [
        { outcome: "solved_independently", attempted_at: "2026-12-10T09:00:00Z" },
        { outcome: "solved_with_hint", attempted_at: "2026-12-12T09:00:00Z" },
        { outcome: "unable_to_solve", attempted_at: "2026-12-13T10:00:00Z" },
        { outcome: "solved_independently", attempted_at: "2026-12-14T11:00:00Z" },
      ],
      "2026-12-14"
    );

    expect(populated.independentAccuracyPercent).toBe(50); // 2 of 4 graded
    expect(populated.currentStreakDays).toBe(3); // Dec 12, 13, 14
    expect(populated.longestStreakDays).toBe(3);
    expect(populated.bookmarkedCount).toBe(1);
    expect(populated.specsAvailableCount).toBe(2);
    expect(populated.weakPatterns[0]?.pattern).toBe("Graph");
  });

  it("validates UUIDs, authentication, and ownership in toggleBookmarkAction", async () => {
    const invalidRes = await toggleBookmarkAction("not-a-uuid", true);
    expect(invalidRes.success).toBe(false);

    mockUser = null;
    const unauthRes = await toggleBookmarkAction("22222222-2222-4222-8222-222222222222", true);
    expect(unauthRes.success).toBe(false);
    expect(unauthRes.success === false ? unauthRes.error : "").toContain("Authentication");

    mockUser = { id: "11111111-1111-4111-8111-111111111111", email: "dev@careeros.local" };
    const eqCalls: Array<[string, unknown]> = [];
    mockSupabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: mockUser } })) },
      from: vi.fn(() => ({
        update: vi.fn(() => {
          const chain = {
            eq: vi.fn((col: string, val: unknown) => {
              eqCalls.push([col, val]);
              return chain;
            }),
            then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
          };
          return chain;
        }),
      })),
    };

    const okRes = await toggleBookmarkAction("22222222-2222-4222-8222-222222222222", true);
    expect(okRes).toEqual({ success: true, data: { is_bookmarked: true } });
    expect(eqCalls).toContainEqual(["id", "22222222-2222-4222-8222-222222222222"]);
    expect(eqCalls).toContainEqual(["user_id", "11111111-1111-4111-8111-111111111111"]);
  });

  it("seeds Java Backend problems idempotently without duplicating on repeat sync", async () => {
    const insertedRows: Array<Record<string, unknown>> = [];
    const existingRows = [
      {
        id: "existing-rate-limiter",
        external_problem_slug: "rate-limiter-sliding-window",
        status: "solved",
        collection_tags: ["java-backend"],
      },
    ];

    mockSupabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            is: vi.fn(async () => ({ data: existingRows, error: null })),
          })),
        })),
        insert: vi.fn(async (row: Record<string, unknown>) => {
          insertedRows.push(row);
          existingRows.push({
            id: `inserted-${insertedRows.length}`,
            external_problem_slug: String(row.external_problem_slug),
            status: "not_started",
            collection_tags: (row.collection_tags as string[]) ?? [],
          });
          return { error: null };
        }),
      })),
    };

    const first = await seedJavaBackendProblems(
      mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      "user-1"
    );
    expect(first.inserted).toBe(3);
    expect(first.skipped).toBe(1);
    expect(first.errors).toHaveLength(0);

    const second = await seedJavaBackendProblems(
      mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      "user-1"
    );
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(4);
  });

  it("applies bookmarkedOnly and java-backend collection filters in getQuestions", async () => {
    const filters: Array<string> = [];
    mockSupabase = {
      from: vi.fn(() => {
        const chain: Record<string, unknown> = {
          select: vi.fn(() => chain),
          eq: vi.fn((col: string, val: unknown) => {
            filters.push(`eq:${col}=${String(val)}`);
            return chain;
          }),
          is: vi.fn(() => chain),
          contains: vi.fn((col: string, val: unknown[]) => {
            filters.push(`contains:${col}=${val.join(",")}`);
            return chain;
          }),
          ilike: vi.fn(() => chain),
          order: vi.fn(() => chain),
          range: vi.fn(() => chain),
          then: (resolve: (v: { data: unknown[]; error: null; count: number }) => void) =>
            resolve({ data: [], error: null, count: 0 }),
        };
        return chain;
      }),
    };

    await getQuestions(
      mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      "user-1",
      { collection: "java-backend", bookmarkedOnly: true }
    );

    expect(filters).toContain("contains:collection_tags=java-backend");
    expect(filters).toContain("eq:is_bookmarked=true");
  });

  it("renders ProblemSpecPanels with hidden hints & spoiler-guarded editorial cleanly", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { ProblemSpecPanels } = await import(
      "@/app/(app)/dsa/[id]/components/problem-spec-panels"
    );

    const spec = await resolveQuestionPublicSpec(
      {} as import("@supabase/supabase-js").SupabaseClient,
      {
        spec_id: null,
        external_problem_slug: "two-sum",
        url: "https://leetcode.com/problems/two-sum/",
        title: "Two Sum",
      }
    );

    expect(spec).not.toBeNull();
    const html = renderToStaticMarkup(
      React.createElement(ProblemSpecPanels, { spec, externalUrl: "https://leetcode.com/problems/two-sum/" })
    );
    expect(html).toContain("Description");
    expect(html).toContain("Hints (3)");
    expect(html).toContain("Editorial");
    expect(html).toContain("nums[0] + nums[1] = 2 + 7 = 9.");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(ProblemSpecPanels, { spec: null, externalUrl: null })
    );
    expect(emptyHtml).toContain("metadata and attempt history only");
  });
});
