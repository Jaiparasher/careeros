"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { verifySessionUser } from "@/lib/supabase/auth-verify";
import {
  deleteAccountSchema,
  profileFormSchema,
  type DeleteAccountInput,
  type ProfileFormInput,
} from "./schema";
import { deleteOwnAccount, saveInitialProfile, updateProfile } from "./service";

export type ProfileActionResult = {
  success: boolean;
  message?: string;
  error?: string;
};

export async function completeOnboardingAction(
  data: ProfileFormInput
): Promise<ProfileActionResult> {
  const validation = profileFormSchema.safeParse(data);
  if (!validation.success) {
    return {
      success: false,
      error: validation.error.issues[0]?.message || "Validation failed.",
    };
  }

  const supabase = await createClient();
  const { user } = await verifySessionUser(supabase);

  if (!user) {
    return {
      success: false,
      error: "Authentication required.",
    };
  }

  const result = await saveInitialProfile(supabase, user.id, validation.data);

  if (result.error) {
    return {
      success: false,
      error: result.error,
    };
  }

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

export async function updateProfileSettingsAction(
  data: Partial<ProfileFormInput>
): Promise<ProfileActionResult> {
  const supabase = await createClient();
  const { user } = await verifySessionUser(supabase);

  if (!user) {
    return {
      success: false,
      error: "Authentication required.",
    };
  }

  const result = await updateProfile(supabase, user.id, data);

  if (!result.success) {
    return {
      success: false,
      error: result.error,
    };
  }

  revalidatePath("/settings");
  revalidatePath("/dashboard");
  return {
    success: true,
    message: "Profile updated successfully.",
  };
}

export async function deleteOwnAccountAction(
  data: DeleteAccountInput
): Promise<ProfileActionResult> {
  const supabase = await createClient();
  const { user } = await verifySessionUser(supabase);

  if (!user) {
    return {
      success: false,
      error: "Authentication required.",
    };
  }

  const validation = deleteAccountSchema.safeParse(data);
  if (!validation.success) {
    return {
      success: false,
      error: validation.error.issues[0]?.message || "Invalid confirmation text.",
    };
  }

  const result = await deleteOwnAccount(supabase, user.id);
  if (!result.success) {
    return {
      success: false,
      error: result.error,
    };
  }

  // Clear SSR auth cookies cleanly without calling remote /logout against the deleted user row
  await supabase.auth.signOut({ scope: "local" }).catch(() => {});
  revalidatePath("/", "layout");

  return {
    success: true,
    message: "Your account has been permanently deleted.",
  };
}
