import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { loginSchema, formatAuthErrorMessage } from "@/features/auth/schema";

describe("Auth Schema (loginSchema) & Error Formatting", () => {
  afterEach(() => {
    vi.doUnmock("@supabase/ssr");
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("validates correct email and password", () => {
    const valid = loginSchema.safeParse({
      email: "engineer@careeros.dev",
      password: "strongpassword123",
    });
    expect(valid.success).toBe(true);
  });

  it("rejects invalid email formats", () => {
    const invalid = loginSchema.safeParse({
      email: "invalid-email",
      password: "password123",
    });
    expect(invalid.success).toBe(false);
  });

  it("rejects password shorter than 6 characters", () => {
    const invalid = loginSchema.safeParse({
      email: "test@careeros.dev",
      password: "123",
    });
    expect(invalid.success).toBe(false);
  });

  it("formats transient HTTP 526 / AuthRetryableFetchError cleanly without exposing raw <none>", () => {
    const msg526 = formatAuthErrorMessage({
      name: "AuthRetryableFetchError",
      message: "<none>",
      status: 526,
      __isAuthError: true,
    });
    expect(msg526).toContain("HTTP 526");
    expect(msg526).toContain("temporarily unreachable");
    expect(msg526).not.toContain("<none>");

    const msgCreds = formatAuthErrorMessage({
      name: "AuthApiError",
      message: "Invalid login credentials",
      status: 400,
    });
    expect(msgCreds).toBe("Invalid login credentials");
  });

  it("bypasses stale-session refresh in middleware on /login while still protecting /dashboard", async () => {
    vi.resetModules();
    const createServerClientSpy = vi.fn();

    vi.doMock("@supabase/ssr", () => ({
      createServerClient: createServerClientSpy.mockImplementation(() => ({
        auth: {
          getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
        },
      })),
    }));

    const { updateSession } = await import("@/lib/supabase/middleware");

    const loginReq = new NextRequest("http://localhost:3000/login");
    const loginRes = await updateSession(loginReq);
    expect(loginRes.status).toBe(200);
    expect(createServerClientSpy).not.toHaveBeenCalled();

    const dashReq = new NextRequest("http://localhost:3000/dashboard");
    const dashRes = await updateSession(dashReq);
    expect(dashRes.status).toBe(307);
    expect(dashRes.headers.get("location")).toContain("/login");
    expect(createServerClientSpy).toHaveBeenCalledTimes(1);
  });
});
