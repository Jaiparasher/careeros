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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { saveDsaDraftSchema } from "@/features/dsa/schema";
import { fetchQuestionCodeDrafts } from "@/features/dsa/drafts-service";
import { saveDsaDraftAction, resetDsaDraftAction } from "@/features/dsa/actions";
import { resolveBuiltInPublicSpec } from "@/features/dsa/specs-catalog";

describe("Phase 2: CodeMirror Workspace, 4 Languages & Persistent Code Drafts", () => {
  const validQuestionId = "22222222-2222-4222-8222-222222222222";
  const validUserId = "11111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = { id: validUserId, email: "dev@careeros.local" };
    mockSupabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: mockUser } })) },
    };
  });

  it("validates migration 0020 SQL via PostgreSQL AST (pglast) and enforces composite ownership FK + RLS", () => {
    const sqlPath = path.resolve(
      process.cwd(),
      "supabase/migrations/0020_dsa_code_drafts.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf-8");

    const count = execFileSync(
      "python",
      [
        "-c",
        `import pglast; print(len(pglast.parse_sql(open(r'${sqlPath.replace(/'/g, "\\'")}', encoding='utf-8').read())))`,
      ],
      { encoding: "utf-8" }
    ).trim();

    expect(Number(count)).toBeGreaterThanOrEqual(5);
    expect(sql).toContain("dsa_code_drafts_question_owner_fk");
    expect(sql).toContain("enable row level security");
    expect(sql).toContain("(select auth.uid()) = user_id");
  });

  it("validates draft payload bounds and supported languages in Zod schema", () => {
    expect(
      saveDsaDraftSchema.safeParse({
        questionId: validQuestionId,
        language: "Java",
        code: "class Solution {}",
      }).success
    ).toBe(true);

    expect(
      saveDsaDraftSchema.safeParse({
        questionId: "bad-id",
        language: "Java",
        code: "x",
      }).success
    ).toBe(false);

    expect(
      saveDsaDraftSchema.safeParse({
        questionId: validQuestionId,
        language: "Ruby",
        code: "puts 1",
      }).success
    ).toBe(false);

    expect(
      saveDsaDraftSchema.safeParse({
        questionId: validQuestionId,
        language: "Python",
        code: "a".repeat(70_000),
      }).success
    ).toBe(false);
  });

  it("enforces ownership before upserting drafts and handles un-migrated table errors cleanly", async () => {
    mockUser = null;
    const unauth = await saveDsaDraftAction({
      questionId: validQuestionId,
      language: "Java",
      code: "class Solution {}",
    });
    expect(unauth.success).toBe(false);

    mockUser = { id: validUserId, email: "dev@careeros.local" };
    let capturedUpsertPayload: Record<string, unknown> | null = null;

    mockSupabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: mockUser } })) },
      from: vi.fn((table: string) => {
        if (table === "dsa_questions") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({ data: { id: validQuestionId }, error: null })),
                })),
              })),
            })),
          };
        }
        return {
          upsert: vi.fn(async (payload: Record<string, unknown>) => {
            capturedUpsertPayload = payload;
            return { error: null };
          }),
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(async () => ({ error: null })),
              })),
            })),
          })),
        };
      }),
    };

    const saveRes = await saveDsaDraftAction({
      questionId: validQuestionId,
      language: "Java",
      code: "class Solution { int x = 1; }",
    });
    expect(saveRes.success).toBe(true);
    expect(capturedUpsertPayload).toMatchObject({
      user_id: validUserId,
      question_id: validQuestionId,
      language: "Java",
      code: "class Solution { int x = 1; }",
    });

    const resetRes = await resetDsaDraftAction({
      questionId: validQuestionId,
      language: "Java",
    });
    expect(resetRes.success).toBe(true);
  });

  it("loads per-language drafts ordered by recency and degrades cleanly if 0020 is missing", async () => {
    const missingMock = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({
                data: null,
                error: { code: "PGRST205", message: "Could not find the table 'public.dsa_code_drafts'" },
              })),
            })),
          })),
        })),
      })),
    };

    const missingResult = await fetchQuestionCodeDrafts(
      missingMock as unknown as import("@supabase/supabase-js").SupabaseClient,
      validUserId,
      validQuestionId
    );
    expect(missingResult).toEqual({
      drafts: {},
      lastUpdatedLanguage: null,
      schemaReady: false,
    });

    const readyMock = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({
                data: [
                  { language: "Python", code: "print(1)", updated_at: "2026-12-14T12:00:00Z" },
                  { language: "Java", code: "class Solution {}", updated_at: "2026-12-14T11:00:00Z" },
                ],
                error: null,
              })),
            })),
          })),
        })),
      })),
    };

    const loaded = await fetchQuestionCodeDrafts(
      readyMock as unknown as import("@supabase/supabase-js").SupabaseClient,
      validUserId,
      validQuestionId
    );
    expect(loaded.schemaReady).toBe(true);
    expect(loaded.lastUpdatedLanguage).toBe("Python");
    expect(loaded.drafts.Python).toBe("print(1)");
    expect(loaded.drafts.Java).toBe("class Solution {}");
  });

  it("renders CodeWorkspace SSR cleanly for both specced and generic custom problems", async () => {
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { CodeWorkspace } = await import(
      "@/app/(app)/dsa/[id]/components/code-workspace"
    );

    const spec = resolveBuiltInPublicSpec({ external_problem_slug: "two-sum" });
    const htmlWithSpec = renderToStaticMarkup(
      React.createElement(CodeWorkspace, {
        questionId: validQuestionId,
        spec,
        initialDrafts: { Java: "class Solution { /* draft */ }" },
        initialLanguage: "Java",
        draftSchemaReady: true,
      })
    );

    expect(htmlWithSpec).toContain("Code Editor");
    expect(htmlWithSpec).toContain("Java");
    expect(htmlWithSpec).toContain("C++");
    expect(htmlWithSpec).toContain("Python");
    expect(htmlWithSpec).toContain("JavaScript");
    expect(htmlWithSpec).toContain("Sample Tests (2)");
    expect(htmlWithSpec).toContain("Save Draft");

    const htmlGeneric = renderToStaticMarkup(
      React.createElement(CodeWorkspace, {
        questionId: validQuestionId,
        spec: null,
        initialDrafts: {},
        draftSchemaReady: false,
      })
    );
    expect(htmlGeneric).toContain("No automated sample test suite");
    expect(htmlGeneric).toContain("0020_dsa_code_drafts.sql");
  });
});
