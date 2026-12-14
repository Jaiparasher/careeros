import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

import nextConfig from "../next.config";
import {
  uploadOptimizationAssetAction,
  deleteOptimizationAction,
  retryOptimizationAssetCleanupAction,
  listPendingAssetCleanupAction,
  listOptimizationAssetsAction,
} from "@/features/optimizer/actions";

const require = createRequire(import.meta.url);
const nextBytesParser = require("../node_modules/next/dist/compiled/bytes") as {
  parse: (val: string) => number;
};

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]);

interface AssetRow {
  id: string;
  user_id: string;
  optimization_id: string;
  original_filename: string;
  sanitized_reference: string;
  mime_type: "image/png" | "image/jpeg" | "application/pdf";
  file_size_bytes: number;
  storage_bucket: "optimizer-assets";
  storage_path: string;
  sha256_checksum: string;
  status: "uploading" | "ready" | "missing_storage" | "deleting";
  created_at: string;
  updated_at: string;
}

interface CleanupRow {
  id: string;
  user_id: string;
  optimization_id: string;
  asset_id: string | null;
  storage_bucket: "optimizer-assets" | "career-files";
  storage_path: string;
  attempts: number;
  max_attempts: number;
  status: "pending" | "failed_permanent";
  last_error: string | null;
  last_attempted_at: string | null;
  next_retry_at: string;
  created_at: string;
  updated_at: string;
}

interface ConcurrentMockDb {
  optimizations: Array<{ id: string; user_id: string; status: string }>;
  versions: Array<{ id: string; user_id: string; optimization_id: string; storage_path: string | null }>;
  assets: AssetRow[];
  cleanupQueue: CleanupRow[];
  storageObjects: Map<string, Buffer>;
  storageUploadDelayMs: number;
  failStorageUploadError?: string;
  failFinalizeUpdateError?: string;
  persistentStorageRemoveError?: string;
  simulateCascadeTriggerOnDirectDelete: boolean;
}

