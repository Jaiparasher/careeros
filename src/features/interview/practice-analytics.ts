import {
  parseScore,
  type MockInterviewQuestion,
  type MockInterviewSession,
} from "./interview-types";

export type RubricDimensionKey =
  | "technical_correctness"
  | "completeness"
  | "clarity"
  | "practical_depth"
  | "tradeoff_awareness";

export interface RubricDimensionDefinition {
  key: RubricDimensionKey;
  label: string;
  shortLabel: string;
}

export const RUBRIC_DIMENSIONS: readonly RubricDimensionDefinition[] = [
  {
    key: "technical_correctness",
    label: "Technical Correctness",
    shortLabel: "Correctness",
  },
  {
    key: "completeness",
    label: "Completeness",
    shortLabel: "Completeness",
  },
  {
    key: "clarity",
    label: "Verbal Clarity",
    shortLabel: "Clarity",
  },
  {
    key: "practical_depth",
    label: "Practical Depth",
    shortLabel: "Depth",
  },
  {
    key: "tradeoff_awareness",
    label: "Trade-off Awareness",
    shortLabel: "Trade-offs",
  },
];

export interface DimensionAverageStat {
  key: RubricDimensionKey;
  label: string;
  shortLabel: string;
  average: number | null;
  sampleCount: number;
}

export interface SessionDimensionAverages {
  technical_correctness: number | null;
  completeness: number | null;
  clarity: number | null;
  practical_depth: number | null;
  tradeoff_awareness: number | null;
}

export interface WeakArticulationTopic {
  topic: string;
  skill: string;
  averageScore: number;
  questionCount: number;
  questionBankId: string | null;
  sessionId: string;
}

export interface RecentScoredSession {
  id: string;
  category: string;
  difficulty: string;
  date: string;
  score: number | null;
  evaluatedCount: number;
}

export interface InterviewPracticeSummary {
  totalSessions: number;
  completedSessions: number;
  inProgressSessions: number;
  evaluatedAnswers: number;
  skippedAnswers: number;
  pendingDrafts: number;
  unansweredAnswers: number;
  draftOrPendingAnswers: number;
  practiceDates: string[];
  dimensionStats: DimensionAverageStat[];
  weakestDimensions: DimensionAverageStat[];
  weakTopics: WeakArticulationTopic[];
  recentScoredSessions: RecentScoredSession[];
}

function isValidRubricScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 5;
}

/**
 * Computes average 1–5 ratings across evaluated questions only.
 * Never fabricates scores when a dimension has 0 evaluated ratings (`null`).
 */
export function computeSessionDimensionAverages(
  questions: Array<
    Pick<
      MockInterviewQuestion,
      | "evaluation_status"
      | "technical_correctness"
      | "completeness"
      | "clarity"
      | "practical_depth"
      | "tradeoff_awareness"
    >
  >
): SessionDimensionAverages {
  const evaluated = questions.filter((q) => q.evaluation_status === "evaluated");

  const calc = (key: RubricDimensionKey): number | null => {
    const vals = evaluated
      .map((q) => q[key])
      .filter((v): v is number => isValidRubricScore(v));
    if (vals.length === 0) return null;
    const sum = vals.reduce((acc, v) => acc + v, 0);
    return Number((sum / vals.length).toFixed(1));
  };

  return {
    technical_correctness: calc("technical_correctness"),
    completeness: calc("completeness"),
    clarity: calc("clarity"),
    practical_depth: calc("practical_depth"),
    tradeoff_awareness: calc("tradeoff_awareness"),
  };
}

/**
 * Aggregates interview practice metrics purely from existing `interview_sessions`
 * and `interview_questions` rows without mixing course completion or topic mastery,
 * and without inventing synthetic percentage gains.
 */
