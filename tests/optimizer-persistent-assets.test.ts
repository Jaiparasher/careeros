import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  uploadOptimizationAssetAction,
  listOptimizationAssetsAction,
  deleteOptimizationAssetAction,
  deleteOptimizationAction,
  retryOptimizationAssetCleanupAction,
  recompileVersionAction,
  createOptimizationAction,
} from "@/features/optimizer/actions";
import { defaultLatexCompiler } from "@/features/optimizer/compiler-adapter";
import { geminiService, aiRateLimiter } from "@/features/ai";
import { OptimizerAssetService } from "@/features/optimizer/asset-service";
import { WorkspaceAssetManager } from "@/app/(app)/resume/optimizer/components/workspace-asset-manager";
import type { OptimizerAssetSummary } from "@/features/optimizer/schema";

let mockUser: { id: string; email: string } | null = null;
let mockSupabaseInstance: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabaseInstance),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

// Deterministic synthetic binaries (zero PII / real assets)
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52,
]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF_ASSET_BYTES = Buffer.from("%PDF-1.5\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF");
const TEXT_BYTES = Buffer.from("Not an image payload", "utf8");

interface StatefulAssetRow {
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
  status: "ready" | "missing_storage" | "deleting";
  created_at: string;
  updated_at: string;
}

interface StatefulDb {
  optimizations: Array<{ id: string; user_id: string; status: string; target_role?: string; company_name?: string; raw_jd_text?: string }>;
  versions: Array<Record<string, unknown>>;
  assets: StatefulAssetRow[];
  cleanupQueue: Array<{
    id: string;
    user_id: string;
    optimization_id: string;
    asset_id: string | null;
    storage_bucket: string;
    storage_path: string;
    attempts: number;
    last_error: string | null;
    created_at: string;
  }>;
  storageObjects: Map<string, { bucket: string; buffer: Buffer; mimeType: string }>;
  getPublicUrlCalls: number;
  failNextStorageUpload?: string;
  failNextAssetInsert?: string;
  failNextStorageRemove?: string;
  failNextAssetDelete?: string;
}

