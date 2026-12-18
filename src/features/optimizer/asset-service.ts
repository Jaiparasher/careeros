import "server-only";

import crypto from "crypto";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAX_RESOURCE_COUNT,
  MAX_SINGLE_ASSET_SIZE,
  MAX_TOTAL_ASSETS_SIZE,
} from "./compiler-adapter";
import { normalizeAssetPath, validateAssetSignature } from "./dependency-analyzer";
import {
  OPTIMIZER_ASSETS_BUCKET,
  type AssetMimeType,
  type CleanupQueueItem,
  type CompilerResource,
  type ResumeOptimizationAssetRow,
  compilerResourceSchema,
} from "./schema";

export const MAX_CLEANUP_RETRY_ATTEMPTS = 5;

const SUPPORTED_EXT_BY_MIME: Record<AssetMimeType, string[]> = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "application/pdf": [".pdf"],
};

function detectMimeFromMagicBytes(buffer: Buffer | Uint8Array): AssetMimeType | null {
  if (!buffer || buffer.length === 0) return null;

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  if (buffer.length >= 5 && Buffer.from(buffer.subarray(0, 5)).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }

  return null;
}

function canonicalizeDeclaredMime(mimeType?: string | null): string | null {
  const clean = (mimeType || "").toLowerCase().trim();
  if (!clean || clean === "application/octet-stream") return null;
  if (clean === "image/jpg") return "image/jpeg";
  return clean;
}

export function sanitizeAndValidateAssetRef(
  originalFilename: string,
  rawReference?: string
): {
  valid: boolean;
  sanitizedReference?: string;
  cleanBasename?: string;
  cleanOriginalFilename?: string;
  error?: string;
} {
  const targetRaw = (rawReference || originalFilename || "").trim();
  const origRaw = (originalFilename || targetRaw).trim();

  if (!targetRaw || !origRaw) {
    return { valid: false, error: "Asset filename or reference path cannot be empty." };
  }

  if (/\0/.test(targetRaw) || /\0/.test(origRaw)) {
    return { valid: false, error: "Invalid null bytes in asset filename or reference." };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(targetRaw) || /^data:/i.test(targetRaw)) {
    return { valid: false, error: `External or data URL references are forbidden: '${targetRaw}'.` };
  }

  // Reject traversal, backslash absolute prefixes, Windows drive letters, or leading slash
  if (
    /(?:^|[/\\])\.\.(?:$|[/\\])/.test(targetRaw) ||
    /(?:^|[/\\])\.\.(?:$|[/\\])/.test(origRaw) ||
    targetRaw.startsWith("/") ||
    targetRaw.startsWith("\\") ||
    /^[a-zA-Z]:/.test(targetRaw) ||
    origRaw.startsWith("/") ||
    origRaw.startsWith("\\") ||
    /^[a-zA-Z]:/.test(origRaw)
  ) {
    return {
      valid: false,
      error: `Unsafe asset path traversal detected: '${targetRaw}'. Only relative paths are allowed.`,
    };
  }

  const normalized = normalizeAssetPath(targetRaw);
  const resourceCheck = compilerResourceSchema.shape.path.safeParse(normalized);
  if (!resourceCheck.success) {
    return {
      valid: false,
      error: `Invalid asset reference '${targetRaw}': ${resourceCheck.error.issues[0]?.message || "Invalid path"}`,
    };
  }

  const lowerNorm = normalized.toLowerCase();
  if (lowerNorm === "document.tex" || lowerNorm === "document.pdf") {
    return {
      valid: false,
      error: `Forbidden asset path '${normalized}': conflicts with LaTeX build artifacts.`,
    };
  }

  const baseRaw = path.posix.basename(normalized);
  const cleanBasename = baseRaw.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!cleanBasename || cleanBasename === "." || cleanBasename === "..") {
    return { valid: false, error: "Invalid asset filename after sanitization." };
  }

  const cleanOriginalFilename = path.posix
    .basename(origRaw.replace(/\\/g, "/"))
    .replace(/[^a-zA-Z0-9._-]/g, "_");

  return {
    valid: true,
    sanitizedReference: normalized,
    cleanBasename,
    cleanOriginalFilename: cleanOriginalFilename || cleanBasename,
  };
}

