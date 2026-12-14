import { cache } from "react";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { type User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "@/lib/env";
import type { ProfileRecord } from "@/features/profile/service";
import { verifySessionUser } from "./auth-verify";

const PROFILE_COLUMNS = [
  "id",
  "display_name",
  "current_employer",
  "current_title",
  "employment_start",
  "education",
  "target_roles",
  "target_company_types",
  "target_salary_min_lpa",
  "target_salary_max_lpa",
  "preparation_horizon_months_min",
  "preparation_horizon_months_max",
  "timezone",
  "daily_available_minutes",
  "profile_context",
  "dsa_playlist_completed",
  "dsa_playlist_url",
  "dsa_aggregate_solved_count",
  "dsa_aggregate_solved_count_is_minimum",
  "theme_preference",
  "created_at",
  "updated_at",
].join(", ");

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // setAll called from a Server Component — safe to ignore;
            // the middleware handles session refresh.
          }
        },
      },
    }
  );
}

/**
 * Request-scoped SSR Supabase client deduplicated via React `cache()`
 * within a single React Server Component render lifecycle.
 */
export const getRequestSupabaseClient = cache(async () => {
  return createClient();
});

/**
 * Request-scoped authenticated user lookup deduplicated across layout and pages
 * during the same React Server render. Uses cryptographic local `getClaims()`
 * verification (falling back to `getUser()` when unavailable).
 */
export const getRequestUser = cache(async (): Promise<{
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User | null;
  error: string | null;
}> => {
  const supabase = await getRequestSupabaseClient();
  const { user, error } = await verifySessionUser(supabase);

  return {
    supabase,
    user,
    error,
  };
});

/**
 * Request-scoped profile lookup scoped to the authenticated user ID and RLS.
 * Deduplicated via React `cache()` so layout and page components share one query.
 */
export const getRequestProfile = cache(async (): Promise<ProfileRecord | null> => {
  const { supabase, user } = await getRequestUser();
  if (!user) {
    return null;
  }

  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", user.id)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as unknown as ProfileRecord;
});
