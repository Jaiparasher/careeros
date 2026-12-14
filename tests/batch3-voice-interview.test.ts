import fs from "fs";
import path from "path";
import { describe, it, expect, vi } from "vitest";
import {
  getArticulationFramework,
  inferArticulationMode,
} from "@/features/interview/articulation-framework";
import {
  appendTranscriptSegment,
  createSpeechTranscriptProcessor,
  detectBrowserSpeechSupport,
  mapSpeechRecognitionError,
} from "@/lib/speech/browser-speech";
import {
  computeInterviewPracticeSummary,
  computeSessionDimensionAverages,
} from "@/features/interview/practice-analytics";
import {
  createMockInterviewSchema,
  saveDraftAnswerSchema,
  type MockInterviewQuestion,
  type MockInterviewSession,
} from "@/features/interview/mock-interview-schema";
import { MockInterviewService } from "@/features/interview/mock-interview-service";
import { geminiService } from "@/features/ai";
import { buildTodayDashboardResult, type RawTodayInputs } from "@/features/dashboard/today-service";

function makeEvaluatedQuestion(
  overrides: Partial<MockInterviewQuestion> = {}
): MockInterviewQuestion {
  return {
    id: "q-eval-1",
    user_id: "user-1",
    session_id: "sess-1",
    sequence_number: 1,
    question_text: "Explain HashMap internals in Java 8+",
    user_answer: "Bucket array with linked list switching to balanced tree at threshold 8.",
    technical_correctness: 4,
    completeness: 4,
    clarity: 3,
    practical_depth: 4,
    tradeoff_awareness: 3,
    strengths: "Explained treeification threshold accurately.",
    gaps: "Mention comparable keys requirement and ConcurrentHashMap contrast.",
    improved_answer: "Reference answer guide.",
    follow_up_question: "What happens when capacity resizes?",
    created_at: "2026-12-05T10:00:00Z",
    question_bank_id: "10000000-0000-4000-8000-000000000001",
    skill_name: "Java",
    topic: "Collections",
    difficulty: "intermediate",
    score: 7.5,
    incorrect_statements: "",
    clarity_assessment: "Could open with a clearer 1-line summary.",
    depth_assessment: "Good internal bucket coverage.",
    improvement_advice: "Lead with direct thesis then give an example.",
    follow_up_questions_json: ["What happens when capacity resizes?"],
    evaluation_status: "evaluated",
    evaluated_at: "2026-12-05T10:05:00Z",
    ...overrides,
  };
}

function makeSession(overrides: Partial<MockInterviewSession> = {}): MockInterviewSession {
  return {
    id: "sess-1",
    user_id: "user-1",
    category: "Java Backend",
    difficulty: "intermediate",
    duration_target_minutes: 15,
    status: "completed",
    provider: "gemini",
    model: "gemini-2.5-flash",
    prompt_version: "mock-eval-v1",
    overall_feedback: "Finished review.",
    started_at: "2026-12-05T10:00:00Z",
    completed_at: "2026-12-05T10:15:00Z",
    created_at: "2026-12-05T10:00:00Z",
    interview_type: "Java Backend",
    total_questions: 3,
    overall_score: 7.5,
    summary_json: null,
    ...overrides,
  };
}

