import React from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  detectAudioRecorderSupport,
  detectMediaCameraSupport,
  selectPreferredVoice,
} from "@/lib/speech/browser-speech";
import {
  submitFollowUpSchema,
  transcribeAudioSchema,
} from "@/features/interview/mock-interview-schema";
import { MockInterviewService } from "@/features/interview/mock-interview-service";
import {
  AiServiceError,
  GeminiService,
  geminiService,
  normalizeAudioMimeType,
} from "@/features/ai";

describe("Interview Call Studio & Interactive Follow-Up Drills", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.doUnmock("next/navigation");
    vi.doUnmock("next/link");
    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("@/features/ai");
    vi.resetModules();
  });

  it("selects natural English voices over fallback robotic defaults safely", () => {
    expect(selectPreferredVoice([])).toBeNull();

    const selected = selectPreferredVoice([
      { name: "Robot Local", lang: "en-US", default: true, localService: true },
      { name: "Microsoft Aria Online (Natural) - English (United States)", lang: "en-US", localService: false },
      { name: "French Voice", lang: "fr-FR", localService: true },
    ]);

    expect(selected?.name).toContain("Natural");
  });

  it("detects browser camera capability safely across SSR, insecure context, missing device API, and Chromium", () => {
    const ssr = detectMediaCameraSupport(null);
    expect(ssr.cameraSupported).toBe(false);

    const insecure = detectMediaCameraSupport({
      isSecureContext: false,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
    });
    expect(insecure.cameraSupported).toBe(false);

    const unsupported = detectMediaCameraSupport({
      isSecureContext: true,
      navigator: {},
    });
    expect(unsupported.cameraSupported).toBe(false);

    const supported = detectMediaCameraSupport({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
    });
    expect(supported.cameraSupported).toBe(true);
    expect(supported.unsupportedReason).toBeNull();
  });

  it("validates submitFollowUpSchema boundaries strictly", () => {
    const valid = submitFollowUpSchema.safeParse({
      sessionId: "00000000-0000-4000-8000-000000000001",
      questionId: "00000000-0000-4000-8000-000000000002",
      followUpQuestion: "How does HashMap avoid infinite loops in Java 8?",
      followUpAnswer: "Treeification at threshold 8 plus node ordering avoids resize cycles.",
      finalizeAfter: false,
    });
    expect(valid.success).toBe(true);

    const emptyAns = submitFollowUpSchema.safeParse({
      sessionId: "00000000-0000-4000-8000-000000000001",
      questionId: "00000000-0000-4000-8000-000000000002",
      followUpQuestion: "Valid probe?",
      followUpAnswer: "   ",
    });
    expect(emptyAns.success).toBe(false);

    const badUuid = submitFollowUpSchema.safeParse({
      sessionId: "not-a-uuid",
      questionId: "00000000-0000-4000-8000-000000000002",
      followUpQuestion: "Valid probe?",
      followUpAnswer: "Response text",
    });
    expect(badUuid.success).toBe(false);
  });

  it("defers session auto-finalization when deferFinalize is true on last question", async () => {
    vi.spyOn(geminiService, "generateContent").mockResolvedValue({
      text: JSON.stringify({
        score: 8,
        technicalCorrectness: 4,
        completeness: 4,
        clarity: 4,
        practicalDepth: 4,
        tradeoffAwareness: 4,
        correctConcepts: ["Uses bucket array plus red-black trees"],
        missingConcepts: [],
        incorrectStatements: [],
        clarityAssessment: "Clear explanation",
        depthAssessment: "Good treeification threshold mention",
        improvementAdvice: "Mention resize cost briefly",
        idealAnswer: "HashMap stores entries across buckets and converts dense buckets into balanced trees.",
        followUpQuestions: ["What happens when load factor 0.75 is exceeded?"],
      }),
      model: "gemini-2.5-flash",
    });

    const qRow = {
      id: "00000000-0000-4000-8000-000000000010",
      user_id: "user-studio-defer",
      session_id: "00000000-0000-4000-8000-000000000020",
      sequence_number: 1,
      question_text: "Explain HashMap internals.",
      question_bank_id: null,
      skill_name: "Java",
      topic: "Collections",
      user_answer: null as string | null,
      evaluation_status: "pending" as string,
      score: null as number | null,
      follow_up_question: null as string | null,
    };

    const sRow = {
      id: "00000000-0000-4000-8000-000000000020",
      user_id: "user-studio-defer",
      category: "Java Backend",
      difficulty: "intermediate",
      status: "in_progress",
      duration_target_minutes: 3,
      created_at: "2026-12-14T00:00:00Z",
      started_at: "2026-12-14T00:00:00Z",
    };

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "interview_sessions") {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.single = vi.fn(async () => ({ data: sRow, error: null }));
          chain.maybeSingle = vi.fn(async () => ({ data: sRow, error: null }));
          return chain;
        }
        if (table === "interview_questions") {
          let pendingUpdate: Record<string, unknown> | null = null;
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn(self);
          chain.is = vi.fn(self);
          chain.order = vi.fn(async () => ({ data: [qRow], error: null }));
          chain.update = vi.fn((payload: Record<string, unknown>) => {
            pendingUpdate = payload;
            Object.assign(qRow, payload);
            return chain;
          });
          chain.single = vi.fn(async () => ({
            data: pendingUpdate ? { ...qRow } : qRow,
            error: null,
          }));
          chain.maybeSingle = vi.fn(async () => ({ data: { ...qRow }, error: null }));
          return chain;
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;

    const service = new MockInterviewService(fakeSupabase);
    const result = await service.submitAnswer(
      "user-studio-defer",
      {
        sessionId: sRow.id,
        questionId: qRow.id,
        answer: "HashMap uses buckets and switches to red-black trees after 8 nodes.",
        skip: false,
        deferFinalize: true,
      },
      { deferFinalize: true }
    );

    // Session stays in_progress so candidate can respond to spoken follow-up probe
    expect(result.session.status).toBe("in_progress");
    expect(result.question.evaluation_status).toBe("evaluated");
  });

  it("evaluates and persists interactive follow-up response via submitFollowUpAnswer without duplicate submits", async () => {
    const geminiSpy = vi.spyOn(geminiService, "generateContent").mockResolvedValue({
      text: JSON.stringify({
        followUpScore: 5,
        handledWell: true,
        coachFeedback: "Crisp explanation of doubling capacity and re-masking hashes.",
        keyTakeaway: "Mention O(n) amortized resize cost cleanly.",
      }),
      model: "gemini-2.5-flash",
    });

    const qRow = {
      id: "00000000-0000-4000-8000-000000000031",
      user_id: "user-studio-followup",
      session_id: "00000000-0000-4000-8000-000000000030",
      sequence_number: 1,
      question_text: "Explain HashMap internals.",
      skill_name: "Java",
      user_answer: "Initial answer",
      evaluation_status: "evaluated",
      depth_assessment: "Solid initial depth.",
    };

    const sRow = {
      id: "00000000-0000-4000-8000-000000000030",
      user_id: "user-studio-followup",
      category: "Java Backend",
      difficulty: "intermediate",
      status: "in_progress",
      duration_target_minutes: 3,
      created_at: "2026-12-14T00:00:00Z",
      started_at: "2026-12-14T00:00:00Z",
    };

    const eqCalls: Array<[string, unknown]> = [];
    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "interview_sessions") {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn((col: string, val: unknown) => {
            eqCalls.push([col, val]);
            return chain;
          });
          chain.single = vi.fn(async () => ({ data: sRow, error: null }));
          return chain;
        }
        if (table === "interview_questions") {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn(self);
          chain.eq = vi.fn((col: string, val: unknown) => {
            eqCalls.push([col, val]);
            return chain;
          });
          chain.order = vi.fn(async () => ({ data: [qRow], error: null }));
          chain.update = vi.fn((payload: Record<string, unknown>) => {
            Object.assign(qRow, payload);
            return chain;
          });
          chain.single = vi.fn(async () => ({ data: { ...qRow }, error: null }));
          return chain;
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as SupabaseClient;

    const service = new MockInterviewService(fakeSupabase);
    const res = await service.submitFollowUpAnswer("user-studio-followup", {
      sessionId: sRow.id,
      questionId: qRow.id,
      followUpQuestion: "What happens when load factor 0.75 is exceeded?",
      followUpAnswer: "Capacity doubles to a power of two and entries re-distribute across buckets.",
      finalizeAfter: false,
    });

    expect(geminiSpy).toHaveBeenCalledTimes(1);
    expect(res.followUpCoaching.handledWell).toBe(true);
    expect(res.followUpCoaching.followUpScore).toBe(5);
    expect(res.question.depth_assessment).toContain("[Follow-Up Drill]");
    expect(res.question.depth_assessment).toContain("Probe: What happens when load factor 0.75 is exceeded?");
    expect(eqCalls).toContainEqual(["user_id", "user-studio-followup"]);

    // Second follow-up submission on the same question is rejected before AI invocation
    await expect(
      service.submitFollowUpAnswer("user-studio-followup", {
        sessionId: sRow.id,
        questionId: qRow.id,
        followUpQuestion: "Duplicate probe?",
        followUpAnswer: "Another answer",
        finalizeAfter: false,
      })
    ).rejects.toThrow("already been recorded");
    expect(geminiSpy).toHaveBeenCalledTimes(1);
  });

  it("renders InterviewWorkspace in dark Call Studio mode with camera control and interactive follow-up stage", async () => {
    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
    }));

    const { InterviewWorkspace } = await import(
      "@/app/(app)/interview/components/interview-workspace"
    );

    const htmlEvalFollowUp = renderToStaticMarkup(
      React.createElement(InterviewWorkspace, {
        session: {
          id: "sess-studio-1",
          user_id: "u1",
          category: "Java Backend",
          difficulty: "intermediate",
          duration_target_minutes: 3,
          status: "in_progress",
          provider: "gemini",
          model: "gemini-2.5-flash",
          prompt_version: "v1",
          overall_feedback: null,
          started_at: "2026-12-14T00:00:00Z",
          completed_at: null,
          created_at: "2026-12-14T00:00:00Z",
          questions: [
            {
              id: "q-studio-1",
              user_id: "u1",
              session_id: "sess-studio-1",
              sequence_number: 1,
              question_text: "How does Spring manage @Transactional boundaries?",
              user_answer: "Spring uses AOP proxies around public methods.",
              technical_correctness: 4,
              completeness: 4,
              clarity: 4,
              practical_depth: 4,
              tradeoff_awareness: 3,
              strengths: "Accurate proxy explanation.",
              gaps: "Self-invocation caveat.",
              improved_answer: "Spring creates JDK/CGLIB proxies...",
              follow_up_question: "Why does self-invocation bypass @Transactional?",
              created_at: "2026-12-14T00:00:00Z",
              skill_name: "Spring Boot",
              topic: "Transactions",
              difficulty: "intermediate",
              score: 7.5,
              evaluation_status: "evaluated",
              follow_up_questions_json: ["Why does self-invocation bypass @Transactional?"],
            },
          ],
        },
      })
    );

    expect(htmlEvalFollowUp).toContain("AI Technical Interviewer");
    expect(htmlEvalFollowUp).toContain("Voice Call Studio Ready");
    expect(htmlEvalFollowUp).toContain("Enable Camera");
    expect(htmlEvalFollowUp).toContain("Interviewer Follow-Up Question");
    expect(htmlEvalFollowUp).toContain("Why does self-invocation bypass @Transactional?");
    expect(htmlEvalFollowUp).toContain("Submit Follow-Up");
    expect(htmlEvalFollowUp).not.toContain("bg-white");
  });

  it("detects MediaRecorder audio clip capability safely across SSR, insecure context, missing API, and supported browsers", () => {
    expect(detectAudioRecorderSupport(null).recorderSupported).toBe(false);

    vi.stubGlobal("MediaRecorder", {
      isTypeSupported: (mime: string) => mime === "audio/webm;codecs=opus",
    });

    const insecure = detectAudioRecorderSupport({
      isSecureContext: false,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
    });
    expect(insecure.recorderSupported).toBe(false);
    expect(insecure.secureContext).toBe(false);

    const noMicApi = detectAudioRecorderSupport({
      isSecureContext: true,
      navigator: {},
    });
    expect(noMicApi.recorderSupported).toBe(false);

    const supported = detectAudioRecorderSupport({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: vi.fn() } },
    });
    expect(supported.recorderSupported).toBe(true);
    expect(supported.preferredMimeType).toBe("audio/webm;codecs=opus");
  });

  it("validates transcribeAudioSchema payloads and rejects empty, oversized, or non-audio MIME inputs", () => {
    const validSessionId = "11111111-1111-4111-8111-111111111111";
    const validQuestionId = "22222222-2222-4222-8222-222222222222";

    expect(
      transcribeAudioSchema.safeParse({
        sessionId: validSessionId,
        questionId: validQuestionId,
        audioBase64: "A".repeat(32),
        mimeType: "audio/webm;codecs=opus",
      }).success
    ).toBe(true);

    expect(
      transcribeAudioSchema.safeParse({
        sessionId: validSessionId,
        questionId: validQuestionId,
        audioBase64: "A".repeat(32),
        mimeType: "audio/mp4",
      }).success
    ).toBe(true);

    expect(
      transcribeAudioSchema.safeParse({
        sessionId: validSessionId,
        questionId: validQuestionId,
        audioBase64: "short",
        mimeType: "audio/webm",
      }).success
    ).toBe(false);

    expect(
      transcribeAudioSchema.safeParse({
        sessionId: validSessionId,
        questionId: validQuestionId,
        audioBase64: "A".repeat(6_000_001),
        mimeType: "audio/webm",
      }).success
    ).toBe(false);

    expect(
      transcribeAudioSchema.safeParse({
        sessionId: validSessionId,
        questionId: validQuestionId,
        audioBase64: "A".repeat(32),
        mimeType: "application/javascript",
      }).success
    ).toBe(false);
  });

  it("normalizes audio MIME codecs and sends inlineData payload via GeminiService.transcribeAudio", async () => {
    expect(normalizeAudioMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(normalizeAudioMimeType("audio/mp4")).toBe("audio/mp4");
    expect(normalizeAudioMimeType("application/octet-stream")).toBe("audio/webm");

    const generateContent = vi.fn().mockResolvedValue({
      text: "  Spring creates a dynamic proxy around transactional beans.  ",
      candidates: [{ finishReason: "STOP" }],
      usageMetadata: {
        promptTokenCount: 120,
        candidatesTokenCount: 14,
        totalTokenCount: 134,
      },
    });

    type GeminiClientArg = NonNullable<ConstructorParameters<typeof GeminiService>[0]>["client"];
    const service = new GeminiService({
      apiKey: "test-gemini-key",
      model: "gemini-2.5-flash",
      client: { models: { generateContent } } as unknown as GeminiClientArg,
    });

    await expect(
      service.transcribeAudio({ audioBase64: "short", mimeType: "audio/webm" })
    ).rejects.toBeInstanceOf(AiServiceError);
    expect(generateContent).not.toHaveBeenCalled();

    const result = await service.transcribeAudio({
      audioBase64: "U29tZUJhc2U2NEF1ZGlvRGF0YQ==",
      mimeType: "audio/webm;codecs=opus",
      hintKeywords: "Spring Boot, @Transactional",
    });

    expect(result.text).toBe("Spring creates a dynamic proxy around transactional beans.");
    expect(generateContent).toHaveBeenCalledTimes(1);
    const callArg = generateContent.mock.calls[0]?.[0];
    expect(callArg.contents[0]).toEqual({
      inlineData: {
        data: "U29tZUJhc2U2NEF1ZGlvRGF0YQ==",
        mimeType: "audio/webm",
      },
    });
    expect(callArg.contents[1].text).toContain("Spring Boot, @Transactional");
  });

  it("enforces auth, question ownership, and Gemini transcription delegation in transcribeInterviewAudioAction", async () => {
    const validSessionId = "11111111-1111-4111-8111-111111111111";
    const validQuestionId = "22222222-2222-4222-8222-222222222222";
    const audioPayload = {
      sessionId: validSessionId,
      questionId: validQuestionId,
      audioBase64: "U29tZVZhbGlkQXVkaW9CYXNlNjREYXRh",
      mimeType: "audio/webm;codecs=opus",
    };

    let mockUser: { id: string } | null = null;
    let mockQuestionRow: { id: string; skill_name: string | null; topic: string | null } | null = null;
    const mockTranscribeAudio = vi.fn().mockResolvedValue({
      text: "Transactions roll back on unchecked exceptions by default.",
      model: "gemini-2.5-flash",
    });

    vi.doMock("@/lib/supabase/server", () => ({
      createClient: vi.fn(async () => ({
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({ data: mockQuestionRow, error: null })),
                })),
              })),
            })),
          })),
        })),
      })),
    }));

    vi.doMock("@/features/ai", async () => {
      const actual = await vi.importActual<typeof import("@/features/ai")>("@/features/ai");
      return {
        ...actual,
        geminiService: {
          ...actual.geminiService,
          transcribeAudio: mockTranscribeAudio,
        },
      };
    });

    const { transcribeInterviewAudioAction } = await import("@/features/interview/mock-actions");

    const unauthRes = await transcribeInterviewAudioAction(audioPayload);
    expect(unauthRes.success).toBe(false);
    expect(mockTranscribeAudio).not.toHaveBeenCalled();

    mockUser = { id: "user-transcribe-ownership-1" };
    mockQuestionRow = null;
    const notOwnedRes = await transcribeInterviewAudioAction(audioPayload);
    expect(notOwnedRes.success).toBe(false);
    expect(mockTranscribeAudio).not.toHaveBeenCalled();

    mockUser = { id: "user-transcribe-happy-2" };
    mockQuestionRow = {
      id: validQuestionId,
      skill_name: "Spring Boot",
      topic: "@Transactional",
    };
    const happyRes = await transcribeInterviewAudioAction(audioPayload);
    expect(happyRes).toEqual({
      success: true,
      transcript: "Transactions roll back on unchecked exceptions by default.",
    });
    expect(mockTranscribeAudio).toHaveBeenCalledTimes(1);
    expect(mockTranscribeAudio).toHaveBeenCalledWith({
      audioBase64: audioPayload.audioBase64,
      mimeType: "audio/webm;codecs=opus",
      hintKeywords: "Spring Boot, @Transactional",
    });
  });

  it("returns evaluationStatus=failed in submitAnswerAction when AI fails after claim so Retry button activates immediately", async () => {
    const validSessionId = "11111111-1111-4111-8111-111111111111";
    const validQuestionId = "22222222-2222-4222-8222-222222222222";

    vi.doMock("@/lib/supabase/server", () => ({
      createClient: vi.fn(async () => ({
        auth: {
          getUser: vi.fn(async () => ({ data: { user: { id: "user-submit-fail-1" } }, error: null })),
        },
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({ data: { evaluation_status: "failed" }, error: null })),
                })),
              })),
            })),
          })),
        })),
      })),
    }));

    vi.doMock("@/features/interview/mock-interview-service", () => ({
      MockInterviewService: vi.fn().mockImplementation(() => ({
        submitAnswer: vi.fn().mockRejectedValue(
          new Error("Gemini AI is temporarily experiencing high demand (503). Please wait a moment and retry.")
        ),
      })),
    }));

    const { submitAnswerAction } = await import("@/features/interview/mock-actions");
    const res = await submitAnswerAction({
      sessionId: validSessionId,
      questionId: validQuestionId,
      answer: "HashMap is unsynchronized and ConcurrentHashMap uses bin locking.",
      skip: false,
      deferFinalize: true,
    });

    expect(res.success).toBe(false);
    expect(res.evaluationStatus).toBe("failed");
    expect(res.error).toContain("503");

    vi.doUnmock("@/features/interview/mock-interview-service");
  });
});
