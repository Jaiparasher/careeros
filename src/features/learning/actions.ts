"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  updateModuleProgressSchema,
  updateTopicAssessmentSchema,
  type UpdateModuleProgressInput,
  type UpdateTopicAssessmentInput,
} from "./schema";
import {
  updateModuleProgress,
  updateTopicAssessment,
  seedDefaultTopicsIfEmpty,
} from "./service";
import { seedCodingShuttleModules } from "./seed";

export type ActionResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string };

export async function updateModuleProgressAction(
  rawInput: UpdateModuleProgressInput
): Promise<ActionResult> {
  try {
    const parsed = updateModuleProgressSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized. Please sign in." };
    }

    const updated = await updateModuleProgress(supabase, user.id, parsed.data);
    revalidatePath("/learning");
    revalidatePath("/dashboard");
    revalidatePath("/planner");
    revalidatePath("/planner/recommendations");

    return { success: true, data: updated };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to update module" };
  }
}

export async function updateTopicAssessmentAction(
  rawInput: UpdateTopicAssessmentInput
): Promise<ActionResult> {
  try {
    const parsed = updateTopicAssessmentSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized. Please sign in." };
    }

    const updated = await updateTopicAssessment(supabase, user.id, parsed.data);
    revalidatePath("/learning");
    revalidatePath("/dashboard");
    revalidatePath("/planner");
    revalidatePath("/planner/recommendations");

    return { success: true, data: updated };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to update topic" };
  }
}

export async function seedDefaultTopicsAction(): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized. Please sign in." };
    }

    const count = await seedDefaultTopicsIfEmpty(supabase, user.id);
    revalidatePath("/learning");
    revalidatePath("/dashboard");
    revalidatePath("/planner");
    revalidatePath("/planner/recommendations");

    return { success: true, data: { count } };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to seed topics" };
  }
}

export async function seedCourseModulesAction(): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized. Please sign in." };
    }

    const result = await seedCodingShuttleModules(supabase, user.id);
    if (result.error) {
      return { success: false, error: result.error };
    }

    revalidatePath("/learning");
    revalidatePath("/dashboard");
    revalidatePath("/planner");
    revalidatePath("/planner/recommendations");

    return { success: true, data: result };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to seed course modules",
    };
  }
}