describe("Batch 3: Voice Interview & Verbal Articulation", () => {
  describe("1. Adaptive Verbal Articulation Framework (Batch 3.3)", () => {
    it("adapts answer frameworks accurately across conceptual, coding, system design, project defense, and debugging questions", () => {
      expect(inferArticulationMode({ questionType: "conceptual", skillName: "Java" })).toBe(
        "conceptual"
      );
      expect(inferArticulationMode({ questionType: "coding", skillName: "Java" })).toBe("coding");
      expect(inferArticulationMode({ questionType: "design", skillName: "HLD" })).toBe(
        "system_design"
      );
      expect(
        inferArticulationMode({
          questionType: "project_deep_dive",
          skillName: "TCS E-Procurement Project Deep Dive",
        })
      ).toBe("project_defense");
      expect(inferArticulationMode({ questionType: "debugging", skillName: "SQL" })).toBe(
        "practical_debugging"
      );

      // Heuristic fallback when questionType is null
      expect(
        inferArticulationMode({
          questionType: null,
          questionText: "Design a rate limiter for distributed microservices",
        })
      ).toBe("system_design");

      const conceptual = getArticulationFramework({
        questionType: "conceptual",
        skillName: "Spring Boot",
      });
      expect(conceptual.steps.map((s) => s.title)).toEqual([
        "Direct Answer",
        "How It Works",
        "Concrete Example",
        "Trade-offs & Limits",
        "Key Takeaway",
      ]);
      expect(conceptual.outlineTemplate).toContain("Direct Answer:");
      expect(conceptual.outlineTemplate).toContain("Trade-offs & Limits:");

      const coding = getArticulationFramework({ questionType: "coding" });
      expect(coding.steps.map((s) => s.title)).toContain("Time & Space Complexity");
    });
  });

  describe("2. Browser Speech Compatibility & Graceful Fallback (Batch 3.2)", () => {
    it("detects Web Speech API capability across SSR, insecure context, Firefox fallback, and Chromium", () => {
      const ssr = detectBrowserSpeechSupport(null);
      expect(ssr.recognitionSupported).toBe(false);
      expect(ssr.synthesisSupported).toBe(false);
      expect(ssr.unsupportedReason).toBeTruthy();

      const fakeCtor = vi.fn() as unknown as NonNullable<
        Parameters<typeof detectBrowserSpeechSupport>[0]
      >["SpeechRecognition"];

      const insecure = detectBrowserSpeechSupport({
        isSecureContext: false,
        SpeechRecognition: fakeCtor,
      });
      expect(insecure.recognitionSupported).toBe(false);
      expect(insecure.unsupportedReason).toContain("HTTPS or localhost");

      const firefox = detectBrowserSpeechSupport({
        isSecureContext: true,
      });
      expect(firefox.recognitionSupported).toBe(false);
      expect(firefox.unsupportedReason).toContain("Speech recognition is unavailable");

      const chromeWebkit = detectBrowserSpeechSupport({
        isSecureContext: true,
        webkitSpeechRecognition: fakeCtor,
      });
      expect(chromeWebkit.recognitionSupported).toBe(true);
      expect(chromeWebkit.unsupportedReason).toBeNull();
    });

    it("maps recognition errors cleanly and appends speech transcripts without losing manual edits", () => {
      expect(mapSpeechRecognitionError("not-allowed")).toContain("Microphone permission was denied");
      expect(mapSpeechRecognitionError("network")).toContain("Your existing text is preserved");
      expect(mapSpeechRecognitionError("audio-capture")).toContain("No active microphone");

      expect(appendTranscriptSegment("", "  Spring Boot uses embedded Tomcat.  ")).toBe(
        "Spring Boot uses embedded Tomcat."
      );
      expect(
        appendTranscriptSegment("Direct Answer: Spring IoC creates beans.", "Then it injects dependencies.")
      ).toBe("Direct Answer: Spring IoC creates beans. Then it injects dependencies.");
      expect(appendTranscriptSegment("Existing line\n", "   ")).toBe("Existing line\n");
    });
  });

  describe("3. Single-Question Launch, Pause/Draft Save, & Honest Evaluation Analytics (Batch 3.2, 3.4, 3.5)", () => {
    it("validates focusQuestionId, focusCategory, and saveDraftAnswer boundaries with Zod", () => {
      expect(
        createMockInterviewSchema.safeParse({
          interviewType: "Java Backend",
          questionCount: 1,
          focusQuestionId: "10000000-0000-4000-8000-000000000001",
          focusCategory: "java-backend",
        }).success
      ).toBe(true);

      expect(
        createMockInterviewSchema.safeParse({
          focusQuestionId: "not-a-uuid",
        }).success
      ).toBe(false);

      expect(
        saveDraftAnswerSchema.safeParse({
          sessionId: "10000000-0000-4000-8000-000000000001",
          questionId: "20000000-0000-4000-8000-000000000002",
          answer: "Draft notes before speaking aloud",
        }).success
      ).toBe(true);

      expect(
        saveDraftAnswerSchema.safeParse({
          sessionId: "bad-id",
          questionId: "20000000-0000-4000-8000-000000000002",
          answer: "Draft",
        }).success
      ).toBe(false);
    });

    it("pins focusQuestionId scoped by userId in createSession and persists drafts via saveDraftAnswer with zero AI calls", async () => {
      const geminiSpy = vi.spyOn(geminiService, "generateContent");
      const updateCalls: Array<Record<string, unknown>> = [];
      const eqCalls: Array<[string, unknown]> = [];
      let insertedQuestionsPayload: Array<Record<string, unknown>> = [];

      const focusBankRow = {
        id: "10000000-0000-4000-8000-000000000099",
        user_id: "user-1",
        skill_category: "java-backend",
        skill_name: "Spring Boot",
        topic: "AOP & Transactions",
        question_title: "Why does self-invocation bypass @Transactional?",
        question_prompt: "Explain Spring AOP dynamic proxy mechanics.",
        difficulty: "intermediate",
        is_active: true,
      };

      const fakeSupabase = {
        from: vi.fn((table: string) => {
          if (table === "interview_question_bank") {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn((col: string, val: unknown) => {
                eqCalls.push([col, val]);
                return fakeSupabase.from("interview_question_bank_chain");
              }),
            };
          }
          if (table === "interview_question_bank_chain") {
            const chain: Record<string, unknown> = {};
            chain.eq = vi.fn((col: string, val: unknown) => {
              eqCalls.push([col, val]);
              return chain;
            });
            chain.single = vi.fn(async () => ({ data: focusBankRow, error: null }));
            return chain;
          }
          if (table === "interview_sessions") {
            return {
              insert: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: makeSession({
                      id: "30000000-0000-4000-8000-000000000003",
                      status: "in_progress",
                      total_questions: 1,
                    }),
                    error: null,
                  })),
                })),
              })),
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              single: vi.fn(async () => ({
                data: { id: "30000000-0000-4000-8000-000000000003", status: "in_progress" },
                error: null,
              })),
            };
          }
          if (table === "interview_questions") {
            return {
              insert: vi.fn((rows: Array<Record<string, unknown>>) => {
                insertedQuestionsPayload = rows;
                return {
                  select: vi.fn(async () => ({ data: rows, error: null })),
                };
              }),
              select: vi.fn().mockReturnThis(),
              eq: vi.fn((col: string, val: unknown) => {
                eqCalls.push([col, val]);
                return {
                  eq: vi.fn().mockReturnThis(),
                  single: vi.fn(async () => ({
                    data: {
                      id: "40000000-0000-4000-8000-000000000004",
                      session_id: "30000000-0000-4000-8000-000000000003",
                      user_id: "user-1",
                      evaluation_status: "pending",
                    },
                    error: null,
                  })),
                };
              }),
              update: vi.fn((payload: Record<string, unknown>) => {
                updateCalls.push(payload);
                return {
                  eq: vi.fn().mockReturnThis(),
                  select: vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: {
                        id: "40000000-0000-4000-8000-000000000004",
                        user_answer: payload.user_answer,
                        evaluation_status: "pending",
                      },
                      error: null,
                    })),
                  })),
                };
              }),
            };
          }
          return {};
        }),
      };

      const service = new MockInterviewService(
        fakeSupabase as unknown as import("@supabase/supabase-js").SupabaseClient
      );

      const session = await service.createSession("user-1", {
        interviewType: "Java Backend",
        difficulty: "medium",
        questionCount: 1,
        focusQuestionId: "10000000-0000-4000-8000-000000000099",
      });

      expect(session.questions).toHaveLength(1);
      expect(insertedQuestionsPayload[0]?.question_bank_id).toBe(
        "10000000-0000-4000-8000-000000000099"
      );
      expect(eqCalls).toContainEqual(["user_id", "user-1"]);

      const savedDraft = await service.saveDraftAnswer("user-1", {
        sessionId: "30000000-0000-4000-8000-000000000003",
        questionId: "40000000-0000-4000-8000-000000000004",
        answer: "  Proxy wraps external callers; self-calls hit `this`.  ",
      });

      expect(savedDraft.user_answer).toBe("Proxy wraps external callers; self-calls hit `this`.");
      expect(updateCalls[0]).toEqual({
        user_answer: "Proxy wraps external callers; self-calls hit `this`.",
      });
      expect(geminiSpy).not.toHaveBeenCalled();
      geminiSpy.mockRestore();
    });

    it("never fabricates 0/10 overall_score on all-skipped or draft sessions and computes 5-dimension practice analytics cleanly", async () => {
      const updates: Array<Record<string, unknown>> = [];
      const unscoredQuestions: MockInterviewQuestion[] = [
        makeEvaluatedQuestion({
          id: "q-draft",
          user_answer: "Unsaved thinking draft",
          evaluation_status: "pending",
          score: null,
          technical_correctness: null,
          completeness: null,
          clarity: null,
          practical_depth: null,
          tradeoff_awareness: null,
        }),
        makeEvaluatedQuestion({
          id: "q-skip",
          user_answer: "[Skipped by candidate]",
          evaluation_status: "skipped",
          score: 0,
        }),
      ];

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "interview_sessions") {
            return {
              update: vi.fn((payload: Record<string, unknown>) => {
                updates.push(payload);
                return {
                  eq: vi.fn().mockReturnThis(),
                };
              }),
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              single: vi.fn(async () => ({
                data: makeSession({
                  overall_score: null,
                  summary_json: updates[0]?.summary_json as MockInterviewSession["summary_json"],
                }),
                error: null,
              })),
            };
          }
          if (table === "interview_questions") {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              order: vi.fn(async () => ({ data: unscoredQuestions, error: null })),
            };
          }
          return {};
        }),
      };

      const service = new MockInterviewService(
        mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient
      );

      vi.spyOn(service, "getSession").mockResolvedValueOnce(
        makeSession({ status: "in_progress", questions: unscoredQuestions })
      );

      await service.finalizeInterview("user-1", "sess-1");

      // overall_score must remain null when 0 questions were evaluated (never fabricated 0/10)
      expect(updates[0].overall_score).toBeNull();
      expect(updates[0].overall_feedback).toContain("no evaluated answers yet");

      // Compute practice analytics over mixed history
      const dimAvgEmpty = computeSessionDimensionAverages(unscoredQuestions);
      expect(dimAvgEmpty).toEqual({
        technical_correctness: null,
        completeness: null,
        clarity: null,
        practical_depth: null,
        tradeoff_awareness: null,
      });

      const summary = computeInterviewPracticeSummary(
        [
          makeSession({ id: "sess-1", overall_score: 6.5 }),
          makeSession({ id: "sess-2", status: "in_progress", completed_at: null, overall_score: null }),
        ],
        [
          makeEvaluatedQuestion({
            id: "q1",
            skill_name: "Apache Kafka",
            topic: "Consumer Groups",
            score: 6.0,
            clarity: 2,
            tradeoff_awareness: 3,
          }),
          makeEvaluatedQuestion({
            id: "q2",
            skill_name: "Java",
            topic: "Collections",
            score: 8.5,
            clarity: 4,
            tradeoff_awareness: 4,
          }),
          unscoredQuestions[0]!,
          unscoredQuestions[1]!,
        ]
      );

      expect(summary.completedSessions).toBe(1);
      expect(summary.inProgressSessions).toBe(1);
      expect(summary.evaluatedAnswers).toBe(2);
      expect(summary.skippedAnswers).toBe(1);
      expect(summary.draftOrPendingAnswers).toBe(1);
      expect(summary.dimensionStats.find((d) => d.key === "clarity")?.average).toBe(3);
      expect(summary.weakTopics.map((w) => w.topic)).toEqual(["Consumer Groups"]);
    });
  });

  describe("4. Today Dashboard Integration & Auth/Action Security (Batch 3.6)", () => {
    it("integrates Speak recommendations, resume in-progress session, weak articulation dimensions, and feedback review links into Today Dashboard", () => {
      const baseInputs: RawTodayInputs = {
        todayStr: "2026-12-05",
        dailyAvailableMinutes: 120,
        modules: [],
        modulesError: null,
        topics: [],
        dsaQuestions: [],
        pendingDsaRevisions: [],
        questionBank: [
          {
            id: "00000000-0000-4000-8000-000000000010",
            skill_slug: "java",
            skill_name: "Java",
            skill_category: "programming-languages",
            topic: "Collections",
            question_title: "How does HashMap handle collisions?",
            question_type: "conceptual",
            difficulty: "intermediate",
            priority: "critical",
            status: "not_started",
            confidence_score: null,
            next_revision_at: null,
            estimated_minutes: 12,
          },
          {
            id: "00000000-0000-4000-8000-000000000011",
            skill_slug: "spring-boot",
            skill_name: "Spring Boot",
            skill_category: "java-backend",
            topic: "Transactions",
            question_title: "Explain @Transactional propagation levels",
            question_type: "practical_scenario",
            difficulty: "intermediate",
            priority: "high",
            status: "not_started",
            confidence_score: null,
            next_revision_at: null,
            estimated_minutes: 15,
          },
          {
            id: "11111111-1111-4111-8111-111111111111",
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
        interviewSessions: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            category: "Java Backend",
            difficulty: "intermediate",
            status: "completed",
            overall_score: 6.2,
            summary_json: {
              scoredCount: 2,
              overallPercentage: 62,
              weakAreas: ["Apache Kafka"],
              dimensionAverages: {
                clarity: 2.5,
                tradeoff_awareness: 3.0,
              },
              skillBreakdown: [{ skill: "Apache Kafka", averageScore: 5.5, questionCount: 1 }],
            },
            created_at: "2026-12-04T10:00:00Z",
            completed_at: "2026-12-04T10:15:00Z",
          },
        ],
        activePlan: null,
        completedTaskQuestionIds: [],
        activePlanTasks: [],
        partialErrors: [],
      };

      const withCompleted = buildTodayDashboardResult(baseInputs);
      expect(withCompleted.focusCards[3].href).toBe(
        "/interview?questionId=11111111-1111-4111-8111-111111111111"
      );
      expect(withCompleted.focusCards[3].secondaryAction).toEqual({
        label: "Review Last Feedback",
        href: "/interview/22222222-2222-4222-8222-222222222222",
      });
      expect(withCompleted.weakAreas.some((w) => w.topic.includes("Verbal Clarity (2.5/5)"))).toBe(
        true
      );

      // In-progress session takes precedence with Continue CTA
      const withInProgress = buildTodayDashboardResult({
        ...baseInputs,
        interviewSessions: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            category: "Spring Boot",
            difficulty: "intermediate",
            status: "in_progress",
            overall_score: null,
            summary_json: null,
            created_at: "2026-12-05T09:00:00Z",
            completed_at: null,
          },
        ],
      });
      expect(withInProgress.focusCards[3].ctaLabel).toBe("Continue");
      expect(withInProgress.focusCards[3].href).toBe(
        "/interview/33333333-3333-4333-8333-333333333333"
      );
    });

    it("enforces auth and Zod validation in saveDraftAnswerAction without calling Gemini AI", async () => {
      vi.resetModules();
      const revalidatePathSpy = vi.fn();
      vi.doMock("next/cache", () => ({
        revalidatePath: revalidatePathSpy,
      }));

      let authUser: { id: string } | null = null;
      vi.doMock("@/lib/supabase/server", () => ({
        createClient: vi.fn(async () => ({
          auth: {
            getUser: vi.fn(async () => ({
              data: { user: authUser },
              error: null,
            })),
          },
          from: vi.fn((table: string) => {
            if (table === "interview_questions") {
              return {
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                single: vi.fn(async () => ({
                  data: {
                    id: "40000000-0000-4000-8000-000000000004",
                    user_id: "u-auth",
                    session_id: "30000000-0000-4000-8000-000000000003",
                    evaluation_status: "pending",
                  },
                  error: null,
                })),
                update: vi.fn(() => ({
                  eq: vi.fn().mockReturnThis(),
                  select: vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: {
                        id: "40000000-0000-4000-8000-000000000004",
                        user_answer: "Saved draft text",
                      },
                      error: null,
                    })),
                  })),
                })),
              };
            }
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              single: vi.fn(async () => ({
                data: { id: "30000000-0000-4000-8000-000000000003", status: "in_progress" },
                error: null,
              })),
            };
          }),
        })),
      }));

      const { saveDraftAnswerAction } = await import("@/features/interview/mock-actions");

      expect(
        await saveDraftAnswerAction({
          sessionId: "30000000-0000-4000-8000-000000000003",
          questionId: "40000000-0000-4000-8000-000000000004",
          answer: "My draft",
        })
      ).toMatchObject({ success: false, error: "Authentication required." });

      authUser = { id: "u-auth" };
      const ok = await saveDraftAnswerAction({
        sessionId: "30000000-0000-4000-8000-000000000003",
        questionId: "40000000-0000-4000-8000-000000000004",
        answer: "Saved draft text",
      });
      expect(ok.success).toBe(true);
      expect(revalidatePathSpy).toHaveBeenCalledWith(
        "/interview/30000000-0000-4000-8000-000000000003"
      );
      expect(revalidatePathSpy).toHaveBeenCalledWith("/dashboard");

      vi.doUnmock("next/cache");
      vi.doUnmock("@/lib/supabase/server");
      vi.resetModules();
    });
  });

  describe("5. Server Component SSR Rendering Verification (Mocked Supabase)", () => {
    it("renders MockInterviewPage and MockInterviewSessionPage across active workspace and unscored/scored results views (SSR mock test)", async () => {
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      vi.resetModules();
      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
        notFound: vi.fn(() => {
          throw new Error("NOT_FOUND");
        }),
        useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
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

      const evaluatedQ = makeEvaluatedQuestion();
      const pendingQ = makeEvaluatedQuestion({
        id: "q-pending-1",
        sequence_number: 1,
        question_bank_id: "10000000-0000-4000-8000-000000000001",
        evaluation_status: "pending",
        user_answer: "Initial paused draft",
        score: null,
        technical_correctness: null,
        completeness: null,
        clarity: null,
        practical_depth: null,
        tradeoff_awareness: null,
      });

      let sessionMode: "in_progress" | "completed_scored" | "completed_unscored" = "in_progress";

      const fakeSupabase = {
        from: vi.fn((table: string) => {
          const resolveTable = () => {
            if (table === "interview_sessions") {
              if (sessionMode === "in_progress") {
                return {
                  data: [makeSession({ id: "sess-inprog", status: "in_progress" }), makeSession()],
                  error: null,
                };
              }
              return { data: [makeSession()], error: null };
            }
            if (table === "interview_questions") {
              return {
                data: sessionMode === "in_progress" ? [pendingQ] : [evaluatedQ],
                error: null,
              };
            }
            if (table === "interview_question_bank") {
              return {
                data: [
                  {
                    id: "10000000-0000-4000-8000-000000000001",
                    skill_category: "java-backend",
                    skill_name: "Java",
                    topic: "Collections",
                    question_title: "Explain HashMap internals",
                    difficulty: "intermediate",
                    question_type: "conceptual",
                  },
                ],
                count: 376,
                error: null,
              };
            }
            return { data: [], error: null };
          };

          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.in = vi.fn(self);
          chain.order = vi.fn(self);
          chain.limit = vi.fn(self);
          chain.maybeSingle = vi.fn(async () => ({
            data: resolveTable().data?.[0] ?? null,
            error: null,
          }));
          chain.single = vi.fn(async () => {
            if (table === "interview_sessions") {
              const s =
                sessionMode === "in_progress"
                  ? makeSession({ id: "sess-inprog", status: "in_progress" })
                  : sessionMode === "completed_unscored"
                    ? makeSession({
                        id: "sess-unscored",
                        status: "completed",
                        overall_score: null,
                        summary_json: {
                          overallPercentage: 0,
                          scoredCount: 0,
                          attemptedCount: 0,
                          skippedCount: 1,
                          unansweredCount: 0,
                          skillBreakdown: [],
                          strongAreas: [],
                          weakAreas: [],
                          recommendedRevisions: [],
                        },
                      })
                    : makeSession({ id: "sess-done", status: "completed", overall_score: 7.5 });
              return { data: s, error: null };
            }
            return { data: resolveTable().data?.[0] ?? null, error: null };
          });
          chain.then = (resolve: (val: unknown) => void, reject: (err: unknown) => void) =>
            Promise.resolve(resolveTable()).then(resolve, reject);
          return chain;
        }),
      };

      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: fakeSupabase,
          user: { id: "user-1", email: "jai@example.com" },
          error: null,
        })),
      }));

      const { default: MockInterviewPage } = await import("@/app/(app)/interview/page");
      const { default: MockInterviewSessionPage } = await import("@/app/(app)/interview/[id]/page");

      // 1. Setup & Analytics overview (/interview)
      const htmlSetup = renderToStaticMarkup(
        await MockInterviewPage({
          searchParams: Promise.resolve({
            questionId: "10000000-0000-4000-8000-000000000001",
          }),
        })
      );
      expect(htmlSetup).toContain("Voice Interview &amp; Verbal Articulation Coach");
      expect(htmlSetup).toContain("Articulation Practice &amp; Rubric Progress");
      expect(htmlSetup).toContain("Focused Question Drill");
      expect(htmlSetup).toContain("Explain HashMap internals");

      // 2. Active Workspace (/interview/[id]) with adaptive framework, saved draft & speech fallback
      sessionMode = "in_progress";
      const htmlWorkspace = renderToStaticMarkup(
        await MockInterviewSessionPage({ params: Promise.resolve({ id: "sess-inprog" }) })
      );
      expect(htmlWorkspace).toContain("Core Concept Framework");
      expect(htmlWorkspace).toContain("Insert Outline Headers");
      expect(htmlWorkspace).toContain("Save Draft &amp; Pause");
      expect(htmlWorkspace).toContain("Initial paused draft");
      expect(htmlWorkspace).toContain("Submit Answer &amp; Evaluate");

      // 3. Completed Unscored Session (/interview/[id]) never fabricates 0/10
      sessionMode = "completed_unscored";
      const htmlUnscored = renderToStaticMarkup(
        await MockInterviewSessionPage({ params: Promise.resolve({ id: "sess-unscored" }) })
      );
      expect(htmlUnscored).toContain("Unscored");
      expect(htmlUnscored).toContain("No evaluated answers yet");

      // 4. Completed Scored Session renders 5-dimension breakdown
      sessionMode = "completed_scored";
      const htmlScored = renderToStaticMarkup(
        await MockInterviewSessionPage({ params: Promise.resolve({ id: "sess-done" }) })
      );
      expect(htmlScored).toContain("Articulation Evaluation &amp; Rubric Summary");
      expect(htmlScored).toContain("Correctness: 4/5");
      expect(htmlScored).toContain("Clarity: 3/5");
      expect(htmlScored).toContain("Trade-offs: 3/5");
      expect(htmlScored).toContain("Could open with a clearer 1-line summary.");

      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/navigation");
      vi.doUnmock("next/link");
      vi.resetModules();
    }, 15_000);
  });
});

