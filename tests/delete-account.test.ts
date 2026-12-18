import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";

const mockVerifySessionUser = vi.fn();
const mockCreateClient = vi.fn();
const mockRevalidatePath = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock("@/lib/supabase/auth-verify", () => ({
  verifySessionUser: (...args: unknown[]) => mockVerifySessionUser(...args),
}));

import {
  DELETE_ACCOUNT_CONFIRMATION_TEXT,
  deleteAccountSchema,
} from "@/features/profile/schema";
import { deleteOwnAccount } from "@/features/profile/service";
import { deleteOwnAccountAction } from "@/features/profile/actions";
import { DangerZoneCard } from "@/app/(app)/settings/delete-account-card";

function createTableMock(rowsByTable: Record<string, Array<Record<string, unknown>>>) {
  return vi.fn((table: string) => ({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({
        data: rowsByTable[table] ?? [],
        error: null,
      }),
    }),
  }));
}

describe("Settings Delete Account Functionality", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Validation schema (deleteAccountSchema)", () => {
    it("accepts exact uppercase DELETE and trimmed DELETE", () => {
      expect(deleteAccountSchema.safeParse({ confirmation: "DELETE" }).success).toBe(true);
      expect(deleteAccountSchema.safeParse({ confirmation: "  DELETE  " }).success).toBe(true);
    });

    it("rejects empty, lowercase, partial, and non-matching strings", () => {
      for (const bad of ["", "delete", "Delete", "DEL", "REMOVE", "DELETE MY ACCOUNT"]) {
        const res = deleteAccountSchema.safeParse({ confirmation: bad });
        expect(res.success).toBe(false);
      }
      expect(DELETE_ACCOUNT_CONFIRMATION_TEXT).toBe("DELETE");
    });
  });

  describe("Service layer (deleteOwnAccount)", () => {
    it("rejects empty userId cleanly before touching DB or RPC", async () => {
      const rpc = vi.fn();
      const mockSupabase = { rpc } as unknown as SupabaseClient;

      const res = await deleteOwnAccount(mockSupabase, "");
      expect(res.success).toBe(false);
      expect(res.error).toContain("Authentication required");
      expect(rpc).not.toHaveBeenCalled();
    });

    it("collects tracked DB paths, recursively lists subfolders, chunks removals by 100, and calls delete_own_account RPC", async () => {
      const userId = "user-abc-123";
      const removedByBucket: Record<string, string[][]> = {
        "career-files": [],
        "optimizer-assets": [],
      };

      const careerExtraFiles = Array.from({ length: 105 }, (_, i) => ({
        id: `cf-${i}`,
        name: `extra-${i}.pdf`,
      }));

      const storageFrom = vi.fn((bucket: string) => ({
        list: vi.fn(async (prefix: string, opts?: { limit?: number; offset?: number }) => {
          const offset = opts?.offset ?? 0;
          const limit = opts?.limit ?? 100;
          if (bucket === "career-files" && prefix === userId) {
            return { data: careerExtraFiles.slice(offset, offset + limit), error: null };
          }
          if (bucket === "optimizer-assets" && prefix === userId && offset === 0) {
            return {
              data: [{ id: null, name: "opt-1" }],
              error: null,
            };
          }
          if (bucket === "optimizer-assets" && prefix === `${userId}/opt-1` && offset === 0) {
            return {
              data: [{ id: "asset-uuid-1", name: "photo.png" }],
              error: null,
            };
          }
          return { data: [], error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          removedByBucket[bucket].push(paths);
          return { data: [], error: null };
        }),
      }));

      const rpc = vi.fn().mockResolvedValue({ error: null });

      const mockSupabase = {
        from: createTableMock({
          resumes: [
            { storage_path: `${userId}/resume-1.pdf` },
            { storage_path: "other-user/should-be-ignored.pdf" },
          ],
          resume_optimization_versions: [
            { storage_path: `${userId}/optimized-resumes/opt-1/v1.pdf` },
          ],
          resume_optimization_assets: [
            {
              storage_bucket: "optimizer-assets",
              storage_path: `${userId}/opt-1/photo.png`,
            },
          ],
        }),
        storage: { from: storageFrom },
        rpc,
      } as unknown as SupabaseClient;

      const res = await deleteOwnAccount(mockSupabase, userId);

      expect(res).toEqual({ success: true });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith("delete_own_account");

      // career-files had 2 tracked owned paths + 105 listed paths = 107 paths => 2 chunks (100, 7)
      expect(removedByBucket["career-files"]).toHaveLength(2);
      expect(removedByBucket["career-files"][0]).toHaveLength(100);
      expect(removedByBucket["career-files"][1]).toHaveLength(7);
      const allRemovedCareer = removedByBucket["career-files"].flat();
      expect(allRemovedCareer).not.toContain("other-user/should-be-ignored.pdf");

      // optimizer-assets recursively discovered photo.png and deduplicated with tracked DB row
      expect(removedByBucket["optimizer-assets"]).toEqual([[`${userId}/opt-1/photo.png`]]);
    });

    it("aborts BEFORE calling delete_own_account RPC when storage listing fails", async () => {
      const rpc = vi.fn();
      const mockSupabase = {
        from: createTableMock({}),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn().mockResolvedValue({ data: null, error: { message: "Storage outage" } }),
            remove: vi.fn(),
          })),
        },
        rpc,
      } as unknown as SupabaseClient;

      const res = await deleteOwnAccount(mockSupabase, "user-1");

      expect(res.success).toBe(false);
      expect(res.error).toContain("Storage outage");
      expect(rpc).not.toHaveBeenCalled();
    });

    it("aborts BEFORE calling delete_own_account RPC when storage removal fails", async () => {
      const userId = "user-1";
      const rpc = vi.fn();
      const mockSupabase = {
        from: createTableMock({
          resumes: [{ storage_path: `${userId}/r1.pdf` }],
        }),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn().mockResolvedValue({ data: [], error: null }),
            remove: vi.fn().mockResolvedValue({ data: null, error: { message: "Delete denied" } }),
          })),
        },
        rpc,
      } as unknown as SupabaseClient;

      const res = await deleteOwnAccount(mockSupabase, userId);

      expect(res.success).toBe(false);
      expect(res.error).toContain("Delete denied");
      expect(rpc).not.toHaveBeenCalled();
    });

    it("returns an error when delete_own_account RPC fails", async () => {
      const rpc = vi.fn().mockResolvedValue({ error: { message: "FK violation" } });
      const mockSupabase = {
        from: createTableMock({}),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn().mockResolvedValue({ data: [], error: null }),
            remove: vi.fn(),
          })),
        },
        rpc,
      } as unknown as SupabaseClient;

      const res = await deleteOwnAccount(mockSupabase, "user-1");
      expect(res.success).toBe(false);
      expect(res.error).toContain("FK violation");
    });
  });

  describe("Server Action boundary (deleteOwnAccountAction)", () => {
    it("rejects unauthenticated requests without invoking RPC or signOut", async () => {
      const rpc = vi.fn();
      const signOut = vi.fn();
      mockCreateClient.mockResolvedValue({ rpc, auth: { signOut } });
      mockVerifySessionUser.mockResolvedValue({ user: null, error: "Unauthorized" });

      const res = await deleteOwnAccountAction({ confirmation: "DELETE" });

      expect(res).toEqual({ success: false, error: "Authentication required." });
      expect(rpc).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
      expect(mockRevalidatePath).not.toHaveBeenCalled();
    });

    it("rejects invalid confirmation text server-side even when authenticated", async () => {
      const rpc = vi.fn();
      const signOut = vi.fn();
      mockCreateClient.mockResolvedValue({ rpc, auth: { signOut } });
      mockVerifySessionUser.mockResolvedValue({ user: { id: "user-1" }, error: null });

      const res = await deleteOwnAccountAction({ confirmation: "delete" });

      expect(res.success).toBe(false);
      expect(res.error).toContain("DELETE");
      expect(rpc).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    });

    it("keeps session intact if account deletion fails before user deletion", async () => {
      const signOut = vi.fn();
      const rpc = vi.fn().mockResolvedValue({ error: { message: "RPC failure" } });
      mockCreateClient.mockResolvedValue({
        from: createTableMock({}),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn().mockResolvedValue({ data: [], error: null }),
            remove: vi.fn(),
          })),
        },
        rpc,
        auth: { signOut },
      });
      mockVerifySessionUser.mockResolvedValue({ user: { id: "user-1" }, error: null });

      const res = await deleteOwnAccountAction({ confirmation: "DELETE" });

      expect(res.success).toBe(false);
      expect(res.error).toContain("RPC failure");
      expect(signOut).not.toHaveBeenCalled();
      expect(mockRevalidatePath).not.toHaveBeenCalled();
    });

    it("deletes account, clears local auth cookies, and revalidates layout on success", async () => {
      const signOut = vi.fn().mockResolvedValue({ error: null });
      const rpc = vi.fn().mockResolvedValue({ error: null });
      mockCreateClient.mockResolvedValue({
        from: createTableMock({}),
        storage: {
          from: vi.fn(() => ({
            list: vi.fn().mockResolvedValue({ data: [], error: null }),
            remove: vi.fn(),
          })),
        },
        rpc,
        auth: { signOut },
      });
      mockVerifySessionUser.mockResolvedValue({ user: { id: "user-1" }, error: null });

      const res = await deleteOwnAccountAction({ confirmation: "DELETE" });

      expect(res.success).toBe(true);
      expect(rpc).toHaveBeenCalledWith("delete_own_account");
      expect(signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    });
  });

  describe("UI & Migration Security Invariants", () => {
    it("renders accessible Danger Zone UI with user email notice", () => {
      const html = renderToStaticMarkup(
        React.createElement(DangerZoneCard, { userEmail: "candidate@example.com" })
      );

      expect(html).toContain("Danger Zone");
      expect(html).toContain("Delete Account");
      expect(html).toContain("candidate@example.com");
      expect(html).toContain("cannot be undone");
    });

    it("locks migration 0022 in private schema with search_path='', auth.uid(), and planner cleanup", () => {
      const migrationSql = fs.readFileSync(
        path.resolve(process.cwd(), "supabase/migrations/0022_delete_own_account.sql"),
        "utf-8"
      );

      expect(migrationSql).toContain("create schema if not exists private");
      expect(migrationSql).toContain("security definer");
      expect(migrationSql).toContain("set search_path = ''");
      expect(migrationSql).toContain("auth.uid()");
      expect(migrationSql).toContain("delete from public.study_sessions where user_id = v_user_id");
      expect(migrationSql).toContain("delete from public.study_tasks where user_id = v_user_id");
      expect(migrationSql).toContain("delete from auth.users where id = v_user_id");
      expect(migrationSql).toContain("revoke all on function public.delete_own_account() from public, anon, service_role");
      expect(migrationSql).toContain("grant execute on function public.delete_own_account() to authenticated");
    });
  });
});
