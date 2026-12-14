import type { SupabaseClient, User } from "@supabase/supabase-js";
import { env } from "@/lib/env";

type GetClaimsOptions = NonNullable<
  Parameters<SupabaseClient["auth"]["getClaims"]>[1]
>;
type JwksPayload = NonNullable<GetClaimsOptions["jwks"]>;

interface CachedJwksEntry {
  jwks: JwksPayload;
  fetchedAt: number;
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 3000;

// Process-level cache stores ONLY public asymmetric JWKS verification keys (zero PII or tokens).
const globalForJwks = globalThis as typeof globalThis & {
  __careerosPublicJwksCache?: Map<string, CachedJwksEntry>;
  __careerosPublicJwksInflight?: Map<string, Promise<JwksPayload | null>>;
};

function getJwksCache(): Map<string, CachedJwksEntry> {
  if (!globalForJwks.__careerosPublicJwksCache) {
    globalForJwks.__careerosPublicJwksCache = new Map();
  }
  return globalForJwks.__careerosPublicJwksCache;
}

function getJwksInflight(): Map<string, Promise<JwksPayload | null>> {
  if (!globalForJwks.__careerosPublicJwksInflight) {
    globalForJwks.__careerosPublicJwksInflight = new Map();
  }
  return globalForJwks.__careerosPublicJwksInflight;
}

export function clearCachedProjectJwks(supabaseUrl?: string): void {
  const cache = getJwksCache();
  if (supabaseUrl) {
    cache.delete(supabaseUrl);
  } else {
    cache.clear();
  }
}

async function getCachedProjectJwks(
  supabaseUrl: string,
  forceRefresh = false
): Promise<JwksPayload | null> {
  if (!supabaseUrl || !/^https?:\/\//i.test(supabaseUrl)) {
    return null;
  }

  const cache = getJwksCache();
  if (!forceRefresh) {
    const hit = cache.get(supabaseUrl);
    if (hit && Date.now() - hit.fetchedAt < JWKS_CACHE_TTL_MS) {
      return hit.jwks;
    }
  } else {
    cache.delete(supabaseUrl);
  }

  const inflightMap = getJwksInflight();
  const existingInflight = inflightMap.get(supabaseUrl);
  if (existingInflight) {
    return existingInflight;
  }

  const normalizedBase = supabaseUrl.replace(/\/+$/, "");
  const task = (async (): Promise<JwksPayload | null> => {
    try {
      const response = await fetch(
        `${normalizedBase}/auth/v1/.well-known/jwks.json`,
        {
          method: "GET",
          signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
        }
      );
      if (!response.ok) {
        return null;
      }
      const json = (await response.json()) as { keys?: unknown };
      if (!json || !Array.isArray(json.keys) || json.keys.length === 0) {
        return null;
      }
      const jwks: JwksPayload = {
        keys: json.keys as JwksPayload["keys"],
      };
      cache.set(supabaseUrl, {
        jwks,
        fetchedAt: Date.now(),
      });
      return jwks;
    } catch {
      return null;
    } finally {
      inflightMap.delete(supabaseUrl);
    }
  })();

  inflightMap.set(supabaseUrl, task);
  return task;
}

type ClaimsResult = Awaited<ReturnType<SupabaseClient["auth"]["getClaims"]>>;
type RawJwtClaims = NonNullable<ClaimsResult["data"]>["claims"];

function claimsToUser(claims: RawJwtClaims): User | null {
  if (!claims || typeof claims.sub !== "string" || claims.sub.length === 0) {
    return null;
  }

  const aud = Array.isArray(claims.aud)
    ? (claims.aud[0] ?? "authenticated")
    : typeof claims.aud === "string"
      ? claims.aud
      : "authenticated";

  return {
    id: claims.sub,
    aud,
    email: typeof claims.email === "string" ? claims.email : undefined,
    phone: typeof claims.phone === "string" ? claims.phone : undefined,
    role: typeof claims.role === "string" ? claims.role : undefined,
    app_metadata:
      claims.app_metadata && typeof claims.app_metadata === "object"
        ? (claims.app_metadata as Record<string, unknown>)
        : {},
    user_metadata:
      claims.user_metadata && typeof claims.user_metadata === "object"
        ? (claims.user_metadata as Record<string, unknown>)
        : {},
    created_at: "",
  } as User;
}

/**
 * Cryptographically verifies the user's Supabase session using local asymmetric JWKS
 * (`supabase.auth.getClaims()`) when available, saving remote `/auth/v1/user` RTTs
 * while still supporting automatic session refresh and unit-test mocks via `getUser()`.
 */
export async function verifySessionUser(
  supabase: SupabaseClient
): Promise<{ user: User | null; error: string | null }> {
  const auth = supabase.auth as SupabaseClient["auth"] | undefined;
  if (!auth) {
    return { user: null, error: "Supabase auth client unavailable" };
  }

  // Fallback for minimal test doubles that stub only `auth.getUser()`
  if (typeof auth.getClaims !== "function") {
    const {
      data: { user },
      error,
    } = await auth.getUser();
    return {
      user: user ?? null,
      error: error?.message ?? null,
    };
  }

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const cachedJwks = await getCachedProjectJwks(supabaseUrl);

  let claimsResponse = await auth.getClaims(
    undefined,
    cachedJwks ? { jwks: cachedJwks } : undefined
  );

  // Self-heal once on key rotation or stale cached JWKS
  if (claimsResponse.error && cachedJwks) {
    clearCachedProjectJwks(supabaseUrl);
    const refreshedJwks = await getCachedProjectJwks(supabaseUrl, true);
    claimsResponse = await auth.getClaims(
      undefined,
      refreshedJwks ? { jwks: refreshedJwks } : undefined
    );
  }

  if (claimsResponse.error) {
    return {
      user: null,
      error: claimsResponse.error.message ?? null,
    };
  }

  if (!claimsResponse.data?.claims) {
    return { user: null, error: null };
  }

  return {
    user: claimsToUser(claimsResponse.data.claims),
    error: null,
  };
}