export function validateAssetBinaryAndMime(
  buffer: Buffer,
  declaredMime?: string | null,
  reference?: string
): { valid: boolean; mimeType?: AssetMimeType; error?: string } {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: "Asset file is empty (0 bytes)." };
  }

  if (buffer.length > MAX_SINGLE_ASSET_SIZE) {
    return {
      valid: false,
      error: `Asset exceeds maximum file size of 2MB (actual: ${(buffer.length / (1024 * 1024)).toFixed(2)}MB).`,
    };
  }

  // Always inspect actual magic bytes rather than trusting browser MIME/filename
  const actualMime = detectMimeFromMagicBytes(buffer);
  if (!actualMime) {
    return {
      valid: false,
      error: "Invalid asset file signature: binary content does not match PNG, JPEG, or PDF magic bytes.",
    };
  }

  const canonicalDeclared = canonicalizeDeclaredMime(declaredMime);
  if (canonicalDeclared) {
    if (
      canonicalDeclared !== "image/png" &&
      canonicalDeclared !== "image/jpeg" &&
      canonicalDeclared !== "application/pdf"
    ) {
      return {
        valid: false,
        error: `Unsupported asset MIME type '${declaredMime}'. Supported formats: PNG, JPEG, PDF.`,
      };
    }

    if (canonicalDeclared !== actualMime) {
      return {
        valid: false,
        error: `Spoofed or mismatched MIME type: declared '${declaredMime}', but file signature is '${actualMime}'.`,
      };
    }
  }

  const sigCheck = validateAssetSignature(buffer, actualMime);
  if (!sigCheck.valid) {
    return { valid: false, error: sigCheck.error };
  }

  if (reference) {
    const ext = path.posix.extname(reference).toLowerCase();
    if (ext && !SUPPORTED_EXT_BY_MIME[actualMime].includes(ext)) {
      return {
        valid: false,
        error: `File extension '${ext}' does not match detected binary content type '${actualMime}'.`,
      };
    }
  }

  return { valid: true, mimeType: actualMime };
}

async function readStorageBlobAsBuffer(blobOrBuffer: unknown): Promise<Buffer> {
  if (!blobOrBuffer) return Buffer.alloc(0);
  if (Buffer.isBuffer(blobOrBuffer)) return blobOrBuffer;
  if (blobOrBuffer instanceof Uint8Array) return Buffer.from(blobOrBuffer);
  if (typeof (blobOrBuffer as Blob).arrayBuffer === "function") {
    return Buffer.from(await (blobOrBuffer as Blob).arrayBuffer());
  }
  return Buffer.alloc(0);
}

function isStorageNotFoundError(errMessage?: string | null): boolean {
  if (!errMessage) return false;
  return /not found|no such|404|object_not_found/i.test(errMessage);
}

export function isMissingRelationOrRpcError(
  error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code || "").toUpperCase();
  if (code === "42P01" || code === "42883" || code === "PGRST205" || code === "PGRST202") {
    return true;
  }
  const msg = `${error.message || ""} ${error.details || ""}`.toLowerCase();
  return (
    msg.includes("could not find the table") ||
    msg.includes("could not find the function") ||
    (msg.includes("relation") && msg.includes("does not exist")) ||
    msg.includes("schema cache")
  );
}

export class OptimizerAssetService {
  constructor(private supabase: SupabaseClient) {}

  /**
   * Synchronous check verifying the Supabase client exposes full CRUD query-builder methods.
   * Note: on real Supabase JS clients this always returns true even if migration 0016 is unapplied;
   * use `verifyAssetsInfrastructure()` to probe live table and bucket readiness.
   */
  hasAssetsTableSupport(): boolean {
    try {
      const builder = this.supabase.from("resume_optimization_assets") as unknown as {
        select?: unknown;
        insert?: unknown;
        update?: unknown;
        delete?: unknown;
      };
      return Boolean(
        builder &&
          typeof builder.select === "function" &&
          typeof builder.insert === "function" &&
          typeof builder.update === "function" &&
          typeof builder.delete === "function"
      );
    } catch {
      return false;
    }
  }

