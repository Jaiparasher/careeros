import { describe, it, expect, vi, beforeEach } from "vitest";

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown> = {};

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

import { GeminiService } from "@/features/ai/gemini-service";
import { InMemoryRateLimiter } from "@/features/ai/rate-limiter";
import {
  generateDsaAiHint,
  generateDsaCodeReview,
  createDsaVoiceDefenseSession,
} from "@/features/dsa/ai-coach";
import { resolveBuiltInPublicSpec } from "@/features/dsa/specs-catalog";

describe("Phase 4: DSA AI Hints, Code Review & Voice Solution Defense Bridge", () => {
  const validUserId = "11111111-1111-4111-8111-111111111111";
  const validQuestionId = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser = { id: validUserId, email: "dev@careeros.local" };
    mockSupabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: {
                  id: validQuestionId,
                  title: "Two Sum",
                  difficulty: "easy",
                  patterns: ["Array", "Hash Table"],
                  url: "https://leetcode.com/problems/two-sum/",
                  external_problem_slug: "two-sum",
                  spec_id: null,
                },
                error: null,
              })),
            })),
          })),
        })),
      })),
    };
  });

  it("generates validated non-spoiler AI hints via mocked GeminiService without live API calls", async () => {
    const generateSpy = vi.fn(async () => ({
      text: JSON.stringify({
        nudgeTitle: "Lookup complement in O(1)",
        conceptualDirection: "Store previously scanned numbers in a HashMap<Integer, Integer> so each lookup avoids a nested loop.",
        nextStepQuestion: "What order should you check the map vs insert the current index?",
        edgeCaseToConsider: "Make sure duplicate values like [3,3] with target 6 do not match the same element twice.",
      }),
      model: "mock-gemini",
    }));
    const mockAiClient = {
      isConfigured: () => true,
      generateContent: generateSpy,
    } as unknown as GeminiService;

    const res = await generateDsaAiHint({
      supabase: mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "class Solution { public int[] twoSum(int[] nums, int target) { return new int[]{}; } }",
      diagnostic: "wrong_answer: 0/2",
      aiClient: mockAiClient,
      rateLimiter: new InMemoryRateLimiter({ defaultLimit: 5, defaultWindowMs: 60_000 }),
    });

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.nudgeTitle).toContain("Lookup complement");
      expect(res.data.edgeCaseToConsider).toContain("[3,3]");
    }
    expect(generateSpy).toHaveBeenCalledTimes(1);
  });

  it("validates AI code review rubric scores strictly and rejects placeholder code cleanly", async () => {
    const mockAiClient = {
      isConfigured: () => true,
      generateContent: vi.fn(async () => ({
        text: JSON.stringify({
          correctnessSummary: "Single-pass HashMap solution passes all cases cleanly.",
          estimatedTimeComplexity: "O(n)",
          estimatedSpaceComplexity: "O(n)",
          strengths: ["Optimal O(n) pass", "No duplicate index self-pairing"],
          bugsOrEdgeCases: ["Consider clarifying null/empty behavior"],
          idiomaticImprovements: ["Prefer Map.of or capacity hint when n is known"],
          rubricScore: 9,
        }),
        model: "mock-gemini",
      })),
    } as unknown as GeminiService;

    const tooShort = await generateDsaCodeReview({
      supabase: mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "{}",
      aiClient: mockAiClient,
      rateLimiter: new InMemoryRateLimiter({ defaultLimit: 5, defaultWindowMs: 60_000 }),
    });
    expect(tooShort.success).toBe(false);

    const okReview = await generateDsaCodeReview({
      supabase: mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "class Solution { public int[] twoSum(int[] a, int t) { var m = new java.util.HashMap<Integer,Integer>(); for (int i=0;i<a.length;i++){ if (m.containsKey(t-a[i])) return new int[]{m.get(t-a[i]),i}; m.put(a[i],i);} return new int[0]; } }",
      aiClient: mockAiClient,
      rateLimiter: new InMemoryRateLimiter({ defaultLimit: 5, defaultWindowMs: 60_000 }),
    });
    expect(okReview.success).toBe(true);
    if (okReview.success) {
      expect(okReview.data.rubricScore).toBe(9);
      expect(okReview.data.estimatedTimeComplexity).toBe("O(n)");
    }
  });

  it("creates focused DSA defense session in existing interview_sessions + interview_questions without LLM calls", async () => {
    let insertedSession: Record<string, unknown> | null = null;
    let insertedQuestions: Array<Record<string, unknown>> = [];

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
                      title: "Rate Limiter",
                      difficulty: "medium",
                      patterns: ["Queue", "Java Backend"],
                    },
                    error: null,
                  })),
                })),
              })),
            })),
          };
        }
        if (table === "interview_sessions") {
          return {
            insert: vi.fn((row: Record<string, unknown>) => {
              insertedSession = row;
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: { id: "99999999-9999-4999-8999-999999999999" },
                    error: null,
                  })),
                })),
              };
            }),
          };
        }
        if (table === "interview_questions") {
          return {
            insert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
              insertedQuestions = rows;
              return { error: null };
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    };

    const res = await createDsaVoiceDefenseSession({
      supabase: db as unknown as import("@supabase/supabase-js").SupabaseClient,
      userId: validUserId,
      questionId: validQuestionId,
      language: "Java",
      userCode: "class RateLimiter { /* deque implementation */ }",
    });

    expect(res).toEqual({
      success: true,
      data: { sessionId: "99999999-9999-4999-8999-999999999999" },
    });
    expect(insertedSession).toMatchObject({
      user_id: validUserId,
      interview_type: "DSA",
      difficulty: "intermediate",
      total_questions: 2,
    });
    expect(insertedQuestions).toHaveLength(2);
    expect(String(insertedQuestions[0]?.question_text)).toContain("Rate Limiter");
    expect(String(insertedQuestions[1]?.question_text)).toContain("concurrency");
  });

  it("renders Phase 4 AI Coach & Defend Aloud buttons on CodeWorkspace safely", async () => {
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
        aiConfigured: true,
      })
    );

    expect(html).toContain("AI Hint");
    expect(html).toContain("AI Review");
    expect(html).toContain("Defend Aloud");
    expect(html).toContain("AI Coach");
  });
});
