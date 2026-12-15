import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

let mockUser: { id: string; email: string } | null = null;
const mockSupabase: Record<string, unknown> = {};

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

import { buildExecutionSource } from "@/features/dsa/harness-builder";
import { DockerDsaRunnerAdapter, MockDsaRunnerAdapter } from "@/features/dsa/runner-adapter";
import {
  executeAndGradeDsaCode,
  fetchQuestionSubmissions,
} from "@/features/dsa/submission-service";
import { InMemoryRateLimiter } from "@/features/ai/rate-limiter";
import { getInternalSpecBySlug, resolveBuiltInPublicSpec } from "@/features/dsa/specs-catalog";

const require = createRequire(import.meta.url);
const workerMod = require("../docker/dsa-runner-worker/server.js") as {
  verifySecret: (reqSecret: string, configuredSecret: string) => boolean;
  validateExecuteRequest: (body: unknown) => { valid: boolean; error?: string };
  normalizeOutput: (text: string) => string;
};

describe("Phase 3: Isolated Multi-Language Sandbox, Hidden Test Protection & Submissions", () => {
  const validUserId = "11111111-1111-4111-8111-111111111111";
  const validQuestionId = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = { id: validUserId, email: "dev@careeros.local" };
  });

  it("validates migration 0021 SQL via PostgreSQL AST (pglast) and protects hidden tests via zero client SELECT RLS", () => {
    const sqlPath = path.resolve(
      process.cwd(),
      "supabase/migrations/0021_dsa_hidden_tests_and_submissions.sql"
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

    expect(Number(count)).toBeGreaterThanOrEqual(8);
    expect(sql).toContain("alter table public.dsa_problem_hidden_tests enable row level security");
    expect(sql).toContain("alter table public.dsa_problem_hidden_tests force row level security");
    expect(sql).toContain("is_system = false");
    expect(sql).toContain("dsa_submissions_question_owner_fk");
    expect(sql).toContain("(select auth.uid()) = user_id");
  });

  it("hoists Java imports and normalizes public class Solution without duplicate compilation unit errors", () => {
    const mergedJava = buildExecutionSource(
      "Java",
      `package foo.bar;
import java.util.*;
public class Solution {
  public int[] twoSum(int[] a, int t) { return new int[]{0,1}; }
}`,
      `import java.io.*;
import java.util.*;
public class Main {
  public static void main(String[] args) {}
}`
    );

    expect(mergedJava).not.toContain("package foo.bar;");
    expect(mergedJava.match(/import java\.util\.\*;/g)?.length).toBe(1);
    const firstClassIdx = mergedJava.indexOf("class Solution");
    const lastImportIdx = mergedJava.lastIndexOf("import ");
    expect(lastImportIdx).toBeLessThan(firstClassIdx);
    expect(mergedJava).toContain("public class Main");
    expect(mergedJava).not.toContain("public class Solution");

    const mergedCpp = buildExecutionSource(
      "C++",
      `#include <vector>\nusing namespace std;\nclass Solution {};`,
      `#include <iostream>\n#include <vector>\nint main() { return 0; }`
    );
    expect(mergedCpp.match(/#include <vector>/g)?.length).toBe(1);
    expect(mergedCpp.match(/using namespace std;/g)?.length).toBe(1);
  });

  it("enforces worker payload validation and constant-time secret verification", () => {
    expect(workerMod.verifySecret("secret-1234567890", "secret-1234567890")).toBe(true);
    expect(workerMod.verifySecret("secret-1234567891", "secret-1234567890")).toBe(false);
    expect(workerMod.verifySecret("short", "secret-1234567890")).toBe(false);

    expect(
      workerMod.validateExecuteRequest({
        language: "Java",
        sourceCode: "class Main {}\0",
        testCases: [{ orderIndex: 0, inputText: "", expectedOutput: "" }],
      }).valid
    ).toBe(false);

    expect(
      workerMod.validateExecuteRequest({
        language: "Rust",
        sourceCode: "fn main() {}",
        testCases: [{ orderIndex: 0, inputText: "", expectedOutput: "" }],
      }).valid
    ).toBe(false);
  });

  it("fails closed when runner worker config is missing and prevents unowned question execution", async () => {
    const adapter = new DockerDsaRunnerAdapter({ workerUrl: "", workerSecret: "" });
    expect(adapter.preflight().configured).toBe(false);

    const failRes = await executeAndGradeDsaCode({
      supabase: {} as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "class Solution {}",
      mode: "run",
      runner: adapter,
    });
    expect(failRes.success).toBe(false);

    // Non-owned question returns not found before calling runner.execute
    const spyExecute = vi.fn();
    const mockRunner = new MockDsaRunnerAdapter((opts) => {
      spyExecute(opts);
      return {
        success: true,
        verdict: "accepted",
        passedCount: 1,
        totalCount: 1,
        runtimeMs: 10,
        stderrExcerpt: null,
        failedCaseIndex: null,
        results: [],
      };
    });

    const notOwnedDb = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
        })),
      })),
    };

    const notOwnedRes = await executeAndGradeDsaCode({
      supabase: notOwnedDb as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "class Solution {}",
      mode: "submit",
      runner: mockRunner,
    });
    expect(notOwnedRes.success).toBe(false);
    expect(spyExecute).not.toHaveBeenCalled();
  });

  it("grades submit with hidden tests redacted, records submission + attempt + spaced revision", async () => {
    const insertedAttempts: Array<Record<string, unknown>> = [];
    const insertedRevisions: Array<Record<string, unknown>> = [];
    const insertedSubmissions: Array<Record<string, unknown>> = [];
    let runnerCaptureRedact: boolean | undefined;
    let runnerCaptureCount = 0;

    const db = {
      from: vi.fn((table: string) => {
        if (table === "dsa_questions") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({
                    data: {
                      id: validQuestionId,
                      user_id: validUserId,
                      title: "Two Sum",
                      url: "https://leetcode.com/problems/two-sum/",
                      external_problem_slug: "two-sum",
                      spec_id: null,
                      status: "not_started",
                    },
                    error: null,
                  })),
                })),
              })),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(async () => ({ error: null })),
              })),
            })),
          };
        }
        if (table === "dsa_attempts") {
          return {
            insert: vi.fn((row: Record<string, unknown>) => {
              insertedAttempts.push(row);
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: { id: "attempt-1" }, error: null })),
                })),
              };
            }),
          };
        }
        if (table === "revision_schedules") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
                  })),
                })),
              })),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(async () => ({ error: null })),
                })),
              })),
            })),
            insert: vi.fn(async (row: Record<string, unknown>) => {
              insertedRevisions.push(row);
              return { error: null };
            }),
          };
        }
        if (table === "dsa_submissions") {
          return {
            insert: vi.fn((row: Record<string, unknown>) => {
              insertedSubmissions.push(row);
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: { id: "sub-1" }, error: null })),
                })),
              };
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    };

    const twoSumSpec = getInternalSpecBySlug("two-sum")!;
    const expectedTotalCases = twoSumSpec.sampleTests.length + twoSumSpec.hiddenTests.length;

    const runner = new MockDsaRunnerAdapter((opts) => {
      runnerCaptureRedact = opts.redactOutputs;
      runnerCaptureCount = opts.testCases.length;
      return {
        success: true,
        verdict: "accepted",
        passedCount: opts.testCases.length,
        totalCount: opts.testCases.length,
        runtimeMs: 18,
        stderrExcerpt: null,
        failedCaseIndex: null,
        results: [],
      };
    });

    const submitRes = await executeAndGradeDsaCode({
      supabase: db as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: twoSumSpec.starterCode.Java,
      mode: "submit",
      hintUsed: true,
      runner,
      rateLimiter: new InMemoryRateLimiter({ defaultWindowMs: 60_000, defaultLimit: 10 }),
    });

    expect(submitRes.success).toBe(true);
    if (!submitRes.success) return;

    // Hidden tests MUST be run server-side with redactOutputs: true and NEVER returned in caseResults
    expect(runnerCaptureRedact).toBe(true);
    expect(runnerCaptureCount).toBe(expectedTotalCases);
    expect(submitRes.data.caseResults).toEqual([]);
    expect(submitRes.data.passedCount).toBe(expectedTotalCases);

    // Hint-assisted solve schedules 1-day interval and records outcome accurately
    expect(insertedAttempts).toHaveLength(1);
    expect(insertedAttempts[0]?.outcome).toBe("solved_with_hint");
    expect(insertedRevisions).toHaveLength(1);
    expect(insertedRevisions[0]?.interval_days).toBe(1);
    expect(insertedSubmissions).toHaveLength(1);
    expect(insertedSubmissions[0]?.submission_type).toBe("submit");
  });

  it("enforces execution rate limits cleanly and renders updated Phase 3 workspace controls", async () => {
    const tightLimiter = new InMemoryRateLimiter({ defaultWindowMs: 60_000, defaultLimit: 1 });
    const first = await executeAndGradeDsaCode({
      supabase: {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: null, error: null })),
              })),
            })),
          })),
        })),
      } as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Python",
      userCode: "print(1)",
      mode: "run",
      runner: new MockDsaRunnerAdapter(),
      rateLimiter: tightLimiter,
    });
    expect(first.success).toBe(false);

    const blocked = await executeAndGradeDsaCode({
      supabase: {} as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Python",
      userCode: "print(1)",
      mode: "run",
      runner: new MockDsaRunnerAdapter(),
      rateLimiter: tightLimiter,
    });
    expect(blocked.success).toBe(false);
    expect(blocked.success === false ? blocked.error : "").toContain("rate limit");

    const subMissing = await fetchQuestionSubmissions(
      {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                order: vi.fn(() => ({
                  limit: vi.fn(async () => ({
                    data: null,
                    error: { code: "PGRST205", message: "missing dsa_submissions" },
                  })),
                })),
              })),
            })),
          })),
        })),
      } as unknown as import("@supabase/supabase-js").SupabaseClient,
      validUserId,
      validQuestionId
    );
    expect(subMissing).toEqual({ submissions: [], schemaReady: false });

    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { CodeWorkspace } = await import(
      "@/app/(app)/dsa/[id]/components/code-workspace"
    );
    const html = renderToStaticMarkup(
      React.createElement(CodeWorkspace, {
        questionId: validQuestionId,
        spec: resolveBuiltInPublicSpec({ external_problem_slug: "two-sum" }),
        initialDrafts: {},
        runnerConfigured: true,
        initialSubmissions: [],
      })
    );
    expect(html).toContain("Run Samples");
    expect(html).toContain("Run Custom");
    expect(html).toContain("Submit");
    expect(html).toContain("Submissions (0)");
  });

  it("normalizes shared secrets cleanly, resolves env dynamically, and surfaces 401 auth errors accurately", async () => {
    expect(workerMod.verifySecret("  secret-1234567890\r\n", "secret-1234567890")).toBe(true);
    expect(workerMod.verifySecret("secret-1234567890", "  secret-1234567890 \r")).toBe(true);
    expect(workerMod.verifySecret("", "")).toBe(false);
    expect(workerMod.verifySecret(undefined as unknown as string, "secret-1234567890")).toBe(false);

    const prevUrl = process.env.DSA_RUNNER_WORKER_URL;
    const prevSecret = process.env.DSA_RUNNER_SECRET;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    try {
      process.env.DSA_RUNNER_WORKER_URL = "http://127.0.0.1:8090/";
      process.env.DSA_RUNNER_SECRET = "test-shared-secret-value-123456";

      // Explicit empty override must not silently inherit process.env
      const disabledAdapter = new DockerDsaRunnerAdapter({ workerUrl: "", workerSecret: "" });
      expect(disabledAdapter.preflight().configured).toBe(false);

      // Too-short secret must fail closed
      const shortAdapter = new DockerDsaRunnerAdapter({
        workerUrl: "http://127.0.0.1:8090",
        workerSecret: "too-short",
      });
      expect(shortAdapter.preflight().configured).toBe(false);

      // Default adapter created without explicit args resolves updated env dynamically
      const dynamicAdapter = new DockerDsaRunnerAdapter();
      expect(dynamicAdapter.preflight().configured).toBe(true);

      process.env.DSA_RUNNER_SECRET = "  updated-shared-secret-value-999999  ";
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: "Unauthorized runner request." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      );

      const authFailRes = await dynamicAdapter.execute({
        language: "Java",
        sourceCode: "public class Main { public static void main(String[] a) {} }",
        testCases: [{ orderIndex: 0, inputText: "", expectedOutput: "" }],
        redactOutputs: false,
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [, reqInit] = fetchSpy.mock.calls[0]!;
      expect((reqInit?.headers as Record<string, string>)["X-Runner-Secret"]).toBe(
        "updated-shared-secret-value-999999"
      );
      expect(authFailRes.success).toBe(false);
      expect(authFailRes.stderrExcerpt).toBe(
        "Runner authentication failed: rejected shared secret."
      );
    } finally {
      fetchSpy.mockRestore();
      if (prevUrl === undefined) delete process.env.DSA_RUNNER_WORKER_URL;
      else process.env.DSA_RUNNER_WORKER_URL = prevUrl;
      if (prevSecret === undefined) delete process.env.DSA_RUNNER_SECRET;
      else process.env.DSA_RUNNER_SECRET = prevSecret;
    }
  });
});