  /**
   * Performs a lightweight read-only check against the database and (optionally) private storage
   * to confirm optimizer asset infrastructure (migrations 0016/0017) is actually present.
   */
  async verifyAssetsInfrastructure(options?: {
    requireBucketCheck?: boolean;
  }): Promise<{ ready: boolean; reason?: string }> {
    if (!this.hasAssetsTableSupport()) {
      return {
        ready: false,
        reason:
          "Optimizer assets table support is unavailable (migration 0016 not applied). Apply migrations 0016 and 0017 before attaching image/class assets.",
      };
    }

    try {
      const selectQuery = this.supabase
        .from("resume_optimization_assets")
        .select("id") as unknown as {
        limit?: (n: number) => Promise<{
          error: { code?: string; message: string; details?: string } | null;
        }>;
      };

      if (selectQuery && typeof selectQuery.limit === "function") {
        const { error: probeErr } = await selectQuery.limit(1);
        if (probeErr) {
          if (isMissingRelationOrRpcError(probeErr)) {
            return {
              ready: false,
              reason:
                "Optimizer assets database table is unavailable (migration 0016 not applied). Apply migrations 0016 and 0017 before attaching image/class assets.",
            };
          }
          return {
            ready: false,
            reason: `Optimizer assets database check failed: ${probeErr.message}`,
          };
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ready: false,
        reason: `Optimizer assets database probe failed: ${msg}`,
      };
    }

    if (options?.requireBucketCheck) {
      const storageBucket = this.supabase.storage?.from?.(OPTIMIZER_ASSETS_BUCKET) as
        | {
            list?: (
              path?: string,
              opts?: { limit?: number }
            ) => Promise<{ error: { message: string } | null }>;
          }
        | undefined;

      if (storageBucket && typeof storageBucket.list === "function") {
        try {
          const { error: bucketErr } = await storageBucket.list("", { limit: 1 });
          if (bucketErr) {
            return {
              ready: false,
              reason: `Optimizer assets storage bucket '${OPTIMIZER_ASSETS_BUCKET}' is unavailable: ${bucketErr.message}`,
            };
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ready: false,
            reason: `Optimizer assets storage bucket probe failed: ${msg}`,
          };
        }
      }
    }

    return { ready: true };
  }

  async assertOptimizationOwnership(userId: string, optimizationId: string): Promise<void> {
    const { data, error } = await this.supabase
      .from("resume_optimizations")
      .select("id, user_id")
      .eq("id", optimizationId)
      .eq("user_id", userId)
      .single();

    if (error || !data || data.user_id !== userId) {
      throw new Error("Optimization not found or access denied.");
    }
  }

  async listAssets(userId: string, optimizationId: string): Promise<ResumeOptimizationAssetRow[]> {
    await this.assertOptimizationOwnership(userId, optimizationId);

    const { data, error } = await this.supabase
      .from("resume_optimization_assets")
      .select("*")
      .eq("optimization_id", optimizationId)
      .eq("user_id", userId)
      .neq("status", "deleting")
      .neq("status", "uploading")
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(`Failed to load optimization assets: ${error.message}`);
    }

    return (data || []) as ResumeOptimizationAssetRow[];
  }