describe("Batch 3.1: Quality, Lifecycle, Analytics, Speech Dedup & Bundle Boundary Audit", () => {
  it("guards finalizeInterview against overwriting completed or abandoned sessions and blocks overwriting evaluated drafts", async () => {
    let draftCheckSessionStatus: "completed" | "in_progress" = "completed";
    const updateSpy = vi.fn().mockReturnThis();
    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "interview_sessions") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: updateSpy,
            single: vi.fn(async () => ({
              data: { id: "s1", status: draftCheckSessionStatus },
              error: null,
            })),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn(async () => ({
            data: {
              id: "q1",
              session_id: "s1",
              user_id: "u1",
              evaluation_status: "evaluated",
            },
            error: null,
          })),
        };
      }),
    };

    const service = new MockInterviewService(
      mockSupabase as unknown as import("@supabase/supabase-js").SupabaseClient
    );

    vi.spyOn(service, "getSession").mockResolvedValueOnce(
      makeSession({ id: "s1", status: "completed", overall_score: 8.2, questions: [] })
    );
    const alreadyDone = await service.finalizeInterview("u1", "s1");
    expect(alreadyDone.overall_score).toBe(8.2);
    expect(updateSpy).not.toHaveBeenCalled();

    vi.spyOn(service, "getSession").mockResolvedValueOnce(
      makeSession({ id: "s2", status: "abandoned", questions: [] })
    );
    await expect(service.finalizeInterview("u1", "s2")).rejects.toThrow(
      "Cannot finalize an abandoned interview session."
    );

    // Rejects draft save when session is completed
    await expect(
      service.saveDraftAnswer("u1", {
        sessionId: "10000000-0000-4000-8000-000000000001",
        questionId: "20000000-0000-4000-8000-000000000002",
        answer: "Blocked on completed session",
      })
    ).rejects.toThrow("Cannot save a draft for a completed or abandoned interview session.");

    // Rejects draft save when session is active but question is already evaluated
    draftCheckSessionStatus = "in_progress";
    await expect(
      service.saveDraftAnswer("u1", {
        sessionId: "10000000-0000-4000-8000-000000000001",
        questionId: "20000000-0000-4000-8000-000000000002",
        answer: "Should be blocked",
      })
    ).rejects.toThrow("Cannot overwrite an evaluated, skipped, or active evaluation question.");
  });

  it("deduplicates repeated questions, separates pending drafts vs unanswered rows, and handles legacy unscored sessions cleanly", () => {
    const legacyUnscoredSession = makeSession({
      id: "sess-legacy-skip",
      status: "completed",
      overall_score: 0,
      summary_json: {
        overallPercentage: 0,
        attemptedCount: 0,
        skippedCount: 3,
        unansweredCount: 0,
        skillBreakdown: [],
        strongAreas: [],
        weakAreas: [],
        recommendedRevisions: [],
      },
    });

    const evalRow = makeEvaluatedQuestion({
      id: "q-unique-1",
      score: null, // legacy evaluated row lacking explicit numeric score column
      technical_correctness: 4,
      completeness: 4,
      clarity: 4,
      practical_depth: 4,
      tradeoff_awareness: 4,
      skill_name: "Java",
      topic: "Streams",
    });
    const draftRow = makeEvaluatedQuestion({
      id: "q-draft-only",
      evaluation_status: "pending",
      user_answer: "Saved draft before disconnect",
      score: null,
      technical_correctness: null,
      completeness: null,
      clarity: null,
      practical_depth: null,
      tradeoff_awareness: null,
    });
    const untouchedRow = makeEvaluatedQuestion({
      id: "q-untouched",
      evaluation_status: "pending",
      user_answer: null,
      score: null,
      technical_correctness: null,
      completeness: null,
      clarity: null,
      practical_depth: null,
      tradeoff_awareness: null,
    });

    // Pass duplicate copy of evalRow intentionally — must count once
    const summary = computeInterviewPracticeSummary(
      [legacyUnscoredSession],
      [evalRow, evalRow, draftRow, untouchedRow]
    );

    expect(summary.evaluatedAnswers).toBe(1);
    expect(summary.pendingDrafts).toBe(1);
    expect(summary.unansweredAnswers).toBe(1);
    expect(summary.recentScoredSessions[0]?.score).toBeNull();
    expect(summary.dimensionStats.find((d) => d.key === "clarity")?.sampleCount).toBe(1);
    expect(summary.weakTopics).toEqual([]); // 8.0 rubric average is not weak

    // Verify empty datasets never produce NaN or invented counts
    const emptySummary = computeInterviewPracticeSummary([], []);
    expect(emptySummary.totalSessions).toBe(0);
    expect(emptySummary.evaluatedAnswers).toBe(0);
    expect(emptySummary.dimensionStats.every((d) => d.average === null)).toBe(true);

    // Today Dashboard must also treat legacy all-skipped session as Unscored (`score: null, percentage: null`)
    const todayWithLegacySkip = buildTodayDashboardResult({
      todayStr: "2026-12-05",
      dailyAvailableMinutes: 120,
      modules: [],
      modulesError: null,
      topics: [],
      dsaQuestions: [],
      pendingDsaRevisions: [],
      questionBank: [],
      interviewSessions: [legacyUnscoredSession as unknown as RawTodayInputs["interviewSessions"][number]],
      activePlan: null,
      completedTaskQuestionIds: [],
      activePlanTasks: [],
      partialErrors: [],
    });
    expect(todayWithLegacySkip.progress.recentInterview?.score).toBeNull();
    expect(todayWithLegacySkip.progress.recentInterview?.percentage).toBeNull();
  });

  it("prevents interim leakage, duplicate resultIndex replays, and rapid duplicate final speech events while preserving manual text", () => {
    const processor = createSpeechTranscriptProcessor();

    // 1. Interim event must NOT emit finalSegment
    const step1 = processor.processResultEvent(
      {
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: false, length: 1, 0: { transcript: "Spring Boot uses" } },
        },
      },
      1000
    );
    expect(step1.finalSegment).toBe("");
    expect(step1.interimText).toBe("Spring Boot uses");

    // 2. Final event commits index 0 cleanly
    const step2 = processor.processResultEvent(
      {
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: "Spring Boot uses auto-configuration." } },
        },
      },
      1200
    );
    expect(step2.finalSegment).toBe("Spring Boot uses auto-configuration.");
    expect(step2.interimText).toBe("");

    // 3. Re-fired resultIndex=0 on already-committed index must NOT duplicate
    const step3Replay = processor.processResultEvent(
      {
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: "Spring Boot uses auto-configuration." } },
        },
      },
      1300
    );
    expect(step3Replay.finalSegment).toBe("");

    // 4. Rapid Android Chromium duplicate final utterance at index=1 within <600ms is dropped cleanly
    const step4Echo = processor.processResultEvent(
      {
        resultIndex: 1,
        results: {
          length: 2,
          0: { isFinal: true, length: 1, 0: { transcript: "Spring Boot uses auto-configuration." } },
          1: { isFinal: true, length: 1, 0: { transcript: "Spring Boot uses auto-configuration." } },
        },
      },
      1400
    );
    expect(step4Echo.finalSegment).toBe("");

    // 5. Legitimate later sentence appends cleanly after manually typed text
    const step5Next = processor.processResultEvent(
      {
        resultIndex: 2,
        results: {
          length: 3,
          2: { isFinal: true, length: 1, 0: { transcript: "It matches classpath starters." } },
        },
      },
      2500
    );
    const merged = appendTranscriptSegment("Manual note.", step5Next.finalSegment);
    expect(merged).toBe("Manual note. It matches classpath starters.");

    // 6. Reset clears indices cleanly for a subsequent recording session
    processor.reset();
    const afterReset = processor.processResultEvent(
      {
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: "Fresh start." } },
        },
      },
      5000
    );
    expect(afterReset.finalSegment).toBe("Fresh start.");
  });

  it("keeps client interview modules free of zod, server-only AI, and question-bank JSON imports, and verifies workspace accessibility attributes", async () => {
    const clientPaths = [
      "src/features/interview/interview-types.ts",
      "src/features/interview/articulation-framework.ts",
      "src/features/interview/practice-analytics.ts",
      "src/lib/speech/browser-speech.ts",
      "src/app/(app)/interview/components/setup-form.tsx",
      "src/app/(app)/interview/components/interview-workspace.tsx",
      "src/app/(app)/interview/components/interview-results-view.tsx",
    ];

    for (const rel of clientPaths) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), "utf-8");
      expect(src).not.toMatch(/from\s+["']zod["']/);
      expect(src).not.toMatch(/from\s+["']server-only["']/);
      expect(src).not.toMatch(/from\s+["']@google\/genai["']/);
      expect(src).not.toMatch(/from\s+["']@\/features\/ai["']/);
      expect(src).not.toContain("interview-question-bank-seed.json");
      expect(src).not.toMatch(/from\s+["']@\/features\/interview\/mock-evaluator["']/);
      expect(src).not.toMatch(/from\s+["']@\/features\/interview\/mock-interview-service["']/);
    }

    // Verify ARIA progressbar, aria-current, aria-expanded, and empty overview safety via SSR
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      redirect: vi.fn((u: string) => {
        throw new Error(`REDIRECT:${u}`);
      }),
      notFound: vi.fn(() => {
        throw new Error("NOT_FOUND");
      }),
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
    }));
    vi.doMock("next/link", () => ({
      default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
        React.createElement("a", { href, ...rest }, children),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      getRequestUser: vi.fn(async () => ({
        supabase: {
          from: vi.fn(() => {
            const chain: Record<string, unknown> = {};
            const self = () => chain;
            chain.select = vi.fn(self);
            chain.eq = vi.fn(self);
            chain.in = vi.fn(self);
            chain.order = vi.fn(self);
            chain.limit = vi.fn(self);
            chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
            chain.single = vi.fn(async () => ({
              data: makeSession({ id: "sess-a11y", status: "in_progress" }),
              error: null,
            }));
            chain.then = (resolve: (val: unknown) => void) =>
              Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
            return chain;
          }),
        },
        user: { id: "user-1", email: "jai@example.com" },
        error: null,
      })),
    }));

    const { default: MockInterviewPage } = await import("@/app/(app)/interview/page");
    const { InterviewWorkspace } = await import(
      "@/app/(app)/interview/components/interview-workspace"
    );

    const htmlEmpty = renderToStaticMarkup(await MockInterviewPage({}));
    expect(htmlEmpty).toContain("Not Evaluated Yet");
    expect(htmlEmpty).toContain("No practice sessions started yet");

    const htmlA11y = renderToStaticMarkup(
      React.createElement(InterviewWorkspace, {
        session: makeSession({
          id: "sess-a11y",
          status: "in_progress",
          questions: [makeEvaluatedQuestion({ evaluation_status: "pending", user_answer: "" })],
        }),
      })
    );
    expect(htmlA11y).toContain('role="progressbar"');
    expect(htmlA11y).toContain('aria-current="step"');
    expect(htmlA11y).toContain('aria-live="off"');

    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("next/navigation");
    vi.doUnmock("next/link");
    vi.resetModules();
  }, 15_000);
});
