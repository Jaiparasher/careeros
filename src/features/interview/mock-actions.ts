"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MockInterviewService } from "./mock-interview-service";
import {
  createMockInterviewSchema,
  saveDraftAnswerSchema,
  submitAnswerSchema,
  submitFollowUpSchema,
  transcribeAudioSchema,
  retryEvaluationSchema,
  finishInterviewSchema,
} from "./mock-interview-schema";
import { aiRateLimiter, geminiService } from "@/features/ai";

export async function createMockInterviewAction(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new Error("Authentication required to create a mock interview.");
  }

  const interviewType = (formData.get("interviewType") as string) || "Technical";
  const difficulty = (formData.get("difficulty") as string) || "medium";
  const questionCount = Number(formData.get("questionCount") || 5);
  const rawSkills = formData.getAll("skills") as string[];
  const rawFocusQuestionId = (formData.get("focusQuestionId") as string) || "";
  const rawFocusCategory = (formData.get("focusCategory") as string) || "";

  const parsed = createMockInterviewSchema.safeParse({
    interviewType,
    difficulty,
    questionCount,
    skills: rawSkills,
    focusQuestionId: rawFocusQuestionId.trim() || undefined,
    focusCategory: rawFocusCategory.trim() && rawFocusCategory !== "all"
      ? rawFocusCategory.trim()
      : undefined,
  });

  if (!parsed.success) {
    throw new Error(
      `Invalid interview configuration: ${parsed.error.issues.map((i) => i.message).join(", ")}`
    );
  }

  const service = new MockInterviewService(supabase);
  const session = await service.createSession(user.id, parsed.data);

  revalidatePath("/interview");
  revalidatePath("/dashboard");
  redirect(`/interview/${session.id}`);
}

export async function saveDraftAnswerAction(input: {
  sessionId: string;
  questionId: string;
  answer: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = saveDraftAnswerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues.map((i) => i.message).join(", "),
    };
  }

  try {
    const service = new MockInterviewService(supabase);
    const question = await service.saveDraftAnswer(user.id, parsed.data);
    revalidatePath(`/interview/${input.sessionId}`);
    revalidatePath("/interview");
    revalidatePath("/dashboard");
    return { success: true, question };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to save answer draft.";
    return { success: false, error: message };
  }
}

export async function submitAnswerAction(input: {
  sessionId: string;
  questionId: string;
  answer?: string;
  skip?: boolean;
  deferFinalize?: boolean;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = submitAnswerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues.map((i) => i.message).join(", "),
    };
  }

  try {
    const service = new MockInterviewService(supabase);
    const result = await service.submitAnswer(user.id, parsed.data, {
      deferFinalize: Boolean(parsed.data.deferFinalize),
    });
    revalidatePath(`/interview/${input.sessionId}`);
    revalidatePath("/interview");
    revalidatePath("/dashboard");
    return { success: true, question: result.question, session: result.session };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to evaluate answer.";
    let evaluationStatus: string | undefined;
    try {
      const { data: qRow } = await supabase
        .from("interview_questions")
        .select("evaluation_status")
        .eq("id", parsed.data.questionId)
        .eq("session_id", parsed.data.sessionId)
        .eq("user_id", user.id)
        .maybeSingle();
      evaluationStatus =
        typeof qRow?.evaluation_status === "string" ? qRow.evaluation_status : undefined;
      if (evaluationStatus === "failed") {
        revalidatePath(`/interview/${parsed.data.sessionId}`);
      }
    } catch {
      // Preserve primary evaluation error message if status lookup fails
    }
    return { success: false, error: message, evaluationStatus };
  }
}

export async function submitFollowUpAnswerAction(input: {
  sessionId: string;
  questionId: string;
  followUpQuestion: string;
  followUpAnswer: string;
  finalizeAfter?: boolean;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = submitFollowUpSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues.map((i) => i.message).join(", "),
    };
  }

  try {
    const service = new MockInterviewService(supabase);
    const result = await service.submitFollowUpAnswer(user.id, parsed.data);
    revalidatePath(`/interview/${input.sessionId}`);
    revalidatePath("/interview");
    revalidatePath("/dashboard");
    return {
      success: true,
      question: result.question,
      session: result.session,
      followUpCoaching: result.followUpCoaching,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to evaluate follow-up response.";
    return {
      success: false,
      error: message,
    };
  }
}

export async function transcribeInterviewAudioAction(input: {
  sessionId: string;
  questionId: string;
  audioBase64: string;
  mimeType: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = transcribeAudioSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues.map((i) => i.message).join(", "),
    };
  }

  // Verify question ownership before invoking Gemini transcription
  const { data: qRow, error: qErr } = await supabase
    .from("interview_questions")
    .select("id, skill_name, topic")
    .eq("id", parsed.data.questionId)
    .eq("session_id", parsed.data.sessionId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (qErr || !qRow) {
    return { success: false, error: "Interview question not found or access denied." };
  }

  const rateLimit = aiRateLimiter.check(user.id);
  if (!rateLimit.allowed) {
    return {
      success: false,
      error: `Rate limit exceeded. Wait ${rateLimit.retryAfterSeconds} seconds before transcribing.`,
    };
  }

  try {
    const hintKeywords = [qRow.skill_name, qRow.topic].filter(Boolean).join(", ");
    const aiRes = await geminiService.transcribeAudio({
      audioBase64: parsed.data.audioBase64,
      mimeType: parsed.data.mimeType,
      hintKeywords,
    });
    return {
      success: true,
      transcript: aiRes.text,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to transcribe recorded audio clip.";
    return { success: false, error: message };
  }
}

export async function retryEvaluationAction(input: {
  sessionId: string;
  questionId: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = retryEvaluationSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Invalid parameters." };
  }

  try {
    const service = new MockInterviewService(supabase);
    const result = await service.retryEvaluation(
      user.id,
      parsed.data.sessionId,
      parsed.data.questionId
    );
    revalidatePath(`/interview/${input.sessionId}`);
    revalidatePath("/interview");
    revalidatePath("/dashboard");
    return { success: true, question: result.question, session: result.session };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to re-evaluate answer.";
    return { success: false, error: message };
  }
}

export async function finishInterviewAction(sessionId: string) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: "Authentication required." };
  }

  const parsed = finishInterviewSchema.safeParse({ sessionId });
  if (!parsed.success) {
    return { success: false, error: "Invalid session ID." };
  }

  try {
    const service = new MockInterviewService(supabase);
    const session = await service.finalizeInterview(user.id, parsed.data.sessionId);
    revalidatePath(`/interview/${sessionId}`);
    revalidatePath("/interview");
    revalidatePath("/dashboard");
    return { success: true, session };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to finish interview.";
    return { success: false, error: message };
  }
}