  async uploadAsset(
    userId: string,
    params: {
      optimizationId: string;
      buffer: Buffer;
      originalFilename: string;
      declaredMimeType?: string | null;
      referencePath?: string;
    }
  ): Promise<ResumeOptimizationAssetRow> {
    const { optimizationId, buffer, originalFilename, declaredMimeType, referencePath } = params;

    // 1. Enforce optimization ownership first
    await this.assertOptimizationOwnership(userId, optimizationId);

    // 2. Validate & sanitize reference + filename (blocks traversal and conflicting build paths)
    const pathResult = sanitizeAndValidateAssetRef(originalFilename, referencePath);
    if (
      !pathResult.valid ||
      !pathResult.sanitizedReference ||
      !pathResult.cleanBasename ||
      !pathResult.cleanOriginalFilename
    ) {
      throw new Error(pathResult.error || "Invalid asset filename.");
    }

    // 3. Validate binary size and magic bytes (never trust declared MIME alone)
    const binCheck = validateAssetBinaryAndMime(
      buffer,
      declaredMimeType,
      pathResult.sanitizedReference
    );
    if (!binCheck.valid || !binCheck.mimeType) {
      throw new Error(binCheck.error || "Invalid asset binary content.");
    }

    const checksum = crypto.createHash("sha256").update(buffer).digest("hex");
    const hasReservationRpc =
      typeof (this.supabase as unknown as { rpc?: unknown }).rpc === "function";

    let assetId: string;
    let storagePath: string;
    let reservedRow = false;

    if (hasReservationRpc) {
      // 4A. Atomic DB quota reservation (serializes concurrent uploads per optimization via FOR UPDATE)
      const { data: reservedData, error: rpcErr } = await this.supabase.rpc(
        "reserve_optimization_asset_upload",
        {
          p_optimization_id: optimizationId,
          p_original_filename: pathResult.cleanOriginalFilename,
          p_sanitized_reference: pathResult.sanitizedReference,
          p_clean_basename: pathResult.cleanBasename,
          p_mime_type: binCheck.mimeType,
          p_file_size_bytes: buffer.length,
          p_sha256_checksum: checksum,
        }
      );

      const unwrapped = Array.isArray(reservedData) ? reservedData[0] : reservedData;
      if (rpcErr || !unwrapped) {
        throw new Error(rpcErr?.message || "Failed to reserve asset quota slot.");
      }

      const reserved = unwrapped as ResumeOptimizationAssetRow;
      assetId = reserved.id;
      storagePath = reserved.storage_path;
      reservedRow = true;

      if (!storagePath.startsWith(`${userId}/${optimizationId}/${assetId}/`)) {
        await this.releaseUploadingReservation(userId, assetId);
        throw new Error("Invalid reserved storage path ownership prefix.");
      }
    } else {
      // 4B. Sequential fallback (for simplified mock clients without .rpc)
      const { data: existingRows, error: listErr } = await this.supabase
        .from("resume_optimization_assets")
        .select("id, sanitized_reference, file_size_bytes, status")
        .eq("optimization_id", optimizationId)
        .eq("user_id", userId)
        .neq("status", "deleting");

      if (listErr) {
        throw new Error(`Failed to verify existing assets: ${listErr.message}`);
      }

      const activeAssets = (existingRows || []) as Array<{
        id: string;
        sanitized_reference: string;
        file_size_bytes: number;
        status: string;
      }>;

      const targetLower = pathResult.sanitizedReference.toLowerCase();
      const conflict = activeAssets.find(
        (a) => normalizeAssetPath(a.sanitized_reference).toLowerCase() === targetLower
      );
      if (conflict) {
        throw new Error(
          `An asset referencing '${pathResult.sanitizedReference}' already exists for this optimization. Remove the existing asset explicitly before re-uploading.`
        );
      }

      if (activeAssets.length >= MAX_RESOURCE_COUNT) {
        throw new Error(`Maximum of ${MAX_RESOURCE_COUNT} assets allowed per optimization.`);
      }

      const existingTotalBytes = activeAssets.reduce(
        (sum, item) => sum + Number(item.file_size_bytes || 0),
        0
      );
      if (existingTotalBytes + buffer.length > MAX_TOTAL_ASSETS_SIZE) {
        throw new Error(
          `Total assets size cannot exceed 5MB limit (current: ${(existingTotalBytes / (1024 * 1024)).toFixed(2)}MB).`
        );
      }

      assetId = crypto.randomUUID();
      storagePath = `${userId}/${optimizationId}/${assetId}/${pathResult.cleanBasename}`;
      if (!storagePath.startsWith(`${userId}/${optimizationId}/${assetId}/`)) {
        throw new Error("Invalid generated storage path ownership prefix.");
      }
    }

    // 5. Upload binary to private Supabase bucket
    const { error: uploadErr } = await this.supabase.storage
      .from(OPTIMIZER_ASSETS_BUCKET)
      .upload(storagePath, buffer, {
        contentType: binCheck.mimeType,
        upsert: false,
      });

    if (uploadErr) {
      if (reservedRow) {
        await this.releaseUploadingReservation(userId, assetId);
      }
      throw new Error(`Private asset storage upload failed: ${uploadErr.message}`);
    }

    // 6. Finalize metadata row ('ready') or insert directly in fallback mode
    if (reservedRow) {
      const { data: committedRow, error: commitErr } = await this.supabase
        .from("resume_optimization_assets")
        .update({ status: "ready" })
        .eq("id", assetId)
        .eq("user_id", userId)
        .eq("status", "uploading")
        .select("*")
        .single();

      if (commitErr || !committedRow) {
        const rollbackErr = await this.safeRemoveStorageObject(
          userId,
          optimizationId,
          assetId,
          OPTIMIZER_ASSETS_BUCKET,
          storagePath
        );
        await this.releaseUploadingReservation(userId, assetId);
        const rollbackNote = rollbackErr
          ? ` Storage rollback queued for retry (${rollbackErr}).`
          : " Uploaded storage object rolled back cleanly.";
        throw new Error(
          `Asset metadata persistence failed: ${commitErr?.message || "Unknown database error"}.${rollbackNote}`
        );
      }

      return committedRow as ResumeOptimizationAssetRow;
    }

    const insertPayload = {
      id: assetId,
      user_id: userId,
      optimization_id: optimizationId,
      original_filename: pathResult.cleanOriginalFilename,
      sanitized_reference: pathResult.sanitizedReference,
      mime_type: binCheck.mimeType,
      file_size_bytes: buffer.length,
      storage_bucket: OPTIMIZER_ASSETS_BUCKET,
      storage_path: storagePath,
      sha256_checksum: checksum,
      status: "ready" as const,
    };

    const { data: insertedRow, error: insertErr } = await this.supabase
      .from("resume_optimization_assets")
      .insert(insertPayload)
      .select("*")
      .single();

    if (insertErr || !insertedRow) {
      const rollbackErr = await this.safeRemoveStorageObject(
        userId,
        optimizationId,
        assetId,
        OPTIMIZER_ASSETS_BUCKET,
        storagePath
      );
      const rollbackNote = rollbackErr
        ? ` Storage rollback queued for retry (${rollbackErr}).`
        : " Uploaded storage object rolled back cleanly.";
      throw new Error(
        `Asset metadata persistence failed: ${insertErr?.message || "Unknown database error"}.${rollbackNote}`
      );
    }

    return insertedRow as ResumeOptimizationAssetRow;
  }

