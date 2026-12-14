import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export type LoginInput = z.infer<typeof loginSchema>;

/**
 * Formats Supabase Auth errors cleanly, converting transient gateway/TLS errors
 * (such as Cloudflare HTTP 526 with empty/<none> payload) into actionable messages.
 */
export function formatAuthErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && error.trim() && error.trim() !== "<none>"
      ? error.trim()
      : "Authentication request failed. Please try again.";
  }

  const errObj = error as {
    message?: unknown;
    status?: unknown;
    name?: unknown;
    __isAuthError?: unknown;
  };
  const status = typeof errObj.status === "number" ? errObj.status : 0;
  const name = typeof errObj.name === "string" ? errObj.name : "";
  const rawMessage = typeof errObj.message === "string" ? errObj.message.trim() : "";

  if (
    status === 526 ||
    status >= 500 ||
    name === "AuthRetryableFetchError" ||
    rawMessage === "" ||
    rawMessage === "<none>"
  ) {
    const statusNote = status > 0 ? `HTTP ${status}` : "network error";
    return `Supabase authentication is temporarily unreachable (${statusNote}). Please wait a few seconds and try signing in again.`;
  }

  return rawMessage;
}
