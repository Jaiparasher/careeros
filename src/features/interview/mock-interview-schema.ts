import { z } from "zod";
import {
  parseScore,
  type EvaluationFeedback,
  type MockInterviewQuestion,
  type MockInterviewSession,
} from "./interview-types";

export {
  parseScore,
  type EvaluationFeedback,
  type MockInterviewQuestion,
  type MockInterviewSession,
};

export const interviewTypeEnum = z.enum([
  "Technical",
  "DSA",
  "Java Backend",
  "Full Stack",
  "Project-Based",
  "Mixed",
]);

export const interviewDifficultyEnum = z.enum(["easy", "medium", "hard", "mixed"]);

export const createMockInterviewSchema = z.object({
  interviewType: interviewTypeEnum.default("Technical"),
  skills: z.array(z.string().trim()).optional().default([]),
  difficulty: interviewDifficultyEnum.default("medium"),
  questionCount: z.coerce.number().int().min(1).max(15).default(5),
  focusQuestionId: z.string().uuid("Invalid question ID").optional(),
  focusCategory: z.string().trim().max(100).optional(),
});

export const saveDraftAnswerSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
  questionId: z.string().uuid("Invalid question ID"),
  answer: z
    .string()
    .max(5000, "Answer cannot exceed 5,000 characters"),
});

export const submitAnswerSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
  questionId: z.string().uuid("Invalid question ID"),
  answer: z
    .string()
    .max(5000, "Answer cannot exceed 5,000 characters")
    .optional()
    .default(""),
  skip: z.boolean().optional().default(false),
  deferFinalize: z.boolean().optional().default(false),
});

export const submitFollowUpSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
  questionId: z.string().uuid("Invalid question ID"),
  followUpQuestion: z
    .string()
    .trim()
    .min(3, "Follow-up question is required")
    .max(1000, "Follow-up question is too long"),
  followUpAnswer: z
    .string()
    .trim()
    .min(1, "Please provide your follow-up explanation")
    .max(5000, "Follow-up answer cannot exceed 5,000 characters"),
  finalizeAfter: z.boolean().optional().default(false),
});

export const followUpFeedbackSchema = z.object({
  followUpScore: z.number().int().min(1).max(5),
  handledWell: z.boolean(),
  coachFeedback: z.string().trim().min(1),
  keyTakeaway: z.string().trim().min(1),
});

export const transcribeAudioSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
  questionId: z.string().uuid("Invalid question ID"),
  audioBase64: z
    .string()
    .trim()
    .min(16, "Recorded audio clip is empty.")
    .max(6_000_000, "Audio recording exceeds the maximum upload limit."),
  mimeType: z
    .string()
    .trim()
    .regex(
      /^audio\/(webm|ogg|mp4|mpeg|wav|aac|flac)(;\s*codecs=[^;\s]+)?$/i,
      "Unsupported recorded audio format."
    ),
});

export type FollowUpFeedback = z.infer<typeof followUpFeedbackSchema>;
export type SubmitFollowUpInput = z.input<typeof submitFollowUpSchema>;
export type TranscribeAudioInput = z.input<typeof transcribeAudioSchema>;

export const retryEvaluationSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
  questionId: z.string().uuid("Invalid question ID"),
});

export const finishInterviewSchema = z.object({
  sessionId: z.string().uuid("Invalid session ID"),
});

export const evaluationFeedbackSchema = z.object({
  score: z.number().min(0).max(10),
  technicalCorrectness: z.number().int().min(1).max(5),
  completeness: z.number().int().min(1).max(5),
  clarity: z.number().int().min(1).max(5),
  practicalDepth: z.number().int().min(1).max(5),
  tradeoffAwareness: z.number().int().min(1).max(5),
  correctConcepts: z.array(z.string()).default([]),
  missingConcepts: z.array(z.string()).default([]),
  incorrectStatements: z.array(z.string()).default([]),
  clarityAssessment: z.string().default(""),
  depthAssessment: z.string().default(""),
  improvementAdvice: z.string().default(""),
  idealAnswer: z.string().default(""),
  followUpQuestions: z.array(z.string()).default([]),
});

export type CreateMockInterviewInput = z.input<typeof createMockInterviewSchema>;
export type SubmitAnswerInput = z.input<typeof submitAnswerSchema>;
export type SaveDraftAnswerInput = z.input<typeof saveDraftAnswerSchema>;
export type RetryEvaluationInput = z.input<typeof retryEvaluationSchema>;