  /**
   * Persists initial assets attached during optimization launch (`OptimizerForm`).
   * Rejects partial failures cleanly by rolling back newly uploaded objects if any asset fails.
   */
  async persistInitialResources(
    userId: string,
    optimizationId: string,
    resources: CompilerResource[]
  ): Promise<ResumeOptimizationAssetRow[]> {
    if (!resources || resources.length === 0) return [];

    const results = await Promise.allSettled(
      resources.map((res) => {
        const buf = Buffer.from(res.contentBase64, "base64");
        return this.uploadAsset(userId, {
          optimizationId,
          buffer: buf,
          originalFilename: path.posix.basename(res.path) || res.path,
          declaredMimeType: res.mimeType,
          referencePath: res.path,
        });
      })
    );

    const uploadedRows: ResumeOptimizationAssetRow[] = [];
    let firstError: unknown = null;

    for (const r of results) {
      if (r.status === "fulfilled") {
        uploadedRows.push(r.value);
      } else if (!firstError) {
        firstError = r.reason;
      }
    }

    if (firstError) {
      // Best-effort cleanup of succeeded uploads from this atomic batch
      await Promise.allSettled(
        uploadedRows.map((uploaded) =>
          this.deleteAsset(userId, optimizationId, uploaded.id)
        )
      );
      throw firstError;
    }

    return uploadedRows;
  }

  /**
   * Retrieves asset binary bytes server-side from private storage for Tectonic compilation.
   * Never uses public storage URLs. Fails closed if persisted metadata points to a missing storage object.
   */
  async resolveResourcesForCompilation(
    userId: string,
    optimizationId: string,
    explicitResources: CompilerResource[] = []
  ): Promise<{
    success: boolean;
    resources: CompilerResource[];
    missingAssetRefs?: string[];
    error?: string;
  }> {
    if (!this.hasAssetsTableSupport()) {
      return { success: true, resources: explicitResources };
    }

    try {
      await this.assertOptimizationOwnership(userId, optimizationId);
    } catch (ownErr: unknown) {
      return {
        success: false,
        resources: [],
        error: ownErr instanceof Error ? ownErr.message : "Optimization not found or access denied.",
      };
    }

    const { data: rows, error: listErr } = await this.supabase
      .from("resume_optimization_assets")
      .select("*")
      .eq("optimization_id", optimizationId)
      .eq("user_id", userId)
      .neq("status", "deleting")
      .neq("status", "uploading")
      .order("created_at", { ascending: true });

    if (listErr) {
      if (isMissingRelationOrRpcError(listErr)) {
        if (explicitResources.length > 0) {
          return {
            success: false,
            resources: [],
            error:
              "Optimizer assets database table is unavailable (migration 0016 not applied). Apply migrations 0016 and 0017 or remove custom assets.",
          };
        }
        return {
          success: true,
          resources: [],
        };
      }
      return {
        success: false,
        resources: [],
        error: `Failed to retrieve optimization assets: ${listErr.message}`,
      };
    }

    const persistedRows = (rows || []) as ResumeOptimizationAssetRow[];
    const resolved: CompilerResource[] = [];
    const seenRefs = new Set<string>();
    const missingStorageRefs: string[] = [];
    let totalBytes = 0;

    for (const row of persistedRows) {
      if (!row.storage_path.startsWith(`${userId}/${optimizationId}/`)) {
        return {
          success: false,
          resources: [],
          error: `Ownership check failed for asset '${row.sanitized_reference}'.`,
        };
      }
    }

    // Download storage objects concurrently while validating integrity in deterministic order
    const downloads = await Promise.all(
      persistedRows.map(async (row) => {
        if (row.status === "missing_storage") {
          return { row, missing: true as const, buf: null };
        }
        const { data: downloaded, error: dlErr } = await this.supabase.storage
          .from(row.storage_bucket || OPTIMIZER_ASSETS_BUCKET)
          .download(row.storage_path);
        if (dlErr || !downloaded) {
          return { row, missing: true as const, buf: null };
        }
        const buf = await readStorageBlobAsBuffer(downloaded);
        if (buf.length === 0) {
          return { row, missing: true as const, buf: null };
        }
        return { row, missing: false as const, buf };
      })
    );

    const missingMarkPromises: Promise<void>[] = [];
    for (const item of downloads) {
      const { row } = item;
      if (item.missing || !item.buf) {
        if (row.status !== "missing_storage") {
          missingMarkPromises.push(this.markAssetStatus(userId, row.id, "missing_storage"));
        }
        missingStorageRefs.push(row.sanitized_reference);
        continue;
      }

      const buf = item.buf;
      // Re-verify signature, checksum, and limits before passing to worker adapter
      const check = validateAssetBinaryAndMime(buf, row.mime_type, row.sanitized_reference);
      if (!check.valid || !check.mimeType) {
        if (missingMarkPromises.length > 0) await Promise.allSettled(missingMarkPromises);
        return {
          success: false,
          resources: [],
          error: `Stored asset '${row.sanitized_reference}' failed binary integrity check: ${check.error}`,
        };
      }

      if (row.sha256_checksum) {
        const actualSha256 = crypto.createHash("sha256").update(buf).digest("hex");
        if (actualSha256 !== row.sha256_checksum) {
          if (missingMarkPromises.length > 0) await Promise.allSettled(missingMarkPromises);
          return {
            success: false,
            resources: [],
            error: `Stored asset '${row.sanitized_reference}' checksum mismatch: binary integrity verification failed.`,
          };
        }
      }

      totalBytes += buf.length;
      if (resolved.length >= MAX_RESOURCE_COUNT || totalBytes > MAX_TOTAL_ASSETS_SIZE) {
        if (missingMarkPromises.length > 0) await Promise.allSettled(missingMarkPromises);
        return {
          success: false,
          resources: [],
          error: "Persisted optimization assets exceed compiler worker resource limits.",
        };
      }

      seenRefs.add(normalizeAssetPath(row.sanitized_reference).toLowerCase());
      resolved.push({
        path: row.sanitized_reference,
        contentBase64: buf.toString("base64"),
        mimeType: check.mimeType,
      });
    }

    if (missingMarkPromises.length > 0) {
      await Promise.allSettled(missingMarkPromises);
    }

    if (missingStorageRefs.length > 0) {
      return {
        success: false,
        resources: [],
        missingAssetRefs: missingStorageRefs,
        error: `Stored asset file missing from private storage: ${missingStorageRefs.join(", ")}. Remove and re-upload the missing asset(s) before compiling.`,
      };
    }

    // Merge any legacy/explicitly supplied non-conflicting resources safely without overwriting stored entries
    for (const extra of explicitResources) {
      const norm = normalizeAssetPath(extra.path).toLowerCase();
      if (!seenRefs.has(norm)) {
        seenRefs.add(norm);
        resolved.push(extra);
      }
    }

    return { success: true, resources: resolved };
  }