function createConcurrentTransactionalMockSupabase(state: ConcurrentMockDb) {
  let seq = 0;

  function matchFilters(row: Record<string, unknown>, filters: Array<{ op: string; col: string; val: unknown }>) {
    return filters.every((f) => {
      if (f.op === "eq") return row[f.col] === f.val;
      if (f.op === "neq") return row[f.col] !== f.val;
      return true;
    });
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
    },
    rpc: vi.fn(async (fnName: string, args: Record<string, unknown>) => {
      if (fnName !== "reserve_optimization_asset_upload") {
        return { data: null, error: { message: `Unknown RPC: ${fnName}` } };
      }

      // Synchronous atomic PostgreSQL transaction simulation (parent FOR UPDATE lock semantics)
      if (!mockUser) {
        return { data: null, error: { message: "Unauthorized: Authentication required" } };
      }

      const userId = mockUser.id;
      const optId = String(args.p_optimization_id);
      const fileSize = Number(args.p_file_size_bytes);
      const ref = String(args.p_sanitized_reference);
      const cleanBase = String(args.p_clean_basename);
      const origName = String(args.p_original_filename);
      const mimeType = String(args.p_mime_type) as AssetRow["mime_type"];
      const checksum = String(args.p_sha256_checksum);

      const parentOpt = state.optimizations.find((o) => o.id === optId && o.user_id === userId);
      if (!parentOpt) {
        return { data: null, error: { message: "Optimization not found or access denied." } };
      }

      const active = state.assets.filter(
        (a) => a.optimization_id === optId && a.user_id === userId && a.status !== "deleting"
      );

      if (active.some((a) => a.sanitized_reference.toLowerCase() === ref.toLowerCase())) {
        return {
          data: null,
          error: {
            message: `An asset referencing '${ref}' already exists for this optimization. Remove the existing asset explicitly before re-uploading.`,
          },
        };
      }

      if (active.length >= 10) {
        return { data: null, error: { message: "Maximum of 10 assets allowed per optimization." } };
      }

      const totalBytes = active.reduce((acc, a) => acc + a.file_size_bytes, 0);
      if (totalBytes + fileSize > 5 * 1024 * 1024) {
        return { data: null, error: { message: "Total assets size cannot exceed 5MB limit." } };
      }

      const assetId = crypto.randomUUID();
      const now = new Date().toISOString();
      const reservedRow: AssetRow = {
        id: assetId,
        user_id: userId,
        optimization_id: optId,
        original_filename: origName,
        sanitized_reference: ref,
        mime_type: mimeType,
        file_size_bytes: fileSize,
        storage_bucket: "optimizer-assets",
        storage_path: `${userId}/${optId}/${assetId}/${cleanBase}`,
        sha256_checksum: checksum,
        status: "uploading",
        created_at: now,
        updated_at: now,
      };
      state.assets.push(reservedRow);
      return { data: { ...reservedRow }, error: null };
    }),
    from: vi.fn((table: string) => {
      const filters: Array<{ op: string; col: string; val: unknown }> = [];
      const rows = (): Record<string, unknown>[] => {
        if (table === "resume_optimizations") return state.optimizations as unknown as Record<string, unknown>[];
        if (table === "resume_optimization_versions") return state.versions as unknown as Record<string, unknown>[];
        if (table === "resume_optimization_assets") return state.assets as unknown as Record<string, unknown>[];
        if (table === "optimizer_asset_cleanup_queue") return state.cleanupQueue as unknown as Record<string, unknown>[];
        return [];
      };

      const builder: Record<string, unknown> = {
        select: vi.fn(() => builder),
        eq: vi.fn((col: string, val: unknown) => {
          filters.push({ op: "eq", col, val });
          return builder;
        }),
        neq: vi.fn((col: string, val: unknown) => {
          filters.push({ op: "neq", col, val });
          return builder;
        }),
        order: vi.fn(() => builder),
        single: vi.fn(async () => {
          const matched = rows().filter((r) => matchFilters(r, filters));
          return matched[0] ? { data: matched[0], error: null } : { data: null, error: { message: "Not found" } };
        }),
        maybeSingle: vi.fn(async () => {
          const matched = rows().filter((r) => matchFilters(r, filters));
          return { data: matched[0] || null, error: null };
        }),
        then: (resolve: (v: { data: unknown; error: unknown }) => void) => {
          resolve({ data: rows().filter((r) => matchFilters(r, filters)), error: null });
        },
        insert: vi.fn((payload: Record<string, unknown>) => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => ({ data: payload, error: null })),
          })),
        })),
        upsert: vi.fn(async (payload: Record<string, unknown>) => {
          if (table === "optimizer_asset_cleanup_queue") {
            const idx = state.cleanupQueue.findIndex(
              (q) => q.storage_bucket === payload.storage_bucket && q.storage_path === payload.storage_path
            );
            const now = new Date().toISOString();
            const row: CleanupRow = {
              id: `queue-${++seq}`,
              created_at: now,
              updated_at: now,
              attempts: 1,
              max_attempts: 5,
              status: "pending",
              last_error: null,
              last_attempted_at: now,
              next_retry_at: now,
              ...(payload as Partial<CleanupRow>),
            } as CleanupRow;
            if (idx >= 0) state.cleanupQueue[idx] = row;
            else state.cleanupQueue.push(row);
          }
          return { error: null };
        }),
        update: vi.fn((updates: Record<string, unknown>) => {
          const updFilters: Array<{ op: string; col: string; val: unknown }> = [];
          let wantSelect = false;

          const runUpdate = () => {
            if (table === "resume_optimization_assets" && updates.status === "ready" && state.failFinalizeUpdateError) {
              const msg = state.failFinalizeUpdateError;
              state.failFinalizeUpdateError = undefined;
              return { data: null, error: { message: msg } };
            }
            const updated: Record<string, unknown>[] = [];
            for (const row of rows()) {
              if (matchFilters(row, updFilters)) {
                Object.assign(row, updates, { updated_at: new Date().toISOString() });
                updated.push(row);
              }
            }
            return wantSelect ? { data: updated[0] || null, error: updated[0] ? null : { message: "Not found" } } : { error: null };
          };

          const updBuilder: Record<string, unknown> = {
            eq: vi.fn((col: string, val: unknown) => {
              updFilters.push({ op: "eq", col, val });
              return updBuilder;
            }),
            select: vi.fn(() => {
              wantSelect = true;
              return updBuilder;
            }),
            single: vi.fn(async () => runUpdate()),
            then: (resolve: (v: unknown) => void) => resolve(runUpdate()),
          };
          return updBuilder;
        }),
        delete: vi.fn(() => {
          const delFilters: Array<{ op: string; col: string; val: unknown }> = [];
          let returningSelect = false;

          const runDelete = () => {
            let deletedIds: Array<{ id: unknown }> = [];
            if (table === "resume_optimization_assets") {
              const victims = state.assets.filter((r) =>
                matchFilters(r as unknown as Record<string, unknown>, delFilters)
              );
              deletedIds = victims.map((v) => ({ id: v.id }));
              state.assets = state.assets.filter(
                (r) => !matchFilters(r as unknown as Record<string, unknown>, delFilters)
              );
              if (state.simulateCascadeTriggerOnDirectDelete) {
                for (const v of victims) {
                  if (v.status === "ready" || v.status === "missing_storage") {
                    const exists = state.cleanupQueue.some(
                      (q) => q.storage_bucket === v.storage_bucket && q.storage_path === v.storage_path
                    );
                    if (!exists) {
                      const now = new Date().toISOString();
                      state.cleanupQueue.push({
                        id: `queue-trig-${++seq}`,
                        user_id: v.user_id,
                        optimization_id: v.optimization_id,
                        asset_id: v.id,
                        storage_bucket: v.storage_bucket,
                        storage_path: v.storage_path,
                        attempts: 0,
                        max_attempts: 5,
                        status: "pending",
                        last_error: null,
                        last_attempted_at: null,
                        next_retry_at: now,
                        created_at: now,
                        updated_at: now,
                      });
                    }
                  }
                }
              }
            } else if (table === "resume_optimizations") {
              const victimOpts = state.optimizations
                .filter((o) => matchFilters(o as unknown as Record<string, unknown>, delFilters))
                .map((o) => o.id);
              deletedIds = victimOpts.map((id) => ({ id }));
              state.optimizations = state.optimizations.filter((o) => !victimOpts.includes(o.id));
              const cascadedAssets = state.assets.filter((a) => victimOpts.includes(a.optimization_id));
              state.assets = state.assets.filter((a) => !victimOpts.includes(a.optimization_id));
              state.versions = state.versions.filter((v) => !victimOpts.includes(v.optimization_id));
              if (state.simulateCascadeTriggerOnDirectDelete) {
                for (const v of cascadedAssets) {
                  if (v.status === "ready" || v.status === "missing_storage") {
                    const exists = state.cleanupQueue.some(
                      (q) => q.storage_bucket === v.storage_bucket && q.storage_path === v.storage_path
                    );
                    if (!exists) {
                      const now = new Date().toISOString();
                      state.cleanupQueue.push({
                        id: `queue-trig-${++seq}`,
                        user_id: v.user_id,
                        optimization_id: v.optimization_id,
                        asset_id: v.id,
                        storage_bucket: v.storage_bucket,
                        storage_path: v.storage_path,
                        attempts: 0,
                        max_attempts: 5,
                        status: "pending",
                        last_error: null,
                        last_attempted_at: null,
                        next_retry_at: now,
                        created_at: now,
                        updated_at: now,
                      });
                    }
                  }
                }
              }
            } else if (table === "optimizer_asset_cleanup_queue") {
              deletedIds = state.cleanupQueue
                .filter((q) => matchFilters(q as unknown as Record<string, unknown>, delFilters))
                .map((q) => ({ id: q.id }));
              state.cleanupQueue = state.cleanupQueue.filter(
                (q) => !matchFilters(q as unknown as Record<string, unknown>, delFilters)
              );
            }
            return returningSelect ? { data: deletedIds, error: null } : { error: null };
          };

          const delBuilder: Record<string, unknown> = {
            eq: vi.fn((col: string, val: unknown) => {
              delFilters.push({ op: "eq", col, val });
              return delBuilder;
            }),
            select: vi.fn(() => {
              returningSelect = true;
              return delBuilder;
            }),
            then: (resolve: (v: unknown) => void) => resolve(runDelete()),
          };
          return delBuilder;
        }),
      };

      return builder;
    }),
    storage: {
      from: vi.fn((bucket: string) => ({
        upload: vi.fn(async (storagePath: string, data: Buffer) => {
          if (state.storageUploadDelayMs > 0) {
            await new Promise((r) => setTimeout(r, state.storageUploadDelayMs));
          }
          if (state.failStorageUploadError) {
            return { data: null, error: { message: state.failStorageUploadError } };
          }
          state.storageObjects.set(`${bucket}:${storagePath}`, Buffer.from(data));
          return { data: { path: storagePath }, error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          if (state.persistentStorageRemoveError) {
            return { data: null, error: { message: state.persistentStorageRemoveError } };
          }
          for (const p of paths) {
            state.storageObjects.delete(`${bucket}:${p}`);
          }
          return { data: paths, error: null };
        }),
      })),
    },
  };
}