export function computeInterviewPracticeSummary(
  sessions: MockInterviewSession[],
  questions: MockInterviewQuestion[]
): InterviewPracticeSummary {
  const uniqueQuestionMap = new Map<string, MockInterviewQuestion>();
  for (const q of questions) {
    if (!uniqueQuestionMap.has(q.id)) {
      uniqueQuestionMap.set(q.id, q);
    }
  }
  const dedupedQuestions = Array.from(uniqueQuestionMap.values());

  const completedSessions = sessions.filter((s) => s.status === "completed").length;
  const inProgressSessions = sessions.filter((s) => s.status === "in_progress").length;

  const evaluatedQuestions = dedupedQuestions.filter((q) => q.evaluation_status === "evaluated");
  const skippedQuestions = dedupedQuestions.filter(
    (q) => q.evaluation_status === "skipped" || q.user_answer === "[Skipped by candidate]"
  );
  const nonTerminal = dedupedQuestions.filter(
    (q) =>
      q.evaluation_status !== "evaluated" &&
      q.evaluation_status !== "skipped" &&
      q.user_answer !== "[Skipped by candidate]"
  );
  const pendingDraftsList = nonTerminal.filter(
    (q) => typeof q.user_answer === "string" && q.user_answer.trim().length > 0
  );
  const unansweredList = nonTerminal.filter(
    (q) => !q.user_answer || q.user_answer.trim().length === 0
  );

  const practiceDateSet = new Set<string>();
  for (const s of sessions) {
    const raw = s.completed_at || s.started_at || s.created_at;
    if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
      practiceDateSet.add(raw.slice(0, 10));
    }
  }
  for (const q of evaluatedQuestions) {
    if (typeof q.evaluated_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(q.evaluated_at)) {
      practiceDateSet.add(q.evaluated_at.slice(0, 10));
    }
  }
  const practiceDates = Array.from(practiceDateSet).sort((a, b) => b.localeCompare(a));

  const dimensionStats: DimensionAverageStat[] = RUBRIC_DIMENSIONS.map((dim) => {
    const vals = evaluatedQuestions
      .map((q) => q[dim.key])
      .filter((v): v is number => isValidRubricScore(v));
    const average =
      vals.length > 0
        ? Number((vals.reduce((sum, v) => sum + v, 0) / vals.length).toFixed(1))
        : null;
    return {
      key: dim.key,
      label: dim.label,
      shortLabel: dim.shortLabel,
      average,
      sampleCount: vals.length,
    };
  });

  const weakestDimensions = dimensionStats
    .filter((d) => d.average !== null && d.average < 3.8)
    .sort((a, b) => (a.average ?? 5) - (b.average ?? 5));

  // Aggregate evaluated questions scoring below 7.0 by skill+topic
  const weakTopicMap = new Map<
    string,
    {
      topic: string;
      skill: string;
      totalScore: number;
      count: number;
      questionBankId: string | null;
      sessionId: string;
    }
  >();

  for (const q of evaluatedQuestions) {
    let numericScore = parseScore(q.score);
    if (numericScore === null && typeof q.technical_correctness === "number") {
      numericScore = Number(
        (
          ((Number(q.technical_correctness) +
            Number(q.completeness || 3) +
            Number(q.clarity || 3) +
            Number(q.practical_depth || 3) +
            Number(q.tradeoff_awareness || 3)) /
            25) *
          10
        ).toFixed(1)
      );
    }
    if (numericScore === null) continue;

    const skill = (q.skill_name || "General").trim();
    const topic = (q.topic || q.question_text.split("\n")[0] || "Concept").trim();
    const key = `${skill.toLowerCase()}:::${topic.toLowerCase()}`;

    const entry = weakTopicMap.get(key) ?? {
      topic,
      skill,
      totalScore: 0,
      count: 0,
      questionBankId: q.question_bank_id ?? null,
      sessionId: q.session_id,
    };
    entry.totalScore += numericScore;
    entry.count += 1;
    if (!entry.questionBankId && q.question_bank_id) {
      entry.questionBankId = q.question_bank_id;
    }
    weakTopicMap.set(key, entry);
  }

  const weakTopics: WeakArticulationTopic[] = Array.from(weakTopicMap.values())
    .map((entry) => ({
      topic: entry.topic,
      skill: entry.skill,
      averageScore: Number((entry.totalScore / entry.count).toFixed(1)),
      questionCount: entry.count,
      questionBankId: entry.questionBankId,
      sessionId: entry.sessionId,
    }))
    .filter((item) => item.averageScore < 7.0)
    .sort((a, b) => a.averageScore - b.averageScore)
    .slice(0, 5);

  const questionsBySession = new Map<string, number>();
  for (const q of evaluatedQuestions) {
    questionsBySession.set(q.session_id, (questionsBySession.get(q.session_id) ?? 0) + 1);
  }

  const recentScoredSessions: RecentScoredSession[] = sessions
    .filter((s) => s.status === "completed")
    .slice(0, 8)
    .map((s) => {
      const scoredCnt = s.summary_json?.scoredCount ?? s.summary_json?.attemptedCount;
      const isUnscored = scoredCnt === 0;
      const score = isUnscored ? null : parseScore(s.overall_score);
      const dateRaw = s.completed_at || s.created_at;
      const date =
        typeof dateRaw === "string" && /^\d{4}-\d{2}-\d{2}/.test(dateRaw)
          ? dateRaw.slice(0, 10)
          : "";
      return {
        id: s.id,
        category: s.category,
        difficulty: s.difficulty,
        date,
        score,
        evaluatedCount: questionsBySession.get(s.id) ?? 0,
      };
    });

  return {
    totalSessions: sessions.length,
    completedSessions,
    inProgressSessions,
    evaluatedAnswers: evaluatedQuestions.length,
    skippedAnswers: skippedQuestions.length,
    pendingDrafts: pendingDraftsList.length,
    unansweredAnswers: unansweredList.length,
    draftOrPendingAnswers: nonTerminal.length,
    practiceDates,
    dimensionStats,
    weakestDimensions,
    weakTopics,
    recentScoredSessions,
  };
}