  /**
   * Explicitly deletes a single user-owned optimization asset.
   * Never deletes based on user-supplied storage paths; derives storage_path from DB metadata.
   */
  async deleteAsset(
    userId: string,
    optimizationId: string,
    assetId: string
  ): Promise<{ success: boolean; error?: string }> {
    await this.assertOptimizationOwnership(userId, optimizationId);

    const { data: asset, error: fetchErr } = await this.supabase
      .from("resume_optimization_assets")
      .select("*")
      .eq("id", assetId)
      .eq("optimization_id", optimizationId)
      .eq("user_id", userId)
      .single();

    if (fetchErr || !asset) {
      return { success: false, error: "Asset not found or access denied." };
    }

    const typedAsset = asset as ResumeOptimizationAssetRow;
    if (!typedAsset.storage_path.startsWith(`${userId}/${optimizationId}/`)) {
      return { success: false, error: "Access denied: invalid storage path ownership." };
    }

    const bucket = typedAsset.storage_bucket || OPTIMIZER_ASSETS_BUCKET;
    const { error: removeErr } = await this.supabase.storage
      .from(bucket)
      .remove([typedAsset.storage_path]);

    if (removeErr) {
      const canRemoveMissing =
        typedAsset.status === "missing_storage" || isStorageNotFoundError(removeErr.message);
      if (!canRemoveMissing) {
        return {
          success: false,
          error: `Failed to remove private storage object for '${typedAsset.sanitized_reference}': ${removeErr.message}. Metadata was kept so you can retry.`,
        };
      }
    }

    const { error: dbDeleteErr } = await this.supabase
      .from("resume_optimization_assets")
      .delete()
      .eq("id", assetId)
      .eq("optimization_id", optimizationId)
      .eq("user_id", userId);

    if (dbDeleteErr) {
      // Storage object is already gone; update status so UI does not treat it as ready
      await this.markAssetStatus(userId, assetId, "missing_storage");
      return {
        success: false,
        error: `Storage file removed, but metadata deletion failed: ${dbDeleteErr.message}. Please retry removal.`,
      };
    }

    // Remove any entry inserted by AFTER DELETE trigger since storage removal already succeeded
    await this.clearCleanupQueueItem(userId, bucket, typedAsset.storage_path);

    return { success: true };
  }