function createStatefulMockSupabase(state: StatefulDb) {
  let seq = 0;

  function matchesFilters(row: Record<string, unknown>, filters: Array<{ op: string; col: string; val: unknown }>) {
    return filters.every((f) => {
      if (f.op === "eq") return row[f.col] === f.val;
      if (f.op === "neq") return row[f.col] !== f.val;
      return true;
    });
  }

  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mockUser },
        error: null,
      })),
    },
    from: vi.fn((table: string) => {
      const filters: Array<{ op: string; col: string; val: unknown }> = [];

      function getRows(): Record<string, unknown>[] {
        if (table === "resume_optimizations") return state.optimizations as unknown as Record<string, unknown>[];
        if (table === "resume_optimization_versions") return state.versions;
        if (table === "resume_optimization_assets") return state.assets as unknown as Record<string, unknown>[];
        if (table === "optimizer_asset_cleanup_queue") return state.cleanupQueue as unknown as Record<string, unknown>[];
        return [];
      }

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
        limit: vi.fn(() => builder),
        single: vi.fn(async () => {
          const matched = getRows().filter((r) => matchesFilters(r, filters));
          if (matched.length === 0) return { data: null, error: { message: "Row not found" } };
          return { data: matched[0], error: null };
        }),
        maybeSingle: vi.fn(async () => {
          const matched = getRows().filter((r) => matchesFilters(r, filters));
          return { data: matched[0] || null, error: null };
        }),
        then: (resolve: (val: { data: unknown; error: unknown }) => void) => {
          const matched = getRows().filter((r) => matchesFilters(r, filters));
          resolve({ data: matched, error: null });
        },
        insert: vi.fn((payload: Record<string, unknown>) => {
          seq += 1;
          if (table === "resume_optimizations") {
            const row = {
              id: (payload.id as string) || `opt-gen-${seq}`,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...payload,
            };
            state.optimizations.push(row as unknown as StatefulDb["optimizations"][number]);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => ({ data: row, error: null })),
              })),
            };
          }

          if (table === "resume_optimization_versions") {
            const row = {
              id: `ver-gen-${seq}`,
              created_at: new Date().toISOString(),
              ...payload,
            };
            state.versions.unshift(row);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => ({ data: row, error: null })),
              })),
            };
          }

          if (table === "resume_optimization_assets") {
            if (state.failNextAssetInsert) {
              const errMsg = state.failNextAssetInsert;
              state.failNextAssetInsert = undefined;
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: null, error: { message: errMsg } })),
                })),
              };
            }

            // Enforce composite FK (optimization_id, user_id) & reference uniqueness
            const parent = state.optimizations.find(
              (o) => o.id === payload.optimization_id && o.user_id === payload.user_id
            );
            if (!parent) {
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: null,
                    error: { message: "violates foreign key constraint resume_opt_assets_opt_owner_fk" },
                  })),
                })),
              };
            }

            const now = new Date().toISOString();
            const row = {
              created_at: now,
              updated_at: now,
              ...payload,
            } as StatefulAssetRow;
            state.assets.push(row);
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => ({ data: row, error: null })),
              })),
            };
          }

          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: payload, error: null })),
            })),
          };
        }),
        upsert: vi.fn(async (payload: Record<string, unknown>) => {
          if (table === "optimizer_asset_cleanup_queue") {
            const existsIdx = state.cleanupQueue.findIndex(
              (q) =>
                q.storage_bucket === payload.storage_bucket &&
                q.storage_path === payload.storage_path
            );
            const row = {
              id: `queue-${++seq}`,
              created_at: new Date().toISOString(),
              ...payload,
            } as StatefulDb["cleanupQueue"][number];
            if (existsIdx >= 0) state.cleanupQueue[existsIdx] = row;
            else state.cleanupQueue.push(row);
          }
          return { error: null };
        }),
        update: vi.fn((updates: Record<string, unknown>) => {
          const updateFilters: Array<{ op: string; col: string; val: unknown }> = [];
          const updBuilder: Record<string, unknown> = {
            eq: vi.fn((col: string, val: unknown) => {
              updateFilters.push({ op: "eq", col, val });
              return updBuilder;
            }),
            then: (resolve: (val: { error: unknown }) => void) => {
              for (const row of getRows()) {
                if (matchesFilters(row, updateFilters)) {
                  Object.assign(row, updates, { updated_at: new Date().toISOString() });
                }
              }
              resolve({ error: null });
            },
          };
          return updBuilder;
        }),
        delete: vi.fn(() => {
          const delFilters: Array<{ op: string; col: string; val: unknown }> = [];
          let returningSelect = false;

          function executeDelete() {
            let deletedRows: Array<{ id: unknown }> = [];
            if (table === "resume_optimization_assets") {
              if (state.failNextAssetDelete) {
                const errMsg = state.failNextAssetDelete;
                state.failNextAssetDelete = undefined;
                return { data: null, error: { message: errMsg } };
              }
              deletedRows = state.assets
                .filter((r) => matchesFilters(r as unknown as Record<string, unknown>, delFilters))
                .map((r) => ({ id: r.id }));
              state.assets = state.assets.filter(
                (r) => !matchesFilters(r as unknown as Record<string, unknown>, delFilters)
              );
            } else if (table === "resume_optimizations") {
              const deletedOptIds = state.optimizations
                .filter((o) => matchesFilters(o as unknown as Record<string, unknown>, delFilters))
                .map((o) => o.id);
              deletedRows = deletedOptIds.map((id) => ({ id }));
              state.optimizations = state.optimizations.filter(
                (o) => !matchesFilters(o as unknown as Record<string, unknown>, delFilters)
              );
              // Simulate ON DELETE CASCADE on versions & assets
              state.assets = state.assets.filter((a) => !deletedOptIds.includes(a.optimization_id));
              state.versions = state.versions.filter(
                (v) => !deletedOptIds.includes(String(v.optimization_id))
              );
            } else if (table === "optimizer_asset_cleanup_queue") {
              deletedRows = state.cleanupQueue
                .filter((q) => matchesFilters(q as unknown as Record<string, unknown>, delFilters))
                .map((q) => ({ id: q.id }));
              state.cleanupQueue = state.cleanupQueue.filter(
                (q) => !matchesFilters(q as unknown as Record<string, unknown>, delFilters)
              );
            }
            return returningSelect ? { data: deletedRows, error: null } : { error: null };
          }

          const delBuilder: Record<string, unknown> = {
            eq: vi.fn((col: string, val: unknown) => {
              delFilters.push({ op: "eq", col, val });
              return delBuilder;
            }),
            select: vi.fn(() => {
              returningSelect = true;
              return delBuilder;
            }),
            then: (resolve: (val: { data?: unknown; error: unknown }) => void) => {
              resolve(executeDelete());
            },
          };
          return delBuilder;
        }),
      };

      return builder;
    }),
    storage: {
      from: vi.fn((bucket: string) => ({
        upload: vi.fn(async (storagePath: string, data: Buffer, opts?: { contentType?: string }) => {
          if (state.failNextStorageUpload) {
            const msg = state.failNextStorageUpload;
            state.failNextStorageUpload = undefined;
            return { data: null, error: { message: msg } };
          }
          const key = `${bucket}:${storagePath}`;
          state.storageObjects.set(key, {
            bucket,
            buffer: Buffer.from(data),
            mimeType: opts?.contentType || "application/octet-stream",
          });
          return { data: { path: storagePath }, error: null };
        }),
        download: vi.fn(async (storagePath: string) => {
          const item = state.storageObjects.get(`${bucket}:${storagePath}`);
          if (!item) {
            return { data: null, error: { message: "Object not found" } };
          }
          return {
            data: new Blob([new Uint8Array(item.buffer)], { type: item.mimeType }),
            error: null,
          };
        }),
        remove: vi.fn(async (paths: string[]) => {
          if (state.failNextStorageRemove) {
            const msg = state.failNextStorageRemove;
            state.failNextStorageRemove = undefined;
            return { data: null, error: { message: msg } };
          }
          for (const p of paths) {
            state.storageObjects.delete(`${bucket}:${p}`);
          }
          return { data: paths, error: null };
        }),
        createSignedUrl: vi.fn(async (storagePath: string) => ({
          data: { signedUrl: `https://signed.example.local/${bucket}/${storagePath}` },
          error: null,
        })),
        getPublicUrl: vi.fn(() => {
          state.getPublicUrlCalls += 1;
          return { data: { publicUrl: "https://forbidden.public.url/leak" } };
        }),
      })),
    },
  };
}

