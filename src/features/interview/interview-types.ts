/**
 * Zero-dependency interview domain types and score parser.
 * Kept separate from Zod schemas so client components do not bundle Zod runtime code.
 */
export function parseScore(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "") return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0 || num > 10) return null;
    return num;
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val < 0 || val > 10) return null;
    return val;
  }
  return null;
}

export interface EvaluationFeedback {
  score: number;
  technicalCorrectness: number;
  completeness: number;
  clarity: number;
  practicalDepth: number;
  tradeoffAwareness: number;
  correctConcepts: string[];
  missingConcepts: string[];
  incorrectStatements: string[];
  clarityAssessment: string;
  depthAssessment: string;
  improvementAdvice: string;
  idealAnswer: string;
  followUpQuestions: string[];
}

export interface MockInterviewQuestion {
  id: string;
  user_id: string;
  session_id: string;
  sequence_number: number;
  question_text: string;
  user_answer: string | null;
  technical_correctness: number | null;
  completeness: number | null;
  clarity: number | null;
  practical_depth: number | null;
  tradeoff_awareness: number | null;
  strengths: string | null;
  gaps: string | null;
  improved_answer: string | null;
  follow_up_question: string | null;
  created_at: string;
  question_bank_id?: string | null;
  question_type?: string | null;
  skill_name?: string | null;
  topic?: string | null;
  difficulty?: string | null;
  score?: number | null;
  incorrect_statements?: string | null;
  clarity_assessment?: string | null;
  depth_assessment?: string | null;
  improvement_advice?: string | null;
  follow_up_questions_json?: string[] | null;
  evaluation_status?: "pending" | "evaluating" | "evaluated" | "skipped" | "failed";
  evaluated_at?: string | null;
}

export interface MockInterviewSession {
  id: string;
  user_id: string;
  category: string;
  difficulty: string;
  duration_target_minutes: number | null;
  status: "in_progress" | "completed" | "abandoned";
  provider: string | null;
  model: string | null;
  prompt_version: string | null;
  overall_feedback: string | null;
  started_at: string;
  completed_at: string | null;
  created_at: string;
  interview_type?: string;
  selected_skills?: string[];
  total_questions?: number;
  overall_score?: number | null;
  summary_json?: {
    overallPercentage: number;
    scoredCount?: number;
    attemptedCount: number;
    skippedCount: number;
    unansweredCount: number;
    dimensionAverages?: {
      technical_correctness: number | null;
      completeness: number | null;
      clarity: number | null;
      practical_depth: number | null;
      tradeoff_awareness: number | null;
    };
    skillBreakdown: {
      skill: string;
      averageScore: number;
      questionCount: number;
    }[];
    strongAreas: string[];
    weakAreas: string[];
    recommendedRevisions: {
      topic: string;
      skill: string;
      reason: string;
    }[];
  } | null;
  questions?: MockInterviewQuestion[];
}
