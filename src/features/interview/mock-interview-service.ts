import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type CreateMockInterviewInput,
  type SaveDraftAnswerInput,
  type SubmitAnswerInput,
  type SubmitFollowUpInput,
  type MockInterviewSession,
  type MockInterviewQuestion,
  type EvaluationFeedback,
  type FollowUpFeedback,
  parseScore,
} from "./mock-interview-schema";
import { computeSessionDimensionAverages } from "./practice-analytics";
import { evaluateAnswerWithGemini, evaluateFollowUpWithGemini } from "./mock-evaluator";
import { seedQuestionBankIfEmpty } from "./service";
import { aiRateLimiter, AiServiceError, geminiService } from "@/features/ai";

interface QueryResultWithMaybeSingle {
  maybeSingle?: () => Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>;
  single?: () => Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>;
}

const TYPE_SKILL_MAP: Record<string, string[]> = {
  "Java Backend": [
    "Java",
    "Spring Boot",
    "Spring Framework / Spring Core",
    "Spring Security",
    "Hibernate and JPA",
    "Microservices",
    "REST APIs",
    "SQL",
    "MySQL",
    "PostgreSQL / pgvector (project experience)",
    "Apache Kafka",
    "Docker",
    "DBMS Fundamentals",
  ],
  "Full Stack": [
    "Java",
    "Spring Boot",
    "React",
    "Next.js",
    "JavaScript",
    "TypeScript",
    "Node.js",
    "REST APIs",
    "SQL",
    "MongoDB",
    "Redux / Redux Toolkit",
  ],
  "Project-Based": [
    "Lovable AI Builder Project Deep Dive",
    "TCS E-Procurement Project Deep Dive",
    "Spring AI, RAG and Tool Calling",
    "JWT and Token Authentication",
    "WebSockets and Server-Sent Events",
    "Microservices",
    "Docker",
    "CI/CD and Deployment",
  ],
  "DSA": [
    "Java",
    "DBMS Fundamentals",
    "Low-Level Design",
    "High-Level Design",
    "Operating Systems",
    "Computer Networks",
  ],
  "Technical": [
    "Java",
    "Spring Boot",
    "SQL",
    "DBMS Fundamentals",
    "Microservices",
    "REST APIs",
    "Operating Systems",
    "Computer Networks",
    "Low-Level Design",
  ],
  "Mixed": [],
};

export { parseScore };