function makePngBuffer(totalSizeBytes: number): Buffer {
  if (totalSizeBytes <= PNG_HEADER.length) return Buffer.from(PNG_HEADER);
  return Buffer.concat([PNG_HEADER, Buffer.alloc(totalSizeBytes - PNG_HEADER.length)]);
}

function makeFormFile(name: string, buf: Buffer): File {
  return new File([new Uint8Array(buf)], name, { type: "image/png" });
}

describe("Batch 7C: Upload Limits, Concurrent Quotas, and Cleanup Lifecycle", () => {
  const userA = "11111111-1111-4111-a111-111111111111";
  const userB = "22222222-2222-4222-a222-222222222222";
  const optA = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const optB = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";

  let db: ConcurrentMockDb;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockUser = { id: userA, email: "alice@example.com" };
    db = {
      optimizations: [
        { id: optA, user_id: userA, status: "compiled" },
        { id: optB, user_id: userB, status: "compiled" },
      ],
      versions: [],
      assets: [],
      cleanupQueue: [],
      storageObjects: new Map(),
      storageUploadDelayMs: 15,
      simulateCascadeTriggerOnDirectDelete: true,
    };
    mockSupabase = createConcurrentTransactionalMockSupabase(db);
  });

  // ─── CHECK 1: NEXT.JS SERVER ACTION UPLOAD LIMITS ───────────────────────────
  describe("Check 1 — Next.js Server Action Body Size Limit & 2MB Boundary", () => {
    it("verifies next.config.ts configures an 8 MiB limit accommodating 2MB uploads + multipart overhead", () => {
      const configuredLimit = nextConfig.experimental?.serverActions?.bodySizeLimit;
      expect(configuredLimit).toBe("8mb");

      const effectiveBytes = nextBytesParser.parse(String(configuredLimit));
      expect(effectiveBytes).toBe(8 * 1024 * 1024); // 8,388,608 bytes
      expect(effectiveBytes).toBeGreaterThan(2 * 1024 * 1024 + 64 * 1024);
    });

    it("accepts exact 2MB (2,097,152 bytes) PNG upload cleanly and rejects 2MB + 1 byte", async () => {
      const exact2Mb = makePngBuffer(2 * 1024 * 1024);
      const fdOk = new FormData();
      fdOk.append("optimizationId", optA);
      fdOk.append("referencePath", "exact2mb.png");
      fdOk.append("file", makeFormFile("exact2mb.png", exact2Mb));

      const resOk = await uploadOptimizationAssetAction(fdOk);
      expect(resOk.success).toBe(true);
      expect(resOk.asset?.file_size_bytes).toBe(2 * 1024 * 1024);

      const over2Mb = makePngBuffer(2 * 1024 * 1024 + 1);
      const fdOver = new FormData();
      fdOver.append("optimizationId", optA);
      fdOver.append("referencePath", "over2mb.png");
      fdOver.append("file", makeFormFile("over2mb.png", over2Mb));

      const resOver = await uploadOptimizationAssetAction(fdOver);
      expect(resOver.success).toBe(false);
      expect(resOver.error).toContain("exceeds maximum file size of 2MB");
    });
  });

  // ─── CHECK 2: CONCURRENT UPLOAD QUOTA ENFORCEMENT ──────────────────────────
  describe("Check 2 — Concurrent Upload Quota Enforcement & Reservation Release", () => {
    it("parses migration 0017 cleanly via pglast and includes row-locking RPC + triggers", () => {
      const sqlPath = path.resolve(
        __dirname,
        "../supabase/migrations/0017_optimizer_asset_concurrency_and_cleanup.sql"
      );
      const sql = fs.readFileSync(sqlPath, "utf8");
      expect(sql).toContain("reserve_optimization_asset_upload");
      expect(sql).toContain("for update");
      expect(sql).toContain("to authenticated");
      expect(sql).toContain("enqueue_deleted_asset_for_cleanup");

      const astOut = execFileSync(
        "python",
        [
          "-c",
          `import pglast; pglast.parse_sql(open(r'${sqlPath.replace(/'/g, "\\'")}', encoding='utf-8').read()); print('OK')`,
        ],
        { encoding: "utf8" }
      );
      expect(astOut.trim()).toBe("OK");
    });

    it("prevents concurrent uploads from exceeding 10-asset limit via atomic reservation", async () => {
      // Seed 9 assets sequentially first
      for (let i = 1; i <= 9; i++) {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(`icon_${i}.png`, PNG_HEADER));
        const res = await uploadOptimizationAssetAction(fd);
        expect(res.success).toBe(true);
      }

      // Fire 3 simultaneous uploads at slot 10 boundary while storage I/O takes 15ms
      const concurrentReqs = [10, 11, 12].map((n) => {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(`race_${n}.png`, PNG_HEADER));
        return uploadOptimizationAssetAction(fd);
      });

      const results = await Promise.all(concurrentReqs);
      const succeeded = results.filter((r) => r.success);
      const rejected = results.filter((r) => !r.success);

      expect(succeeded).toHaveLength(1);
      expect(rejected).toHaveLength(2);
      expect(rejected.every((r) => r.error?.includes("Maximum of 10 assets"))).toBe(true);

      const readyCount = db.assets.filter((a) => a.status === "ready").length;
      expect(readyCount).toBe(10);
      expect(db.storageObjects.size).toBe(10);
    });

    it("prevents concurrent uploads from exceeding 5MB aggregate size limit", async () => {
      // Two 1.6MB assets = 3.2MB used
      const buf16 = makePngBuffer(1600 * 1024);
      for (const name of ["part1.png", "part2.png"]) {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(name, buf16));
        expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);
      }

      // Launch two concurrent 1.8MB uploads -> 3.2 + 1.8 = 5.0MB (fits 1, never both!)
      const buf18 = makePngBuffer(1800 * 1024);
      const [resA, resB] = await Promise.all([
        (() => {
          const fd = new FormData();
          fd.append("optimizationId", optA);
          fd.append("file", makeFormFile("raceA.png", buf18));
          return uploadOptimizationAssetAction(fd);
        })(),
        (() => {
          const fd = new FormData();
          fd.append("optimizationId", optA);
          fd.append("file", makeFormFile("raceB.png", buf18));
          return uploadOptimizationAssetAction(fd);
        })(),
      ]);

      const successes = [resA, resB].filter((r) => r.success);
      const failures = [resA, resB].filter((r) => !r.success);
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expect(failures[0].error).toContain("5MB limit");

      const totalPersistedBytes = db.assets
        .filter((a) => a.status === "ready")
        .reduce((acc, a) => acc + a.file_size_bytes, 0);
      expect(totalPersistedBytes).toBeLessThanOrEqual(5 * 1024 * 1024);
      expect(db.storageObjects.size).toBe(3);
    });

    it("releases reserved quota when storage upload or commit fails", async () => {
      // Seed 9 assets
      for (let i = 1; i <= 9; i++) {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(`pre_${i}.png`, PNG_HEADER));
        expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);
      }

      // 10th upload fails at Storage layer -> reservation MUST be deleted
      db.failStorageUploadError = "S3 transient 500";
      const fdFail = new FormData();
      fdFail.append("optimizationId", optA);
      fdFail.append("file", makeFormFile("slot10_fail.png", PNG_HEADER));
      const resFail = await uploadOptimizationAssetAction(fdFail);
      expect(resFail.success).toBe(false);
      expect(db.assets).toHaveLength(9);

      // Next valid 10th upload succeeds using the released slot & same filename!
      db.failStorageUploadError = undefined;
      const fdRetry = new FormData();
      fdRetry.append("optimizationId", optA);
      fdRetry.append("file", makeFormFile("slot10_fail.png", PNG_HEADER));
      const resRetry = await uploadOptimizationAssetAction(fdRetry);
      expect(resRetry.success).toBe(true);
      expect(db.assets).toHaveLength(10);

      // Finalize commit DB failure rolls back storage object & frees reservation
      db.assets.pop();
      db.storageObjects.clear();
      db.failFinalizeUpdateError = "Serialization failure";
      const fdCommitFail = new FormData();
      fdCommitFail.append("optimizationId", optA);
      fdCommitFail.append("file", makeFormFile("commit_fail.png", PNG_HEADER));
      const resCommitFail = await uploadOptimizationAssetAction(fdCommitFail);
      expect(resCommitFail.success).toBe(false);
      expect(db.assets.some((a) => a.sanitized_reference === "commit_fail.png")).toBe(false);

      // In-flight 'uploading' rows never appear in listOptimizationAssetsAction
      const visibleAssets = await listOptimizationAssetsAction(optA);
      expect(visibleAssets.success).toBe(true);
      expect(visibleAssets.assets?.every((a) => a.status !== "uploading")).toBe(true);
    });
  });

  // ─── CHECK 3: CLEANUP QUEUE LIFECYCLE & RECOVERY ───────────────────────────
  describe("Check 3 — Cleanup Queue Lifecycle After Optimization Deletion", () => {
    it("preserves cleanup records after parent optimization deletion and retries them idempotently", async () => {
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("referencePath", "orphan_target.png");
      fd.append("file", makeFormFile("orphan_target.png", PNG_HEADER));
      const up = await uploadOptimizationAssetAction(fd);
      expect(up.success).toBe(true);

      // Simulate storage failure during optimization deletion
      db.persistentStorageRemoveError = "Temporary Storage outage";
      const delOpt = await deleteOptimizationAction(optA);
      expect(delOpt.success).toBe(true);
      expect(delOpt.queuedOrphans).toBe(1);

      // Parent optimization and asset metadata rows are deleted, while cleanup queue retains orphan
      expect(db.optimizations.some((o) => o.id === optA)).toBe(false);
      expect(db.assets.some((a) => a.optimization_id === optA)).toBe(false);
      expect(db.cleanupQueue).toHaveLength(1);
      expect(db.cleanupQueue[0].status).toBe("pending");
      expect(db.cleanupQueue[0].attempts).toBe(1);
      expect(db.cleanupQueue[0].last_error).toContain("Temporary Storage outage");

      // Storage recovers -> retry succeeds WITHOUT parent optimization existing, and concurrent retry is idempotent
      db.persistentStorageRemoveError = undefined;
      const [retry1, retry2] = await Promise.all([
        retryOptimizationAssetCleanupAction(),
        retryOptimizationAssetCleanupAction(),
      ]);

      expect(retry1.success).toBe(true);
      expect(retry2.success).toBe(true);
      expect((retry1.resolved || 0) + (retry2.resolved || 0)).toBe(1);
      expect(db.cleanupQueue).toHaveLength(0);
      expect(db.storageObjects.size).toBe(0);
    });

    it("records failed attempts accurately, marks failed_permanent after max_attempts, and allows explicit recovery", async () => {
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("file", makeFormFile("perm_fail.png", PNG_HEADER));
      expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);

      // 1 initial failure on delete -> attempts = 1
      db.persistentStorageRemoveError = "Bucket lock error";
      await deleteOptimizationAction(optA);
      expect(db.cleanupQueue[0].attempts).toBe(1);
      expect(db.cleanupQueue[0].status).toBe("pending");

      // Retries 2, 3, 4 stay 'pending'
      for (const expectedAttempt of [2, 3, 4]) {
        const r = await retryOptimizationAssetCleanupAction();
        expect(r.remaining).toBe(1);
        expect(r.permanentlyFailed).toBe(0);
        expect(db.cleanupQueue[0].attempts).toBe(expectedAttempt);
        expect(db.cleanupQueue[0].status).toBe("pending");
      }

      // 5th attempt reaches max_attempts (5) -> marks failed_permanent, keeps record
      const r5 = await retryOptimizationAssetCleanupAction();
      expect(r5.remaining).toBe(0);
      expect(r5.permanentlyFailed).toBe(1);
      expect(db.cleanupQueue[0].attempts).toBe(5);
      expect(db.cleanupQueue[0].status).toBe("failed_permanent");

      // Normal retry skips failed_permanent without deleting queue record
      db.persistentStorageRemoveError = undefined;
      const skippedNormal = await retryOptimizationAssetCleanupAction();
      expect(skippedNormal.resolved).toBe(0);
      expect(skippedNormal.permanentlyFailed).toBe(1);
      expect(db.cleanupQueue).toHaveLength(1);

      // Explicit forceRetryPermanent recovers storage & clears queue record
      const recovered = await retryOptimizationAssetCleanupAction({ forceRetryPermanent: true });
      expect(recovered.resolved).toBe(1);
      expect(recovered.permanentlyFailed).toBe(0);
      expect(db.cleanupQueue).toHaveLength(0);
      expect(db.storageObjects.size).toBe(0);
    });

    it("isolates cleanup queue inspection and retries strictly per authenticated user", async () => {
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("file", makeFormFile("alice_only.png", PNG_HEADER));
      expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);

      db.persistentStorageRemoveError = "Outage";
      await deleteOptimizationAction(optA);
      expect(db.cleanupQueue).toHaveLength(1);

      // Switch to User B: cannot view or retry User A's cleanup record even when storage recovers
      mockUser = { id: userB, email: "bob@example.com" };
      db.persistentStorageRemoveError = undefined;

      const listB = await listPendingAssetCleanupAction();
      expect(listB.success).toBe(true);
      expect(listB.items).toHaveLength(0);

      const retryB = await retryOptimizationAssetCleanupAction({ forceRetryPermanent: true });
      expect(retryB.success).toBe(true);
      expect(retryB.resolved).toBe(0);

      expect(db.cleanupQueue).toHaveLength(1);
      expect(db.storageObjects.size).toBe(1);

      // Switch back to User A -> cleans up cleanly
      mockUser = { id: userA, email: "alice@example.com" };
      const retryA = await retryOptimizationAssetCleanupAction();
      expect(retryA.resolved).toBe(1);
      expect(db.cleanupQueue).toHaveLength(0);
    });
  });
});