function makeFormFile(name: string, mimeType: string, buf: Buffer): File {
  return new File([new Uint8Array(buf)], name, { type: mimeType });
}

describe("Batch 7: Persistent Private LaTeX Asset Storage", () => {
  const userA = "11111111-1111-4111-a111-111111111111";
  const userB = "22222222-2222-4222-a222-222222222222";
  const optA = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
  const optB = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";

  let db: StatefulDb;

  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
    mockUser = { id: userA, email: "alice@example.com" };
    db = {
      optimizations: [
        {
          id: optA,
          user_id: userA,
          status: "compiled",
          company_name: "Acme Corp",
          target_role: "Backend Engineer",
        },
        {
          id: optB,
          user_id: userB,
          status: "compiled",
          company_name: "Beta Inc",
          target_role: "Frontend Engineer",
        },
      ],
      versions: [
        {
          id: "ver-a-1",
          user_id: userA,
          optimization_id: optA,
          version_number: 1,
          latex_source: "\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{photo.png}\\end{document}",
          storage_path: `${userA}/optimized-resumes/${optA}/v1.pdf`,
          compiler_status: "success",
        },
      ],
      assets: [],
      cleanupQueue: [],
      storageObjects: new Map(),
      getPublicUrlCalls: 0,
    };
    mockSupabaseInstance = createStatefulMockSupabase(db);
  });

  // ─── 1. MIGRATION & STATIC SECURITY VERIFICATION ───────────────────────────
  describe("1. Migration 0016 Schema, Policies, and Security Guarantees", () => {
    it("parses 0016_optimizer_persistent_assets.sql cleanly via PostgreSQL AST (pglast)", () => {
      const migrationPath = path.resolve(
        __dirname,
        "../supabase/migrations/0016_optimizer_persistent_assets.sql"
      );
      expect(fs.existsSync(migrationPath)).toBe(true);

      const sql = fs.readFileSync(migrationPath, "utf8");
      expect(sql).toContain("'optimizer-assets'");
      expect(sql).toContain("public.resume_optimization_assets");
      expect(sql).toContain("public.optimizer_asset_cleanup_queue");
      expect(sql).toContain("resume_opt_assets_opt_owner_fk");
      expect(sql).toContain("resume_opt_assets_storage_path_prefix_chk");
      expect(sql).toContain("enable row level security");

      const result = execFileSync(
        "python",
        [
          "-c",
          `import pglast; pglast.parse_sql(open(r'${migrationPath.replace(/'/g, "\\'")}', encoding='utf-8').read()); print('OK')`,
        ],
        { encoding: "utf8" }
      );
      expect(result.trim()).toBe("OK");
    });

    it("contains zero service-role keys or getPublicUrl exposure in optimizer code and UI", () => {
      const filesToAudit = [
        "src/features/optimizer/asset-service.ts",
        "src/features/optimizer/actions.ts",
        "src/features/optimizer/optimizer-service.ts",
        "src/features/optimizer/schema.ts",
        "src/app/(app)/resume/optimizer/components/workspace-asset-manager.tsx",
        "src/app/(app)/resume/optimizer/components/workspace-layout.tsx",
        "src/app/(app)/resume/optimizer/[id]/page.tsx",
      ];

      for (const relPath of filesToAudit) {
        const content = fs.readFileSync(path.resolve(__dirname, "..", relPath), "utf8");
        expect(content).not.toMatch(/SERVICE_ROLE/i);
        expect(content).not.toMatch(/getPublicUrl/);
      }
    });
  });

  // ─── 2. UPLOAD & VALIDATION ────────────────────────────────────────────────
  describe("2. Secure Server-Side Upload & Boundary Validation", () => {
    it("uploads valid PNG, normalizes image/jpg to image/jpeg, and accepts valid PDF", async () => {
      const fdPng = new FormData();
      fdPng.append("optimizationId", optA);
      fdPng.append("referencePath", "assets/headshot.png");
      fdPng.append("file", makeFormFile("headshot.png", "image/png", PNG_BYTES));
      const resPng = await uploadOptimizationAssetAction(fdPng);

      expect(resPng.success).toBe(true);
      expect(resPng.asset?.mime_type).toBe("image/png");
      expect(resPng.asset?.sanitized_reference).toBe("assets/headshot.png");
      expect(resPng.asset?.sha256_checksum).toBe(
        crypto.createHash("sha256").update(PNG_BYTES).digest("hex")
      );
      expect((resPng.asset as Record<string, unknown>)?.storage_path).toBeUndefined();

      const fdJpg = new FormData();
      fdJpg.append("optimizationId", optA);
      fdJpg.append("file", makeFormFile("sig.jpg", "image/jpg", JPEG_BYTES));
      const resJpg = await uploadOptimizationAssetAction(fdJpg);
      expect(resJpg.success).toBe(true);
      expect(resJpg.asset?.mime_type).toBe("image/jpeg");

      const fdPdf = new FormData();
      fdPdf.append("optimizationId", optA);
      fdPdf.append("file", makeFormFile("badge.pdf", "application/pdf", PDF_ASSET_BYTES));
      const resPdf = await uploadOptimizationAssetAction(fdPdf);
      expect(resPdf.success).toBe(true);
      expect(resPdf.asset?.mime_type).toBe("application/pdf");

      expect(db.assets).toHaveLength(3);
      expect(db.assets.every((a) => a.storage_path.startsWith(`${userA}/${optA}/${a.id}/`))).toBe(true);
      expect(db.getPublicUrlCalls).toBe(0);
    });

    it("rejects spoofed MIME types and invalid binary magic bytes", async () => {
      // JPEG bytes claiming PNG MIME
      const fdSpoofMime = new FormData();
      fdSpoofMime.append("optimizationId", optA);
      fdSpoofMime.append("file", makeFormFile("fake.png", "image/png", JPEG_BYTES));
      const resSpoof = await uploadOptimizationAssetAction(fdSpoofMime);
      expect(resSpoof.success).toBe(false);
      expect(resSpoof.error).toMatch(/Spoofed or mismatched MIME/i);

      // Plain text pretending PNG
      const fdInvalidBytes = new FormData();
      fdInvalidBytes.append("optimizationId", optA);
      fdInvalidBytes.append("file", makeFormFile("corrupt.png", "image/png", TEXT_BYTES));
      const resBadBytes = await uploadOptimizationAssetAction(fdInvalidBytes);
      expect(resBadBytes.success).toBe(false);
      expect(resBadBytes.error).toMatch(/Invalid asset file signature/i);

      expect(db.assets).toHaveLength(0);
      expect(db.storageObjects.size).toBe(0);
    });

    it("rejects oversized (>2MB) asset, >10 assets, and >5MB aggregate uploads", async () => {
      // >2MB single file
      const over2Mb = Buffer.concat([PNG_BYTES, Buffer.alloc(2 * 1024 * 1024 + 100)]);
      const fdBig = new FormData();
      fdBig.append("optimizationId", optA);
      fdBig.append("file", makeFormFile("huge.png", "image/png", over2Mb));
      const resBig = await uploadOptimizationAssetAction(fdBig);
      expect(resBig.success).toBe(false);
      expect(resBig.error).toContain("exceeds maximum file size of 2MB");

      // >5MB aggregate (two 2MB + one 1.2MB)
      const chunk19Mb = Buffer.concat([PNG_BYTES, Buffer.alloc(1.9 * 1024 * 1024)]);
      for (const name of ["a.png", "b.png"]) {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(name, "image/png", chunk19Mb));
        expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);
      }
      const fdThird = new FormData();
      fdThird.append("optimizationId", optA);
      fdThird.append("file", makeFormFile("c.png", "image/png", chunk19Mb));
      const resOver5 = await uploadOptimizationAssetAction(fdThird);
      expect(resOver5.success).toBe(false);
      expect(resOver5.error).toContain("5MB limit");

      // >10 assets count limit (fresh optimization)
      db.assets = [];
      db.storageObjects.clear();
      for (let i = 1; i <= 10; i++) {
        const fd = new FormData();
        fd.append("optimizationId", optA);
        fd.append("file", makeFormFile(`icon_${i}.png`, "image/png", PNG_BYTES));
        expect((await uploadOptimizationAssetAction(fd)).success).toBe(true);
      }
      const fd11 = new FormData();
      fd11.append("optimizationId", optA);
      fd11.append("file", makeFormFile("icon_11.png", "image/png", PNG_BYTES));
      const res11 = await uploadOptimizationAssetAction(fd11);
      expect(res11.success).toBe(false);
      expect(res11.error).toContain("Maximum of 10 assets");
    });

    it("rejects duplicate references without silently overwriting and blocks path traversal", async () => {
      const fd1 = new FormData();
      fd1.append("optimizationId", optA);
      fd1.append("referencePath", "assets/logo.png");
      fd1.append("file", makeFormFile("logo.png", "image/png", PNG_BYTES));
      expect((await uploadOptimizationAssetAction(fd1)).success).toBe(true);

      const fdDup = new FormData();
      fdDup.append("optimizationId", optA);
      fdDup.append("referencePath", "./assets/logo.png");
      fdDup.append("file", makeFormFile("logo.png", "image/png", PNG_BYTES));
      const resDup = await uploadOptimizationAssetAction(fdDup);
      expect(resDup.success).toBe(false);
      expect(resDup.error).toContain("already exists");

      for (const badPath of ["../escape.png", "../../etc/passwd.png", "/etc/photo.png", "document.pdf", "https://evil.com/a.png"]) {
        const fdTrav = new FormData();
        fdTrav.append("optimizationId", optA);
        fdTrav.append("referencePath", badPath);
        fdTrav.append("file", makeFormFile("bad.png", "image/png", PNG_BYTES));
        const resTrav = await uploadOptimizationAssetAction(fdTrav);
        expect(resTrav.success).toBe(false);
      }
    });

    it("blocks unauthenticated and cross-user upload attempts", async () => {
      mockUser = null;
      const fdUnauth = new FormData();
      fdUnauth.append("optimizationId", optA);
      fdUnauth.append("file", makeFormFile("photo.png", "image/png", PNG_BYTES));
      const resUnauth = await uploadOptimizationAssetAction(fdUnauth);
      expect(resUnauth.success).toBe(false);
      expect(resUnauth.error).toContain("Authentication required");

      mockUser = { id: userA, email: "alice@example.com" };
      const fdCross = new FormData();
      fdCross.append("optimizationId", optB); // Owned by User B!
      fdCross.append("file", makeFormFile("photo.png", "image/png", PNG_BYTES));
      const resCross = await uploadOptimizationAssetAction(fdCross);
      expect(resCross.success).toBe(false);
      expect(resCross.error).toContain("access denied");
      expect(db.storageObjects.size).toBe(0);
    });
  });

  // ─── 3. PERSISTENCE, RELOAD & COMPILATION RESTORATION ──────────────────────
  describe("3. Persistence Across Reloads & Server-Side Compile Restoration", () => {
    it("persists initial resources on createOptimizationAction and restores them on reload + recompile", async () => {
      const texWithImg = `\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{assets/headshot.png}\n\\end{document}`;
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody: "\\includegraphics{assets/headshot.png}\n\\section{Experience}\n\\resumeItem{Built Java APIs.}",
          bulletDiff: [],
        }),
        model: "gemini-2.5-flash",
      });

      let recompileSawResourcesCount = 0;
      let recompileSawHeadshotBase64 = "";
      vi.spyOn(defaultLatexCompiler, "compile").mockImplementation(async (opts) => {
        recompileSawResourcesCount = opts.resources?.length || 0;
        recompileSawHeadshotBase64 = opts.resources?.[0]?.contentBase64 || "";
        return {
          success: true,
          pdfBuffer: Buffer.from(PDF_ASSET_BYTES),
          pageCount: 1,
          isOnePage: true,
          logs: "Compiled OK",
        };
      });

      const createRes = await createOptimizationAction({
        targetRole: "Backend Engineer",
        companyName: "Stripe",
        rawJdText: "Looking for senior Java microservices developer.",
        rawTexSource: texWithImg,
        resources: [
          {
            path: "assets/headshot.png",
            contentBase64: PNG_BYTES.toString("base64"),
            mimeType: "image/png",
          },
        ],
      });

      expect(createRes.success).toBe(true);
      const createdId = createRes.optimizationId!;
      expect(db.assets.some((a) => a.optimization_id === createdId)).toBe(true);

      // Simulate browser reload -> retrieve persisted asset list
      const reloadAssetsRes = await listOptimizationAssetsAction(createdId);
      expect(reloadAssetsRes.success).toBe(true);
      expect(reloadAssetsRes.assets).toHaveLength(1);
      expect(reloadAssetsRes.assets?.[0].sanitized_reference).toBe("assets/headshot.png");

      // Recompile WITHOUT passing client resources -> server downloads bytes from private storage!
      const recompileRes = await recompileVersionAction({
        optimizationId: createdId,
        latexSource: texWithImg,
      });

      expect(recompileRes.success).toBe(true);
      expect(recompileSawResourcesCount).toBe(1);
      expect(recompileSawHeadshotBase64).toBe(PNG_BYTES.toString("base64"));
      expect(db.getPublicUrlCalls).toBe(0);
    });

    it("fails closed when storage object is missing or metadata for referenced image is missing", async () => {
      // Upload valid asset then delete underlying storage object directly (external orphan/loss)
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("referencePath", "photo.png");
      fd.append("file", makeFormFile("photo.png", "image/png", PNG_BYTES));
      const uploaded = await uploadOptimizationAssetAction(fd);
      expect(uploaded.success).toBe(true);

      const assetRow = db.assets[0];
      db.storageObjects.delete(`optimizer-assets:${assetRow.storage_path}`);

      const recompileMissingObj = await recompileVersionAction({
        optimizationId: optA,
        latexSource: "\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{photo.png}\\end{document}",
      });
      expect(recompileMissingObj.success).toBe(false);
      expect(recompileMissingObj.error).toContain("missing from private storage");
      expect(db.assets[0].status).toBe("missing_storage");

      // Missing metadata for referenced image
      db.assets = [];
      const recompileMissingMeta = await recompileVersionAction({
        optimizationId: optA,
        latexSource: "\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{untracked.png}\\end{document}",
      });
      expect(recompileMissingMeta.success).toBe(false);
      expect(recompileMissingMeta.error).toContain("Missing image asset: 'untracked.png'");
    });

    it("handles storage upload failure and rolls back storage object when metadata insertion fails", async () => {
      db.failNextStorageUpload = "Bucket write quota exceeded";
      const fd1 = new FormData();
      fd1.append("optimizationId", optA);
      fd1.append("file", makeFormFile("fail_up.png", "image/png", PNG_BYTES));
      const res1 = await uploadOptimizationAssetAction(fd1);
      expect(res1.success).toBe(false);
      expect(res1.error).toContain("storage upload failed");
      expect(db.assets).toHaveLength(0);

      // Metadata insert fails after storage upload -> rolls back uploaded storage object!
      db.failNextAssetInsert = "DB connection reset";
      const fd2 = new FormData();
      fd2.append("optimizationId", optA);
      fd2.append("file", makeFormFile("rollback.png", "image/png", PNG_BYTES));
      const res2 = await uploadOptimizationAssetAction(fd2);
      expect(res2.success).toBe(false);
      expect(res2.error).toContain("Asset metadata persistence failed");
      expect(res2.error).toContain("rolled back cleanly");
      expect(db.storageObjects.size).toBe(0);
      expect(db.assets).toHaveLength(0);

      // Partial rollback failure queues object in optimizer_asset_cleanup_queue!
      db.failNextAssetInsert = "DB write timeout";
      db.failNextStorageRemove = "Transient storage 503";
      const fd3 = new FormData();
      fd3.append("optimizationId", optA);
      fd3.append("file", makeFormFile("queued.png", "image/png", PNG_BYTES));
      const res3 = await uploadOptimizationAssetAction(fd3);
      expect(res3.success).toBe(false);
      expect(res3.error).toContain("queued for retry");
      expect(db.cleanupQueue).toHaveLength(1);
      expect(db.storageObjects.size).toBe(1);

      // Subsequent retry sweeps orphaned storage object cleanly
      const retryRes = await retryOptimizationAssetCleanupAction();
      expect(retryRes.success).toBe(true);
      expect(retryRes.resolved).toBe(1);
      expect(db.cleanupQueue).toHaveLength(0);
      expect(db.storageObjects.size).toBe(0);
    });
  });

  // ─── 4. DELETION, ORPHAN CLEANUP & CROSS-USER SECURITY (MOCKED RLS) ────────
  describe("4. Deletion, Orphan Cleanup & Mocked Cross-User Access Isolation", () => {
    it("prevents User B from listing, downloading/compiling, or deleting User A assets", async () => {
      mockUser = { id: userA, email: "alice@example.com" };
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("referencePath", "alice_photo.png");
      fd.append("file", makeFormFile("alice_photo.png", "image/png", PNG_BYTES));
      const up = await uploadOptimizationAssetAction(fd);
      expect(up.success).toBe(true);
      const assetId = up.asset!.id;

      // Switch session to User B
      mockUser = { id: userB, email: "bob@example.com" };

      const listB = await listOptimizationAssetsAction(optA);
      expect(listB.success).toBe(false);
      expect(listB.error).toContain("access denied");

      const delB = await deleteOptimizationAssetAction({ optimizationId: optA, assetId });
      expect(delB.success).toBe(false);
      expect(delB.error).toContain("access denied");

      const delOptB = await deleteOptimizationAction(optA);
      expect(delOptB.success).toBe(false);
      expect(delOptB.error).toContain("access denied");

      const assetSvc = new OptimizerAssetService(mockSupabaseInstance as never);
      const dlAttempt = await assetSvc.resolveResourcesForCompilation(userB, optA);
      expect(dlAttempt.success).toBe(false);
      expect(dlAttempt.error).toContain("access denied");

      const recompileAttemptB = await recompileVersionAction({
        optimizationId: optA,
        latexSource: "\\documentclass{article}\\begin{document}Hi\\end{document}",
      });
      expect(recompileAttemptB.success).toBe(false);
      expect(recompileAttemptB.error).toContain("access denied");

      expect(db.assets).toHaveLength(1);
      expect(db.storageObjects.size).toBe(1);
    });

    it("detects storage checksum mismatch and retries orphan cleanup after failed optimization storage delete", async () => {
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("referencePath", "photo.png");
      fd.append("file", makeFormFile("photo.png", "image/png", PNG_BYTES));
      const up = await uploadOptimizationAssetAction(fd);
      expect(up.success).toBe(true);

      // Corrupt storage object while keeping valid PNG magic bytes so checksum catches tampering
      const asset = db.assets[0];
      const tamperedPng = Buffer.concat([PNG_BYTES, Buffer.from([0x00])]);
      db.storageObjects.set(`optimizer-assets:${asset.storage_path}`, {
        bucket: "optimizer-assets",
        buffer: tamperedPng,
        mimeType: "image/png",
      });

      const recompileTampered = await recompileVersionAction({
        optimizationId: optA,
        latexSource: "\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{photo.png}\\end{document}",
      });
      expect(recompileTampered.success).toBe(false);
      expect(recompileTampered.error).toContain("checksum mismatch");

      // Delete optimization when storage remove fails -> queues orphan safely, deletes DB run, and retries cleanly
      db.failNextStorageRemove = "Transient network error";
      const delQueued = await deleteOptimizationAction(optA);
      expect(delQueued.success).toBe(true);
      expect(delQueued.queuedOrphans).toBe(1);
      expect(db.optimizations.some((o) => o.id === optA)).toBe(false);
      expect(db.cleanupQueue).toHaveLength(1);

      const sweep = await retryOptimizationAssetCleanupAction();
      expect(sweep.success).toBe(true);
      expect(sweep.resolved).toBe(1);
      expect(sweep.remaining).toBe(0);
      expect(db.cleanupQueue).toHaveLength(0);
    });

    it("handles partial storage/DB delete failure safely and removes optimization assets cleanly", async () => {
      const fd = new FormData();
      fd.append("optimizationId", optA);
      fd.append("referencePath", "photo.png");
      fd.append("file", makeFormFile("photo.png", "image/png", PNG_BYTES));
      const up = await uploadOptimizationAssetAction(fd);
      expect(up.success).toBe(true);
      const assetId = up.asset!.id;

      // Fail storage remove -> abort DB delete so metadata isn't silently lost
      db.failNextStorageRemove = "Storage timeout";
      const failRm = await deleteOptimizationAssetAction({ optimizationId: optA, assetId });
      expect(failRm.success).toBe(false);
      expect(db.assets).toHaveLength(1);

      // Fail DB delete after storage remove -> marks missing_storage and reports partial failure cleanly
      db.failNextAssetDelete = "DB delete lock timeout";
      const partialDbFail = await deleteOptimizationAssetAction({ optimizationId: optA, assetId });
      expect(partialDbFail.success).toBe(false);
      expect(partialDbFail.error).toContain("metadata deletion failed");
      expect(db.assets[0].status).toBe("missing_storage");
      expect(db.storageObjects.size).toBe(0);

      // Retry removal succeeds cleanly now that missing_storage row allows cleanup
      const cleanDel = await deleteOptimizationAssetAction({ optimizationId: optA, assetId });
      expect(cleanDel.success).toBe(true);
      expect(db.assets).toHaveLength(0);

      // Delete entire optimization with assets -> removes both storage object & DB records cleanly
      const fd2 = new FormData();
      fd2.append("optimizationId", optA);
      fd2.append("referencePath", "logo2.png");
      fd2.append("file", makeFormFile("logo2.png", "image/png", PNG_BYTES));
      expect((await uploadOptimizationAssetAction(fd2)).success).toBe(true);

      const delOpt = await deleteOptimizationAction(optA);
      expect(delOpt.success).toBe(true);
      expect(delOpt.removedAssets).toBe(1);
      expect(delOpt.queuedOrphans).toBe(0);
      expect(db.optimizations.some((o) => o.id === optA)).toBe(false);
      expect(db.storageObjects.size).toBe(0);
    });
  });

  // ─── 5. COMPACT WORKSPACE ASSET MANAGER UI SSR CHECK ──────────────────────
  describe("5. WorkspaceAssetManager Compact UI Status Rendering", () => {
    it("renders filename, file type, formatted size, stored/missing status, and unavailable warnings", () => {
      const sampleAssets: OptimizerAssetSummary[] = [
        {
          id: "11111111-1111-4111-a111-000000000001",
          user_id: userA,
          optimization_id: optA,
          original_filename: "headshot_2026.png",
          sanitized_reference: "assets/headshot.png",
          mime_type: "image/png",
          file_size_bytes: 43008,
          sha256_checksum: "a".repeat(64),
          status: "ready",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "11111111-1111-4111-a111-000000000002",
          user_id: userA,
          optimization_id: optA,
          original_filename: "lost_sig.jpg",
          sanitized_reference: "lost_sig.jpg",
          mime_type: "image/jpeg",
          file_size_bytes: 12000,
          sha256_checksum: "b".repeat(64),
          status: "missing_storage",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];

      const tex = `\\documentclass{article}\\begin{document}\\includegraphics{assets/headshot.png}\\includegraphics{missing_badge.png}\\end{document}`;
      const html = renderToStaticMarkup(
        React.createElement(WorkspaceAssetManager, {
          optimizationId: optA,
          texSource: tex,
          assets: sampleAssets,
          onAssetsChange: () => {},
        })
      );

      expect(html).toContain("assets/headshot.png");
      expect(html).toContain("PNG");
      expect(html).toContain("42.0 KB");
      expect(html).toContain("Stored • Ready for Compile");
      expect(html).toContain("lost_sig.jpg");
      expect(html).toContain("Missing in Storage • Unavailable");
      expect(html).toContain("missing_badge.png");
      expect(html).toContain("Remove asset assets/headshot.png");
    });
  });
});