function selectBalancedBySkill(
  candidates: Array<Record<string, unknown>>,
  limitCount: number,
  excludeIds: Set<string>
): Array<Record<string, unknown>> {
  if (limitCount <= 0 || candidates.length === 0) {
    return [];
  }

  const deduped: Array<Record<string, unknown>> = [];
  const seen = new Set<string>(excludeIds);
  for (const candidate of candidates) {
    const id = String(candidate.id ?? "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push(candidate);
  }

  if (deduped.length === 0) {
    return [];
  }

  const questionsBySkill = new Map<string, Array<Record<string, unknown>>>();
  for (const q of deduped) {
    const skill = String(q.skill_name || "General");
    if (!questionsBySkill.has(skill)) {
      questionsBySkill.set(skill, []);
    }
    questionsBySkill.get(skill)!.push(q);
  }

  for (const [, list] of questionsBySkill.entries()) {
    list.sort(() => Math.random() - 0.5);
  }

  const skillKeys = Array.from(questionsBySkill.keys()).sort(() => Math.random() - 0.5);
  const picked: Array<Record<string, unknown>> = [];
  let round = 0;

  while (picked.length < limitCount) {
    let addedInRound = false;
    for (const skill of skillKeys) {
      const list = questionsBySkill.get(skill)!;
      if (round < list.length && picked.length < limitCount) {
        picked.push(list[round]!);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round++;
  }

  return picked;
}

export class MockInterviewService {
  private supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async fetchFilteredBankPool(
    userId: string,
    opts: {
      focusCategory?: string;
      targetSkills: string[];
      difficulty?: string;
    }
  ): Promise<Array<Record<string, unknown>>> {
    let query = this.supabase
      .from("interview_question_bank")
      .select(
        "id, skill_category, skill_name, topic, question_title, question_prompt, expected_answer_points, sample_answer, difficulty, estimated_minutes, follow_up_questions, question_type"
      )
      .eq("user_id", userId)
      .eq("is_active", true);

    if (opts.focusCategory) {
      query = query.eq("skill_category", opts.focusCategory);
    }

    if (opts.targetSkills.length > 0) {
      query = query.in("skill_name", opts.targetSkills);
    }

    if (opts.difficulty && opts.difficulty !== "mixed") {
      const diffMap: Record<string, string> = {
        easy: "basic",
        medium: "intermediate",
        hard: "advanced",
      };
      const dbDiff = diffMap[opts.difficulty] || opts.difficulty;
      query = query.eq("difficulty", dbDiff);
    }

    const { data: bankQuestions, error: bankError } = await query;
    if (bankError) {
      throw new Error(`Failed to load interview question bank: ${bankError.message}`);
    }

    return bankQuestions && bankQuestions.length > 0 ? [...bankQuestions] : [];
  }

  private async fetchFallbackBankPool(userId: string): Promise<Array<Record<string, unknown>>> {
    const { data: fallbackPool, error: fallbackError } = await this.supabase
      .from("interview_question_bank")
      .select(
        "id, skill_category, skill_name, topic, question_title, question_prompt, expected_answer_points, sample_answer, difficulty, estimated_minutes, follow_up_questions, question_type"
      )
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(50);

    if (fallbackError) {
      throw new Error(`Failed to load fallback interview questions: ${fallbackError.message}`);
    }

    return fallbackPool && fallbackPool.length > 0 ? [...fallbackPool] : [];
  }

  async createSession(
    userId: string,
    input: CreateMockInterviewInput
  ): Promise<MockInterviewSession> {
    const questionCount = Number(input.questionCount) || 5;
    const durationTarget = questionCount * 3; // ~3 mins per question

    // 1. Optional single focus question (must belong to authenticated userId)
    let focusQuestion: Record<string, unknown> | null = null;
    if (input.focusQuestionId) {
      const { data: fq, error: fqErr } = await this.supabase
        .from("interview_question_bank")
        .select("*")
        .eq("id", input.focusQuestionId)
        .eq("user_id", userId)
        .eq("is_active", true)
        .single();

      if (fqErr || !fq) {
        throw new Error("Selected question could not be found in your question bank.");
      }
      focusQuestion = fq as Record<string, unknown>;
    }

    // 2. Determine target skills & category filter
    let targetSkills = input.skills && input.skills.length > 0 ? input.skills : [];
    const focusCategory = input.focusCategory?.trim() || undefined;
    if (targetSkills.length === 0 && !focusCategory && input.interviewType) {
      targetSkills = TYPE_SKILL_MAP[input.interviewType] || [];
    }

    let filteredPool: Array<Record<string, unknown>> = [];
    let fallbackPool: Array<Record<string, unknown>> = [];

    if (!(focusQuestion && questionCount === 1)) {
      // 3. Query filtered bank pool and top up with deduplicated fallback if smaller than requested count
      filteredPool = await this.fetchFilteredBankPool(userId, {
        focusCategory,
        targetSkills,
        difficulty: input.difficulty,
      });

      if (filteredPool.length < questionCount) {
        fallbackPool = await this.fetchFallbackBankPool(userId);
      }

      // If bank is completely empty, idempotently seed starter bank items before giving up
      if (filteredPool.length === 0 && fallbackPool.length === 0 && !focusQuestion) {
        const seedRes = await seedQuestionBankIfEmpty(this.supabase, userId);
        if (seedRes.inserted > 0) {
          filteredPool = await this.fetchFilteredBankPool(userId, {
            focusCategory,
            targetSkills,
            difficulty: input.difficulty,
          });
          if (filteredPool.length < questionCount) {
            fallbackPool = await this.fetchFallbackBankPool(userId);
          }
        }
      }
    }

    // 4. Preserve focusQuestion first, then filtered matches, then deduplicated fallback top-ups
    const selectedBankQuestions: Array<Record<string, unknown>> = [];
    const selectedIds = new Set<string>();

    if (focusQuestion) {
      selectedBankQuestions.push(focusQuestion);
      selectedIds.add(String(focusQuestion.id));
    }

    const remainingAfterFocus = Math.max(0, questionCount - selectedBankQuestions.length);
    if (remainingAfterFocus > 0) {
      const primaryPicks = selectBalancedBySkill(
        filteredPool,
        remainingAfterFocus,
        selectedIds
      );
      for (const q of primaryPicks) {
        selectedIds.add(String(q.id));
        selectedBankQuestions.push(q);
      }
    }

    const remainingAfterFiltered = Math.max(0, questionCount - selectedBankQuestions.length);
    if (remainingAfterFiltered > 0 && fallbackPool.length > 0) {
      const fallbackPicks = selectBalancedBySkill(
        fallbackPool,
        remainingAfterFiltered,
        selectedIds
      );
      for (const q of fallbackPicks) {
        selectedIds.add(String(q.id));
        selectedBankQuestions.push(q);
      }
    }

    if (selectedBankQuestions.length === 0) {
      throw new Error(
        "No questions available in the interview question bank. Please seed questions first."
      );
    }

    // Map difficulty for backward-compatible check constraint ('beginner','intermediate','advanced')
    const difficultyForDb = input.difficulty === "easy"
      ? "beginner"
      : input.difficulty === "hard"
        ? "advanced"
        : "intermediate";

    const sessionCategoryLabel = focusCategory
      ? `${input.interviewType || "Practice"} (${focusCategory})`
      : input.interviewType || "Technical";

    // 5. Create interview_session row
    const sessionInsertPayload: Record<string, unknown> = {
      user_id: userId,
      category: sessionCategoryLabel,
      difficulty: difficultyForDb,
      duration_target_minutes: durationTarget,
      status: "in_progress",
      interview_type: input.interviewType || "Technical",
      selected_skills: targetSkills,
      total_questions: selectedBankQuestions.length,
      provider: "gemini",
      model: geminiService.getModel(),
      prompt_version: "mock-eval-v1",
    };

    let sessionRecord: MockInterviewSession | null = null;
    const { data: newSession, error: sessionError } = await this.supabase
      .from("interview_sessions")
      .insert(sessionInsertPayload)
      .select()
      .single();

    if (sessionError) {
      // If extended columns fail due to migration pending, try basic schema
      const fallbackPayload = {
        user_id: userId,
        category: input.interviewType || "Technical",
        difficulty: difficultyForDb,
        duration_target_minutes: durationTarget,
        status: "in_progress",
        provider: "gemini",
        model: geminiService.getModel(),
        prompt_version: "mock-eval-v1",
      };
      const { data: fallbackSession, error: fallbackError } = await this.supabase
        .from("interview_sessions")
        .insert(fallbackPayload)
        .select()
        .single();

      if (fallbackError || !fallbackSession) {
        throw new Error(`Failed to create interview session: ${fallbackError?.message || sessionError.message}`);
      }
      sessionRecord = fallbackSession as MockInterviewSession;
    } else {
      sessionRecord = newSession as MockInterviewSession;
    }

    // 5. Insert questions into interview_questions
    const questionInserts = selectedBankQuestions.map((q, idx) => ({
      user_id: userId,
      session_id: sessionRecord!.id,
      sequence_number: idx + 1,
      question_text: q.question_title ? `${q.question_title}\n\n${q.question_prompt}` : q.question_prompt,
      question_bank_id: q.id,
      skill_name: q.skill_name,
      topic: q.topic,
      difficulty: q.difficulty,
      evaluation_status: "pending",
    }));

    const { data: insertedQuestions, error: qError } = await this.supabase
      .from("interview_questions")
      .insert(questionInserts)
      .select();

    if (qError) {
      // Fallback for base columns if migration 0010 not applied yet
      const fallbackQuestions = selectedBankQuestions.map((q, idx) => ({
        user_id: userId,
        session_id: sessionRecord!.id,
        sequence_number: idx + 1,
        question_text: q.question_title ? `${q.question_title}\n\n${q.question_prompt}` : q.question_prompt,
      }));
      const { data: fbQuestions, error: fbQError } = await this.supabase
        .from("interview_questions")
        .insert(fallbackQuestions)
        .select();

      if (fbQError || !fbQuestions) {
        throw new Error(`Failed to initialize interview questions: ${fbQError?.message || qError.message}`);
      }
      sessionRecord.questions = fbQuestions as MockInterviewQuestion[];
    } else {
      sessionRecord.questions = insertedQuestions as MockInterviewQuestion[];
    }

    return sessionRecord;
  }

  async getSession(
    userId: string,
    sessionId: string
  ): Promise<MockInterviewSession | null> {
    const [{ data: session, error }, { data: questions }] = await Promise.all([
      this.supabase
        .from("interview_sessions")
        .select("*")
        .eq("id", sessionId)
        .eq("user_id", userId)
        .single(),
      this.supabase
        .from("interview_questions")
        .select("*")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .order("sequence_number", { ascending: true }),
    ]);

    if (error || !session) {
      return null;
    }

    return {
      ...session,
      questions: questions || [],
    };
  }

  async listSessions(userId: string): Promise<MockInterviewSession[]> {
    const { data: sessions, error } = await this.supabase
      .from("interview_sessions")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error || !sessions) {
      return [];
    }

    return sessions;
  }

  /**
   * Loads question-level practice records for analytics cleanly without touching Learning tables.
   */
  async listQuestionHistory(userId: string, limit = 150): Promise<MockInterviewQuestion[]> {
    const { data, error } = await this.supabase
      .from("interview_questions")
      .select(
        "id, user_id, session_id, sequence_number, question_text, user_answer, technical_correctness, completeness, clarity, practical_depth, tradeoff_awareness, question_bank_id, skill_name, topic, difficulty, score, evaluation_status, evaluated_at, created_at"
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error || !data) {
      return [];
    }

    return data as unknown as MockInterviewQuestion[];
  }

  /**
   * Persists a candidate draft answer safely without triggering Gemini AI evaluation.
   */
  async saveDraftAnswer(
    userId: string,
    input: SaveDraftAnswerInput
  ): Promise<MockInterviewQuestion> {
    const [{ data: qRecord, error: qErr }, { data: session, error: sErr }] =
      await Promise.all([
        this.supabase
          .from("interview_questions")
          .select("id, user_id, session_id, evaluation_status")
          .eq("id", input.questionId)
          .eq("session_id", input.sessionId)
          .eq("user_id", userId)
          .single(),
        this.supabase
          .from("interview_sessions")
          .select("id, status")
          .eq("id", input.sessionId)
          .eq("user_id", userId)
          .single(),
      ]);

    if (qErr || !qRecord) {
      throw new Error("Interview question not found or access denied.");
    }

    if (sErr || !session) {
      throw new Error("Interview session not found.");
    }

    if (session.status === "completed" || session.status === "abandoned") {
      throw new Error("Cannot save a draft for a completed or abandoned interview session.");
    }

    if (
      qRecord.evaluation_status === "evaluated" ||
      qRecord.evaluation_status === "skipped" ||
      qRecord.evaluation_status === "evaluating"
    ) {
      throw new Error("Cannot overwrite an evaluated, skipped, or active evaluation question.");
    }

    const trimmed = input.answer.trim();
    const { data: updated, error: updateErr } = await this.supabase
      .from("interview_questions")
      .update({
        user_answer: trimmed.length > 0 ? trimmed : null,
      })
      .eq("id", input.questionId)
      .eq("session_id", input.sessionId)
      .eq("user_id", userId)
      .select()
      .single();

    if (updateErr || !updated) {
      throw new Error(`Failed to save answer draft: ${updateErr?.message || "Unknown error"}`);
    }

    return updated as MockInterviewQuestion;
  }

  async submitAnswer(
    userId: string,
    input: SubmitAnswerInput,
    options?: { isRetry?: boolean; deferFinalize?: boolean }
  ): Promise<{ question: MockInterviewQuestion; session: MockInterviewSession }> {
    const { sessionId, questionId, answer = "", skip = false, deferFinalize = false } = input;
    const isRetry = Boolean(options?.isRetry);
    const shouldDeferFinalize = Boolean(options?.deferFinalize ?? deferFinalize);

    // 1 & 2. Fetch question and session concurrently
    const [{ data: qRecord, error: qErr }, { data: session, error: sErr }] =
      await Promise.all([
        this.supabase
          .from("interview_questions")
          .select("*")
          .eq("id", questionId)
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .single(),
        this.supabase
          .from("interview_sessions")
          .select("*")
          .eq("id", sessionId)
          .eq("user_id", userId)
          .single(),
      ]);

    if (qErr || !qRecord) {
      throw new Error("Interview question not found or access denied.");
    }

    if (sErr || !session) {
      throw new Error("Interview session not found.");
    }

    // 2b. Session status guard (M-02)
    if (session.status === "completed" || session.status === "abandoned") {
      throw new Error("Cannot submit answer to a completed or abandoned interview session.");
    }

    // 2c. Question evaluation status guard (M-02)
    if (qRecord.evaluation_status === "evaluating") {
      throw new Error("Question is currently being evaluated. Please wait.");
    }
    if (qRecord.evaluation_status === "evaluated") {
      throw new Error("Question has already been evaluated. Use retry if you wish to re-evaluate.");
    }
    if (qRecord.evaluation_status === "skipped") {
      throw new Error("Cannot submit answer to a skipped question.");
    }
    if (!isRetry && qRecord.evaluation_status === "failed") {
      throw new Error("Question evaluation previously failed. Use retry if you wish to re-evaluate.");
    }
    if (isRetry && qRecord.evaluation_status !== "failed") {
      throw new Error("Only failed evaluations can be retried.");
    }

    // 3. Fetch linked question bank entry (for rubric and expected points)
    let rubricPoints: string[] = [];
    let sampleAnswer: string | null = null;
    let skillName = qRecord.skill_name || session.category || "General";
    let topic = qRecord.topic || "";

    if (qRecord.question_bank_id) {
      const res = await this.supabase
        .from("interview_question_bank")
        .select("expected_answer_points, sample_answer, skill_name, topic, follow_up_questions")
        .eq("id", qRecord.question_bank_id)
        .single();

      const bankEntry = res?.data;
      if (bankEntry) {
        rubricPoints = Array.isArray(bankEntry.expected_answer_points)
          ? bankEntry.expected_answer_points
          : [];
        sampleAnswer = bankEntry.sample_answer;
        skillName = bankEntry.skill_name || skillName;
        topic = bankEntry.topic || topic;
      }
    }

    // 4. Handle SKIP
    if (skip) {
      const updateData: Record<string, unknown> = {
        user_answer: "[Skipped by candidate]",
        score: 0,
        technical_correctness: 1,
        completeness: 1,
        clarity: 1,
        practical_depth: 1,
        tradeoff_awareness: 1,
        strengths: "None - question skipped.",
        gaps: "Question was skipped by candidate.",
        improved_answer: sampleAnswer || "Review expected technical points.",
        evaluation_status: "skipped",
        evaluated_at: new Date().toISOString(),
      };

      // Atomic conditional update: only update if still pending or failed
      const skipQuery = this.supabase
        .from("interview_questions")
        .update(updateData)
        .eq("id", questionId)
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .select();

      const skipExecutor = skipQuery as unknown as QueryResultWithMaybeSingle;
      const { data: qRes, error: uErr } =
        typeof skipExecutor.maybeSingle === "function"
          ? await skipExecutor.maybeSingle()
          : typeof skipExecutor.single === "function"
            ? await skipExecutor.single()
            : await (skipQuery as unknown as Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>);

      if (uErr || !qRes) {
        const { data: checkQ } = await this.supabase
          .from("interview_questions")
          .select("evaluation_status")
          .eq("id", questionId)
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .single();

        if (checkQ?.evaluation_status === "evaluating") {
          throw new Error("Question is currently being evaluated. Please wait.");
        }
        if (checkQ?.evaluation_status === "evaluated") {
          throw new Error("Question has already been evaluated. Use retry if you wish to re-evaluate.");
        }
        if (checkQ?.evaluation_status === "skipped") {
          throw new Error("Cannot submit answer to a skipped question.");
        }
        throw new Error(`Failed to update skipped question: ${uErr?.message || "Concurrent update conflict."}`);
      }

      const updatedSession = await this.checkAndFinalizeSession(userId, sessionId);
      return { question: qRes as unknown as MockInterviewQuestion, session: updatedSession };
    }

    // 5. Handle SUBMIT ANSWER (or RETRY)
    // Atomic state claim: only ONE request can transition from eligible status to 'evaluating'
    // - A new submission may claim only an initial pending question (or NULL for legacy rows).
    // - A retry may claim only a failed question.
    // - A question already evaluating, evaluated, or skipped must never be claimed.
    let claimQuery = this.supabase
      .from("interview_questions")
      .update({
        user_answer: answer.trim(),
        evaluation_status: "evaluating",
      })
      .eq("id", questionId)
      .eq("session_id", sessionId)
      .eq("user_id", userId);

    if (isRetry) {
      // Retries can ONLY claim questions in 'failed' status
      claimQuery = claimQuery.eq("evaluation_status", "failed");
    } else if (qRecord.evaluation_status === null) {
      // Legacy pre-migration row where evaluation_status is NULL
      claimQuery =
        typeof claimQuery.is === "function"
          ? claimQuery.is("evaluation_status", null)
          : claimQuery.eq("evaluation_status", null as unknown as string);
    } else {
      // Normal submission can ONLY claim questions in 'pending' status
      claimQuery = claimQuery.eq("evaluation_status", "pending");
    }

    const claimExecutor = claimQuery.select() as unknown as QueryResultWithMaybeSingle;
    const { data: claimedRecord, error: claimErr } =
      typeof claimExecutor.maybeSingle === "function"
        ? await claimExecutor.maybeSingle()
        : typeof claimExecutor.single === "function"
          ? await claimExecutor.single()
          : await (claimQuery as unknown as Promise<{ data: Record<string, unknown> | null; error: { message?: string } | null }>);

    if (claimErr || !claimedRecord) {
      // Concurrency check: another concurrent request claimed or completed the question
      const { data: freshQ } = await this.supabase
        .from("interview_questions")
        .select("evaluation_status")
        .eq("id", questionId)
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .single();

      if (freshQ?.evaluation_status === "evaluating") {
        throw new Error("Question is currently being evaluated. Please wait.");
      }
      if (freshQ?.evaluation_status === "evaluated") {
        throw new Error("Question has already been evaluated. Use retry if you wish to re-evaluate.");
      }
      if (freshQ?.evaluation_status === "skipped") {
        throw new Error("Cannot submit answer to a skipped question.");
      }
      throw new Error(isRetry ? "Only failed evaluations can be retried." : "Question is not eligible for evaluation.");
    }

    let evaluation: EvaluationFeedback;
    try {
      const rateLimit = aiRateLimiter.check(userId);
      if (!rateLimit.allowed) {
        throw new AiServiceError(
          `Rate limit exceeded. Please wait ${rateLimit.retryAfterSeconds} seconds before retrying.`,
          "RATE_LIMITED",
          429
        );
      }

      evaluation = await evaluateAnswerWithGemini({
        questionText: qRecord.question_text,
        skillName,
        topic,
        expectedAnswerPoints: rubricPoints,
        sampleAnswer,
        userAnswer: answer.trim(),
      });
    } catch (err: unknown) {
      // Mark as failed so user can see retry button
      await this.supabase
        .from("interview_questions")
        .update({
          evaluation_status: "failed",
        })
        .eq("id", questionId)
        .eq("user_id", userId);

      throw err;
    }

    // Format strengths and gaps for database storage
    const strengthsText = evaluation.correctConcepts.length > 0
      ? evaluation.correctConcepts.join("; ")
      : "Basic response attempted.";

    const gapsText = [
      ...evaluation.missingConcepts.map((m) => `Missing: ${m}`),
      ...evaluation.incorrectStatements.map((i) => `Correction: ${i}`),
    ].join("; ") || "Minor refinements only.";

    const primaryFollowUp =
      evaluation.followUpQuestions[0] ||
      "How would you handle edge cases for this implementation in production?";

    const fullUpdatePayload: Record<string, unknown> = {
      user_answer: answer.trim(),
      score: evaluation.score,
      technical_correctness: evaluation.technicalCorrectness,
      completeness: evaluation.completeness,
      clarity: evaluation.clarity,
      practical_depth: evaluation.practicalDepth,
      tradeoff_awareness: evaluation.tradeoffAwareness,
      strengths: strengthsText,
      gaps: gapsText,
      improved_answer: evaluation.idealAnswer,
      follow_up_question: primaryFollowUp,
      incorrect_statements: evaluation.incorrectStatements.join("; "),
      clarity_assessment: evaluation.clarityAssessment,
      depth_assessment: evaluation.depthAssessment,
      improvement_advice: evaluation.improvementAdvice,
      follow_up_questions_json: evaluation.followUpQuestions,
      evaluation_status: "evaluated",
      evaluated_at: new Date().toISOString(),
    };

    const { data: evaluatedQuestion, error: evalErr } = await this.supabase
      .from("interview_questions")
      .update(fullUpdatePayload)
      .eq("id", questionId)
      .eq("user_id", userId)
      .select()
      .single();

    if (evalErr) {
      // If extended columns error, update base columns
      const basePayload = {
        user_answer: answer.trim(),
        technical_correctness: evaluation.technicalCorrectness,
        completeness: evaluation.completeness,
        clarity: evaluation.clarity,
        practical_depth: evaluation.practicalDepth,
        tradeoff_awareness: evaluation.tradeoffAwareness,
        strengths: strengthsText,
        gaps: gapsText,
        improved_answer: evaluation.idealAnswer,
        follow_up_question: primaryFollowUp,
      };
      const { data: baseQ, error: baseErr } = await this.supabase
        .from("interview_questions")
        .update(basePayload)
        .eq("id", questionId)
        .eq("user_id", userId)
        .select()
        .single();

      if (baseErr || !baseQ) {
        throw new Error(`Failed to persist evaluation: ${baseErr?.message || evalErr.message}`);
      }
      const updatedSession = shouldDeferFinalize
        ? (await this.getSession(userId, sessionId))!
        : await this.checkAndFinalizeSession(userId, sessionId);
      const enrichedBaseQ = {
        ...baseQ,
        score: evaluation.score,
        evaluation_status: "evaluated",
        incorrect_statements: evaluation.incorrectStatements.join("; "),
        clarity_assessment: evaluation.clarityAssessment,
        depth_assessment: evaluation.depthAssessment,
        improvement_advice: evaluation.improvementAdvice,
        follow_up_questions_json: evaluation.followUpQuestions,
        evaluated_at: new Date().toISOString(),
      };
      return { question: enrichedBaseQ as MockInterviewQuestion, session: updatedSession };
    }

    const updatedSession = shouldDeferFinalize
      ? (await this.getSession(userId, sessionId))!
      : await this.checkAndFinalizeSession(userId, sessionId);
    return {
      question: evaluatedQuestion as MockInterviewQuestion,
      session: updatedSession,
    };
  }

  /**
   * Evaluates and persists a candidate's spoken/typed response to an AI follow-up probe
   * inside `depth_assessment` without mutating rubric averages or requiring a DB migration.
   */
  async submitFollowUpAnswer(
    userId: string,
    input: SubmitFollowUpInput
  ): Promise<{
    question: MockInterviewQuestion;
    session: MockInterviewSession;
    followUpCoaching: FollowUpFeedback;
  }> {
    const rateLimit = aiRateLimiter.check(userId);
    if (!rateLimit.allowed) {
      throw new AiServiceError(
        `Rate limit exceeded. Please wait ${rateLimit.retryAfterSeconds} seconds before retrying.`,
        "RATE_LIMITED",
        429
      );
    }

    const [{ data: session, error: sErr }, { data: qRecord, error: qErr }] =
      await Promise.all([
        this.supabase
          .from("interview_sessions")
          .select("id, status, category")
          .eq("id", input.sessionId)
          .eq("user_id", userId)
          .single(),
        this.supabase
          .from("interview_questions")
          .select("*")
          .eq("id", input.questionId)
          .eq("session_id", input.sessionId)
          .eq("user_id", userId)
          .single(),
      ]);

    if (sErr || !session) {
      throw new Error("Interview session not found.");
    }

    if (session.status === "completed" || session.status === "abandoned") {
      throw new Error("Cannot submit a follow-up to a completed or abandoned interview session.");
    }

    if (qErr || !qRecord) {
      throw new Error("Interview question not found or access denied.");
    }

    if (qRecord.evaluation_status !== "evaluated") {
      throw new Error("Follow-up responses can only be submitted after the main answer is evaluated.");
    }

    const existingDepth = typeof qRecord.depth_assessment === "string" ? qRecord.depth_assessment : "";
    if (existingDepth.includes("[Follow-Up Drill]")) {
      throw new Error("A follow-up drill response has already been recorded for this question.");
    }

    const coaching = await evaluateFollowUpWithGemini({
      originalQuestion: qRecord.question_text,
      skillName: qRecord.skill_name || session.category || "Technical",
      followUpQuestion: input.followUpQuestion,
      followUpAnswer: input.followUpAnswer,
    });

    const drillBlock = [
      "[Follow-Up Drill]",
      `Probe: ${input.followUpQuestion.trim()}`,
      `Response: ${input.followUpAnswer.trim()}`,
      `Coach (${coaching.handledWell ? "Handled Well" : "Needs Depth"} • ${coaching.followUpScore}/5): ${coaching.coachFeedback} Key takeaway: ${coaching.keyTakeaway}`,
    ].join("\n");

    const updatedDepth = existingDepth.trim().length > 0
      ? `${existingDepth.trim()}\n\n${drillBlock}`
      : drillBlock;

    const { data: updatedQ, error: uErr } = await this.supabase
      .from("interview_questions")
      .update({
        depth_assessment: updatedDepth,
      })
      .eq("id", input.questionId)
      .eq("session_id", input.sessionId)
      .eq("user_id", userId)
      .select()
      .single();

    if (uErr || !updatedQ) {
      throw new Error(`Failed to save follow-up drill response: ${uErr?.message || "Unknown error"}`);
    }

    const updatedSession = input.finalizeAfter
      ? await this.finalizeInterview(userId, input.sessionId)
      : (await this.getSession(userId, input.sessionId))!;

    return {
      question: updatedQ as MockInterviewQuestion,
      session: updatedSession,
      followUpCoaching: coaching,
    };
  }

  async retryEvaluation(
    userId: string,
    sessionId: string,
    questionId: string
  ): Promise<{ question: MockInterviewQuestion; session: MockInterviewSession }> {
    // 1. Rate limiter check (M-01) - reject rate-limited retry upfront before ANY DB mutation or AI call
    const rateLimit = aiRateLimiter.check(userId);
    if (!rateLimit.allowed) {
      throw new AiServiceError(
        `Rate limit exceeded. Please wait ${rateLimit.retryAfterSeconds} seconds before retrying.`,
        "RATE_LIMITED",
        429
      );
    }

    // 2 & 3. Fetch session and question concurrently (M-02)
    const [{ data: session, error: sErr }, { data: qRecord, error: qErr }] =
      await Promise.all([
        this.supabase
          .from("interview_sessions")
          .select("id, status")
          .eq("id", sessionId)
          .eq("user_id", userId)
          .single(),
        this.supabase
          .from("interview_questions")
          .select("*")
          .eq("id", questionId)
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .single(),
      ]);

    if (sErr || !session) {
      throw new Error("Interview session not found.");
    }

    if (session.status === "completed" || session.status === "abandoned") {
      throw new Error("Cannot retry evaluation on a completed or abandoned interview session.");
    }

    if (qErr || !qRecord || !qRecord.user_answer) {
      throw new Error("No submitted answer found to retry.");
    }

    if (qRecord.evaluation_status === "skipped") {
      throw new Error("Cannot retry evaluation on a skipped question.");
    }

    if (qRecord.evaluation_status !== "failed") {
      throw new Error("Only failed evaluations can be retried.");
    }

    // 4. Concurrency-safe retry delegation (M-02)
    // Directly delegate to submitAnswer with isRetry: true.
    // submitAnswer will atomically transition evaluation_status from 'failed' -> 'evaluating'.
    return this.submitAnswer(
      userId,
      {
        sessionId,
        questionId,
        answer: qRecord.user_answer,
        skip: false,
      },
      { isRetry: true }
    );
  }

  async checkAndFinalizeSession(
    userId: string,
    sessionId: string
  ): Promise<MockInterviewSession> {
    const session = await this.getSession(userId, sessionId);
    if (!session || !session.questions || session.questions.length === 0) {
      return session!;
    }

    // Check if all questions are either evaluated or skipped
    const allCompleted = session.questions.every(
      (q) =>
        q.user_answer !== null &&
        (q.evaluation_status === "evaluated" || q.evaluation_status === "skipped")
    );

    if (allCompleted && session.status !== "completed") {
      return this.finalizeInterview(userId, sessionId, session);
    }

    return session;
  }

  async finalizeInterview(
    userId: string,
    sessionId: string,
    preloadedSession?: MockInterviewSession
  ): Promise<MockInterviewSession> {
    const session = preloadedSession ?? (await this.getSession(userId, sessionId));
    if (!session || !session.questions) {
      throw new Error("Session not found.");
    }

    if (session.status === "completed") {
      return session;
    }
    if (session.status === "abandoned") {
      throw new Error("Cannot finalize an abandoned interview session.");
    }

    const questions = session.questions;
    let totalScore = 0;
    let scoredCount = 0;
    let attemptedCount = 0;
    let skippedCount = 0;

    const skillScores = new Map<string, { total: number; count: number }>();

    for (const q of questions) {
      const skill = q.skill_name || session.category || "General";
      if (!skillScores.has(skill)) {
        skillScores.set(skill, { total: 0, count: 0 });
      }

      if (q.user_answer === "[Skipped by candidate]" || q.evaluation_status === "skipped") {
        skippedCount++;
      } else if (
        q.evaluation_status === "evaluated" ||
        (q.user_answer &&
          q.evaluation_status !== "pending" &&
          q.evaluation_status !== "evaluating" &&
          q.evaluation_status !== "failed")
      ) {
        attemptedCount++;
        // Parse score safely (handles both number and PostgreSQL numeric(4,2) string)
        const parsedScore = parseScore(q.score);
        const qScore =
          parsedScore !== null
            ? parsedScore
            : q.technical_correctness
              ? ((Number(q.technical_correctness) +
                Number(q.completeness || 3) +
                Number(q.clarity || 3) +
                Number(q.practical_depth || 3) +
                Number(q.tradeoff_awareness || 3)) / 25) * 10
              : 0;

        totalScore += qScore;
        scoredCount++;
        const sEntry = skillScores.get(skill)!;
        sEntry.total += qScore;
        sEntry.count++;
      }
    }

    const overallScore = scoredCount > 0 ? Number((totalScore / scoredCount).toFixed(1)) : null;
    const overallPercentage =
      overallScore !== null ? Math.round((overallScore / 10) * 100) : 0;
    const dimensionAverages = computeSessionDimensionAverages(questions);

    const skillBreakdown = Array.from(skillScores.entries()).map(([skill, data]) => ({
      skill,
      averageScore: data.count > 0 ? Number((data.total / data.count).toFixed(1)) : 0,
      questionCount: data.count,
    }));

    const strongAreas = skillBreakdown
      .filter((s) => s.averageScore >= 7.0 && s.questionCount > 0)
      .map((s) => s.skill);

    const weakAreas = skillBreakdown
      .filter((s) => s.averageScore < 7.0 && s.questionCount > 0)
      .map((s) => s.skill);

    const recommendedRevisions = questions
      .filter((q) => {
        if (q.evaluation_status !== "evaluated" && q.evaluation_status !== "skipped") {
          return false;
        }
        const parsed = parseScore(q.score);
        const qScore = parsed !== null ? parsed : (Number(q.technical_correctness) || 0) * 2;
        return qScore < 7;
      })
      .map((q) => ({
        topic: q.topic || q.question_text.slice(0, 40),
        skill: q.skill_name || session.category,
        reason: q.gaps || "Needs revision based on interview evaluation.",
      }))
      .slice(0, 5);

    const summaryJson = {
      overallPercentage,
      scoredCount,
      attemptedCount,
      skippedCount,
      unansweredCount: Math.max(0, questions.length - (attemptedCount + skippedCount)),
      dimensionAverages,
      skillBreakdown,
      strongAreas,
      weakAreas,
      recommendedRevisions,
    };

    const overallFeedback =
      overallScore !== null
        ? `Interview finished with an overall score of ${overallScore}/10 (${overallPercentage}%). ${strongAreas.length > 0
          ? `Demonstrated solid competency in: ${strongAreas.join(", ")}. `
          : ""
        }${weakAreas.length > 0
          ? `Targeted areas for improvement: ${weakAreas.join(", ")}.`
          : "Consistent performance across evaluated questions."
        }`
        : "Interview finished with no evaluated answers yet. Practice and submit an answer to receive rubric scoring and feedback.";

    // Update session
    const updatePayload: Record<string, unknown> = {
      status: "completed",
      completed_at: new Date().toISOString(),
      overall_feedback: overallFeedback,
      overall_score: overallScore,
      summary_json: summaryJson,
    };

    const { error: finalizeErr } = await this.supabase
      .from("interview_sessions")
      .update(updatePayload)
      .eq("id", sessionId)
      .eq("user_id", userId);

    if (finalizeErr) {
      // Base fallback if extended columns fail
      await this.supabase
        .from("interview_sessions")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          overall_feedback: overallFeedback,
        })
        .eq("id", sessionId)
        .eq("user_id", userId);
    }

    return (await this.getSession(userId, sessionId))!;
  }
}