  /**
   * Deletes an optimization run and its associated private storage assets/PDFs
   * without leaving permanent silent orphans (queues failed storage deletions for retry).
   */
  async deleteOptimizationWithAssets(
    userId: string,
    optimizationId: string
  ): Promise<{
    success: boolean;
    removedAssets: number;
    queuedOrphans: number;
    error?: string;
  }> {
    await this.assertOptimizationOwnership(userId, optimizationId);

    const [{ data: assetRows, error: assetErr }, { data: versionRows }] = await Promise.all([
      this.supabase
        .from("resume_optimization_assets")
        .select("id, storage_bucket, storage_path")
        .eq("optimization_id", optimizationId)
        .eq("user_id", userId),
      this.supabase
        .from("resume_optimization_versions")
        .select("id, storage_path")
        .eq("optimization_id", optimizationId)
        .eq("user_id", userId),
    ]);

    if (assetErr && !isMissingRelationOrRpcError(assetErr)) {
      return {
        success: false,
        removedAssets: 0,
        queuedOrphans: 0,
        error: `Failed to enumerate assets before optimization deletion: ${assetErr.message}`,
      };
    }

    const ownedAssets = (assetErr ? [] : assetRows || []) as Array<{
      id: string;
      storage_bucket?: string;
      storage_path: string;
    }>;

    let removedAssets = 0;
    let queuedOrphans = 0;
    const cleanedStorageItems: Array<{ bucket: string; path: string }> = [];

    for (const a of ownedAssets) {
      if (!a.storage_path.startsWith(`${userId}/${optimizationId}/`)) continue;
      const bucket = a.storage_bucket || OPTIMIZER_ASSETS_BUCKET;
      const errMsg = await this.safeRemoveStorageObject(
        userId,
        optimizationId,
        a.id,
        bucket,
        a.storage_path
      );
      if (errMsg) {
        queuedOrphans += 1;
      } else {
        removedAssets += 1;
        cleanedStorageItems.push({ bucket, path: a.storage_path });
      }
    }

    // Best-effort cleanup of compiled PDF artifacts under career-files too
    const pdfPaths = ((versionRows || []) as Array<{ storage_path: string | null }>)
      .map((v) => v.storage_path)
      .filter((p): p is string => Boolean(p && p.startsWith(`${userId}/optimized-resumes/${optimizationId}/`)));

    for (const pdfPath of pdfPaths) {
      const errMsg = await this.safeRemoveStorageObject(
        userId,
        optimizationId,
        null,
        "career-files",
        pdfPath
      );
      if (errMsg) {
        queuedOrphans += 1;
      } else {
        cleanedStorageItems.push({ bucket: "career-files", path: pdfPath });
      }
    }

    const { error: deleteOptErr } = await this.supabase
      .from("resume_optimizations")
      .delete()
      .eq("id", optimizationId)
      .eq("user_id", userId);

    if (deleteOptErr) {
      return {
        success: false,
        removedAssets,
        queuedOrphans,
        error: `Failed to delete optimization record: ${deleteOptErr.message}`,
      };
    }

    // Clear queue rows created by cascade trigger ONLY for objects already deleted in storage above
    for (const cleaned of cleanedStorageItems) {
      await this.clearCleanupQueueItem(userId, cleaned.bucket, cleaned.path);
    }

    return {
      success: true,
      removedAssets,
      queuedOrphans,
    };
  }

