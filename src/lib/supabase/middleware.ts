import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { verifySessionUser } from "./auth-verify";

const PROTECTED_ROUTE_PREFIXES = [
  "/dashboard",
  "/dsa",
  "/learning",
  "/planner",
  "/interview-questions",
  "/projects",
  "/applications",
  "/resume",
  "/interview",
  "/onboarding",
  "/settings",
] as const;

export function isProtectedAppRoute(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });
  const { pathname } = request.nextUrl;

  // Skip stale-cookie refresh retries when opening or submitting /login directly.
  if (pathname === "/login") {
    return supabaseResponse;
  }

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options?: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh & cryptographically verify the session locally via JWKS (`getClaims`) —
  // IMPORTANT: do not add logic between createServerClient and verifySessionUser() or middleware may break.
  const { user } = await verifySessionUser(supabase);

  // Redirect unauthenticated users away from protected app routes.
  if (!user && isProtectedAppRoute(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
