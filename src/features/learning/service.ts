import type { SupabaseClient } from "@supabase/supabase-js";
import type { UpdateModuleProgressInput, UpdateTopicAssessmentInput } from "./schema";
import catalogData from "../../../seed-data/interview-skills-catalog.json";
import { summarizeCourseProgress } from "./curriculum";

const LEARNING_MODULE_COLUMNS = [
  "id",
  "user_id",
  "course_key",
  "module_key",
  "course_name",
  "provider",
  "module_number",
  "title",
  "completion_percent",
  "notes",
  "resource_url",
  "last_studied_at",
  "created_at",
  "updated_at",
].join(", ");

const LEARNING_TOPIC_COLUMNS = [
  "id",
  "user_id",
  "name",
  "category",
  "priority",
  "confidence_score",
  "assessment_status",
  "interview_ready",
  "evidence_notes",
  "last_revised_at",
  "next_revision_at",
  "created_at",
  "updated_at",
].join(", ");

export interface LearningModule {
  id: string;
  user_id: string;
  course_key: string;
  module_key: string;
  course_name: string;
  provider: string | null;
  module_number: number;
  title: string;
  completion_percent: number;
  notes: string | null;
  resource_url: string | null;
  last_studied_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LearningTopic {
  id: string;
  user_id: string;
  name: string;
  category: string;
  priority: "low" | "medium" | "high";
  confidence_score: number | null;
  assessment_status: "not_assessed" | "needs_work" | "progressing" | "strong";
  interview_ready: boolean | null;
  evidence_notes: string | null;
  last_revised_at: string | null;
  next_revision_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function getUserModules(
  supabase: SupabaseClient,
  userId: string
): Promise<LearningModule[]> {
  const { data, error } = await supabase
    .from("learning_modules")
    .select(LEARNING_MODULE_COLUMNS)
    .eq("user_id", userId)
    .order("module_number", { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LearningModule[];
}

export interface DashboardModuleSummary {
  module_number: number;
  title: string;
  completion_percent: number;
}

export interface DashboardCourseProgress {
  modules: DashboardModuleSummary[];
  aggregateProgress: number;
  totalModules: number;
  completedCount: number;
  inProgressCount: number;
  notStartedCount: number;
  inProgressModule: DashboardModuleSummary | null;
  error: string | null;
}

export async function getDashboardCourseProgress(
  supabase: SupabaseClient,
  userId: string
): Promise<DashboardCourseProgress> {
  const { data, error } = await supabase
    .from("learning_modules")
    .select("module_number, title, completion_percent")
    .eq("user_id", userId)
    .order("module_number", { ascending: true });

  if (error) {
    return {
      modules: [],
      aggregateProgress: 0,
      totalModules: 0,
      completedCount: 0,
      inProgressCount: 0,
      notStartedCount: 0,
      inProgressModule: null,
      error: `Failed to load course modules: ${error.message}`,
    };
  }

  const summary = summarizeCourseProgress(
    (data ?? []) as Array<{
      module_number: number;
      title: string;
      completion_percent: number;
    }>
  );

  return {
    modules: summary.modules,
    aggregateProgress: summary.aggregateProgress,
    totalModules: summary.totalModules,
    completedCount: summary.completedCount,
    inProgressCount: summary.inProgressCount,
    notStartedCount: summary.notStartedCount,
    inProgressModule: summary.inProgressModule,
    error: null,
  };
}

export async function updateModuleProgress(
  supabase: SupabaseClient,
  userId: string,
  input: UpdateModuleProgressInput
): Promise<LearningModule> {
  const { data, error } = await supabase
    .from("learning_modules")
    .update({
      completion_percent: input.completionPercent,
      notes: input.notes !== undefined ? input.notes : undefined,
      last_studied_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.moduleId)
    .eq("user_id", userId)
    .select(LEARNING_MODULE_COLUMNS)
    .single();

  if (error) throw new Error(error.message);
  return data as unknown as LearningModule;
}

export async function getUserTopics(
  supabase: SupabaseClient,
  userId: string
): Promise<LearningTopic[]> {
  const { data, error } = await supabase
    .from("learning_topics")
    .select(LEARNING_TOPIC_COLUMNS)
    .eq("user_id", userId)
    .order("category", { ascending: true })
    .order("name", { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LearningTopic[];
}

export async function getQuestionCountsBySkill(
  supabase: SupabaseClient,
  userId: string
): Promise<Record<string, number>> {
  const { data, error } = await supabase
    .from("interview_question_bank")
    .select("skill_slug")
    .eq("user_id", userId)
    .eq("is_active", true);

  if (error) throw new Error(error.message);

  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as Array<{ skill_slug?: string | null }>) {
    if (!row.skill_slug) continue;
    const normalized = row.skill_slug.replace(/_/g, "-");
    counts[normalized] = (counts[normalized] ?? 0) + 1;
  }
  return counts;
}

export async function seedDefaultTopicsIfEmpty(
  supabase: SupabaseClient,
  userId: string
): Promise<number> {
  const existing = await getUserTopics(supabase, userId);
  const existingKeys = new Set(
    existing.map((t) => `${t.category.trim().toLowerCase()}:::${t.name.trim().toLowerCase()}`)
  );

  // Derive unique topics from interview skills catalog
  const topicRows: Array<{
    user_id: string;
    name: string;
    category: string;
    priority: "low" | "medium" | "high";
    assessment_status: "not_assessed";
    interview_ready: boolean;
  }> = [];

  const seen = new Set<string>();

  for (const cat of catalogData.categories) {
    for (const skill of cat.skills) {
      for (const topicName of skill.topics) {
        const key = `${cat.name}:::${topicName}`;
        const normalizedKey = `${cat.name.trim().toLowerCase()}:::${topicName.trim().toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          if (existingKeys.has(normalizedKey)) continue;

          const priority: "low" | "medium" | "high" =
            skill.priority === "critical"
              ? "high"
              : skill.priority === "low"
              ? "low"
              : "medium";

          topicRows.push({
            user_id: userId,
            name: topicName,
            category: cat.name,
            priority,
            assessment_status: "not_assessed",
            interview_ready: false,
          });
        }
      }
    }
  }

  if (topicRows.length === 0) {
    return existing.length;
  }

  const tableQuery = supabase.from("learning_topics") as unknown as {
    insert: (rows: typeof topicRows) => Promise<{ error: { code?: string; message: string } | null }>;
    upsert?: (
      rows: typeof topicRows,
      options: { onConflict: string; ignoreDuplicates: boolean }
    ) => Promise<{ error: { code?: string; message: string } | null }>;
  };

  const { error } =
    typeof tableQuery.upsert === "function"
      ? await tableQuery.upsert(topicRows, {
          onConflict: "user_id,name,category",
          ignoreDuplicates: true,
        })
      : await tableQuery.insert(topicRows);

  if (error && error.code !== "23505") throw new Error(error.message);

  return existing.length + topicRows.length;
}

export async function updateTopicAssessment(
  supabase: SupabaseClient,
  userId: string,
  input: UpdateTopicAssessmentInput
): Promise<LearningTopic> {
  const updatePayload: Record<string, unknown> = {
    assessment_status: input.assessmentStatus,
    updated_at: new Date().toISOString(),
    last_revised_at: new Date().toISOString(),
  };

  if (input.confidenceScore !== undefined) {
    updatePayload.confidence_score = input.confidenceScore;
  }
  if (input.interviewReady !== undefined) {
    updatePayload.interview_ready = input.interviewReady;
  }
  if (input.evidenceNotes !== undefined) {
    updatePayload.evidence_notes = input.evidenceNotes;
  }
  if (input.priority !== undefined) {
    updatePayload.priority = input.priority;
  }
  if (input.nextRevisionDays !== undefined) {
    if (input.nextRevisionDays === null) {
      updatePayload.next_revision_at = null;
    } else {
      const nextDate = new Date();
      nextDate.setUTCDate(nextDate.getUTCDate() + input.nextRevisionDays);
      updatePayload.next_revision_at = nextDate.toISOString();
    }
  }

  const { data, error } = await supabase
    .from("learning_topics")
    .update(updatePayload)
    .eq("id", input.topicId)
    .eq("user_id", userId)
    .select(LEARNING_TOPIC_COLUMNS)
    .single();

  if (error) throw new Error(error.message);
  return data as unknown as LearningTopic;
}

export async function getLearningStats(supabase: SupabaseClient, userId: string) {
  const [modules, topics] = await Promise.all([
    getUserModules(supabase, userId),
    getUserTopics(supabase, userId),
  ]);

  const totalModules = modules.length;
  const avgProgress =
    totalModules > 0
      ? modules.reduce((sum, m) => sum + Number(m.completion_percent), 0) / totalModules
      : 0;

  const totalTopics = topics.length;
  const assessedTopics = topics.filter((t) => t.assessment_status !== "not_assessed").length;
  const interviewReadyTopics = topics.filter((t) => Boolean(t.interview_ready)).length;

  return {
    totalModules,
    avgProgress: Math.round(avgProgress * 100) / 100,
    totalTopics,
    assessedTopics,
    interviewReadyTopics,
  };
}