  /**
   * Lists owner-scoped pending or permanently failed cleanup items (strictly filtered by userId).
   */
  async listPendingCleanup(userId: string): Promise<CleanupQueueItem[]> {
    const queueBuilder = this.supabase.from("optimizer_asset_cleanup_queue") as unknown as {
      select?: unknown;
    };
    if (!queueBuilder || typeof queueBuilder.select !== "function") {
      return [];
    }

    const { data, error } = await this.supabase
      .from("optimizer_asset_cleanup_queue")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true });

    if (error || !data) return [];
    return (data as CleanupQueueItem[]).filter((item) => item.user_id === userId);
  }

  /**
   * Idempotently retries removing storage objects previously recorded in optimizer_asset_cleanup_queue.
   * Survives parent optimization deletion; marks permanently failing objects as `failed_permanent`
   * once max_attempts is reached (recoverable explicitly via forceRetryPermanent).
   */
  async retryPendingCleanup(
    userId: string,
    options?: { forceRetryPermanent?: boolean }
  ): Promise<{ resolved: number; remaining: number; permanentlyFailed: number }> {
    const queueBuilder = this.supabase.from("optimizer_asset_cleanup_queue") as unknown as {
      select?: unknown;
    };
    if (!queueBuilder || typeof queueBuilder.select !== "function") {
      return { resolved: 0, remaining: 0, permanentlyFailed: 0 };
    }

    const { data: pending, error } = await this.supabase
      .from("optimizer_asset_cleanup_queue")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: true });

    if (error || !pending) return { resolved: 0, remaining: 0, permanentlyFailed: 0 };

    let resolved = 0;
    let remaining = 0;
    let permanentlyFailed = 0;

    for (const item of pending as CleanupQueueItem[]) {
      if (item.user_id !== userId || !item.storage_path.startsWith(`${userId}/`)) continue;

      if (item.status === "failed_permanent" && !options?.forceRetryPermanent) {
        permanentlyFailed += 1;
        continue;
      }

      const { error: rmErr } = await this.supabase.storage
        .from(item.storage_bucket)
        .remove([item.storage_path]);

      if (!rmErr || isStorageNotFoundError(rmErr.message)) {
        const { data: deletedRows, error: delErr } = await this.supabase
          .from("optimizer_asset_cleanup_queue")
          .delete()
          .eq("id", item.id)
          .eq("user_id", userId)
          .select("id");

        if (!delErr) {
          if (Array.isArray(deletedRows)) {
            resolved += deletedRows.length > 0 ? 1 : 0;
          } else {
            resolved += 1;
          }
        }
      } else {
        const maxAttempts = item.max_attempts || MAX_CLEANUP_RETRY_ATTEMPTS;
        const nextAttempts = (item.attempts || 0) + 1;
        const nextStatus = nextAttempts >= maxAttempts ? "failed_permanent" : "pending";
        const delaySec = Math.min(3600, 30 * Math.pow(2, Math.min(Math.max(nextAttempts - 1, 0), 6)));
        const nowIso = new Date().toISOString();
        const nextRetryAt = new Date(Date.now() + delaySec * 1000).toISOString();

        await this.supabase
          .from("optimizer_asset_cleanup_queue")
          .update({
            attempts: nextAttempts,
            status: nextStatus,
            last_error: rmErr.message,
            last_attempted_at: nowIso,
            next_retry_at: nextRetryAt,
          })
          .eq("id", item.id)
          .eq("user_id", userId);

        if (nextStatus === "failed_permanent") {
          permanentlyFailed += 1;
        } else {
          remaining += 1;
        }
      }
    }

    return { resolved, remaining, permanentlyFailed };
  }

  private async releaseUploadingReservation(userId: string, assetId: string): Promise<void> {
    try {
      await this.supabase
        .from("resume_optimization_assets")
        .delete()
        .eq("id", assetId)
        .eq("user_id", userId)
        .eq("status", "uploading");
    } catch {
      // Best-effort cleanup of failed upload reservation
    }
  }

  private async clearCleanupQueueItem(
    userId: string,
    bucket: string,
    storagePath: string
  ): Promise<void> {
    try {
      const queueBuilder = this.supabase.from("optimizer_asset_cleanup_queue") as unknown as {
        delete?: unknown;
      };
      if (queueBuilder && typeof queueBuilder.delete === "function") {
        await this.supabase
          .from("optimizer_asset_cleanup_queue")
          .delete()
          .eq("user_id", userId)
          .eq("storage_bucket", bucket)
          .eq("storage_path", storagePath);
      }
    } catch {
      // Ignore if queue table does not exist in legacy test mocks
    }
  }

  private async markAssetStatus(
    userId: string,
    assetId: string,
    status: "ready" | "missing_storage" | "deleting"
  ): Promise<void> {
    try {
      await this.supabase
        .from("resume_optimization_assets")
        .update({ status })
        .eq("id", assetId)
        .eq("user_id", userId);
    } catch {
      // Ignore if status update fails during recovery
    }
  }

  private async safeRemoveStorageObject(
    userId: string,
    optimizationId: string,
    assetId: string | null,
    bucket: string,
    storagePath: string
  ): Promise<string | null> {
    if (!storagePath.startsWith(`${userId}/`)) {
      return "Invalid storage ownership prefix";
    }

    const { error } = await this.supabase.storage.from(bucket).remove([storagePath]);
    if (!error || isStorageNotFoundError(error.message)) {
      return null;
    }

    try {
      const queueBuilder = this.supabase.from("optimizer_asset_cleanup_queue") as unknown as {
        upsert?: unknown;
      };
      if (queueBuilder && typeof queueBuilder.upsert === "function") {
        const nowIso = new Date().toISOString();
        let existingAttempts = 0;
        let maxAttempts = MAX_CLEANUP_RETRY_ATTEMPTS;

        try {
          const { data: existingRow } = await this.supabase
            .from("optimizer_asset_cleanup_queue")
            .select("attempts, max_attempts")
            .eq("user_id", userId)
            .eq("storage_bucket", bucket)
            .eq("storage_path", storagePath)
            .maybeSingle();

          if (existingRow) {
            existingAttempts = Number((existingRow as { attempts?: number }).attempts || 0);
            maxAttempts = Number(
              (existingRow as { max_attempts?: number }).max_attempts || MAX_CLEANUP_RETRY_ATTEMPTS
            );
          }
        } catch {
          // Ignore lookup errors on partial mocks
        }

        const nextAttempts = existingAttempts + 1;
        const nextStatus = nextAttempts >= maxAttempts ? "failed_permanent" : "pending";

        await this.supabase.from("optimizer_asset_cleanup_queue").upsert(
          {
            user_id: userId,
            optimization_id: optimizationId,
            asset_id: assetId,
            storage_bucket: bucket,
            storage_path: storagePath,
            attempts: nextAttempts,
            max_attempts: maxAttempts,
            status: nextStatus,
            last_error: error.message,
            last_attempted_at: nowIso,
            next_retry_at: nowIso,
          },
          { onConflict: "storage_bucket,storage_path" }
        );
      }
    } catch {
      // Best-effort queue persistence
    }

    return error.message;
  }
}
