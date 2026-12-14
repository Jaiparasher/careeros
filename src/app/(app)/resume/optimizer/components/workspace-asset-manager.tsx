"use client";

import { useState } from "react";
import {
  ImagePlus,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Trash2,
  Upload,
  Loader2,
} from "lucide-react";
import {
  analyzeLatexDependencies,
  normalizeAssetPath,
  validateAssetSignature,
} from "@/features/optimizer/dependency-analyzer";
import type { OptimizerAssetSummary } from "@/features/optimizer/schema";
import {
  uploadOptimizationAssetAction,
  deleteOptimizationAssetAction,
} from "@/features/optimizer/actions";

const MAX_SINGLE_ASSET_SIZE = 2 * 1024 * 1024;
const MAX_TOTAL_ASSETS_SIZE = 5 * 1024 * 1024;
const MAX_RESOURCE_COUNT = 10;

interface WorkspaceAssetManagerProps {
  optimizationId: string;
  texSource: string;
  assets: OptimizerAssetSummary[];
  onAssetsChange: (assets: OptimizerAssetSummary[]) => void;
  disabled?: boolean;
}

function inferMimeType(file: File): "image/png" | "image/jpeg" | "application/pdf" | null {
  const name = file.name.toLowerCase();
  if (file.type === "image/png" || name.endsWith(".png")) return "image/png";
  if (
    file.type === "image/jpeg" ||
    file.type === "image/jpg" ||
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg")
  ) {
    return "image/jpeg";
  }
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "application/pdf";
  return null;
}

function formatMimeLabel(mimeType: OptimizerAssetSummary["mime_type"]): string {
  if (mimeType === "image/png") return "PNG";
  if (mimeType === "image/jpeg") return "JPEG";
  if (mimeType === "application/pdf") return "PDF";
  return mimeType;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceAssetManager({
  optimizationId,
  texSource,
  assets,
  onAssetsChange,
  disabled = false,
}: WorkspaceAssetManagerProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [removingAssetId, setRemovingAssetId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const readyRefs = assets
    .filter((a) => a.status === "ready")
    .map((a) => a.sanitized_reference);

  const analysis = analyzeLatexDependencies(texSource, readyRefs);
  const referencedSet = new Set(
    analysis.supportedImages.map((img) => normalizeAssetPath(img).toLowerCase())
  );
  const hasStorageErrorAsset = assets.some((a) => a.status === "missing_storage");
  const hasIssues = analysis.hasMissingDependencies || hasStorageErrorAsset;

  async function handleUploadFiles(files: File[], explicitReferencePath?: string) {
    if (files.length === 0) return;
    setActionError(null);
    setIsUploading(true);

    let currentList = [...assets];
    let currentTotalBytes = currentList.reduce((sum, a) => sum + Number(a.file_size_bytes || 0), 0);

    try {
      for (const file of files) {
        if (currentList.length >= MAX_RESOURCE_COUNT) {
          setActionError(`Maximum ${MAX_RESOURCE_COUNT} assets allowed per optimization.`);
          break;
        }

        if (file.size <= 0) {
          setActionError(`File '${file.name}' is empty (0 bytes).`);
          continue;
        }

        if (file.size > MAX_SINGLE_ASSET_SIZE) {
          setActionError(`Asset '${file.name}' exceeds the 2MB per-file limit.`);
          continue;
        }

        if (currentTotalBytes + file.size > MAX_TOTAL_ASSETS_SIZE) {
          setActionError("Total persisted assets size cannot exceed 5MB limit.");
          break;
        }

        const mimeType = inferMimeType(file);
        if (!mimeType) {
          setActionError(
            `Unsupported format '${file.name}'. Only PNG, JPG/JPEG, and PDF assets are supported.`
          );
          continue;
        }

        const buf = await file.arrayBuffer();
        const sig = validateAssetSignature(new Uint8Array(buf), mimeType);
        if (!sig.valid) {
          setActionError(`${file.name}: ${sig.error}`);
          continue;
        }

        const cleanFileName = normalizeAssetPath(file.name);
        const matchedMissingTarget =
          explicitReferencePath ||
          analysis.missingImages.find((target) => {
            const normTarget = normalizeAssetPath(target);
            const targetBase = normTarget.split("/").pop()?.toLowerCase();
            return (
              normTarget.toLowerCase() === cleanFileName.toLowerCase() ||
              targetBase === cleanFileName.toLowerCase()
            );
          });

        const referencePath = matchedMissingTarget
          ? normalizeAssetPath(matchedMissingTarget)
          : cleanFileName;

        const formData = new FormData();
        formData.append("optimizationId", optimizationId);
        formData.append("referencePath", referencePath);
        formData.append("file", file);

        const res = await uploadOptimizationAssetAction(formData);
        if (!res.success || !res.asset) {
          setActionError(res.error || `Failed to upload '${file.name}'.`);
          continue;
        }

        currentList = [...currentList, res.asset];
        currentTotalBytes += res.asset.file_size_bytes;
        onAssetsChange(currentList);
      }
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUploading(false);
    }
  }

  async function handleRemoveAsset(asset: OptimizerAssetSummary) {
    setActionError(null);
    setRemovingAssetId(asset.id);
    try {
      const res = await deleteOptimizationAssetAction({
        optimizationId,
        assetId: asset.id,
      });
      if (!res.success) {
        setActionError(res.error || `Failed to remove asset '${asset.sanitized_reference}'.`);
        return;
      }
      onAssetsChange(assets.filter((item) => item.id !== asset.id));
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingAssetId(null);
    }
  }

  const busy = disabled || isUploading || Boolean(removingAssetId);

  return (
    <div
      className={`rounded-lg border p-2.5 space-y-2 ${
        hasIssues
          ? "border-amber-800/80 bg-amber-950/20"
          : assets.length > 0
          ? "border-emerald-900/60 bg-emerald-950/10"
          : "border-neutral-800 bg-neutral-950/50"
      }`}
    >
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-200">
          <ImagePlus className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span>LaTeX Assets</span>
          <span className="text-[10px] font-normal text-neutral-400">
            ({assets.length} stored
            {analysis.supportedImages.length + analysis.missingImages.length > 0
              ? ` • ${analysis.supportedImages.length}/${
                  analysis.supportedImages.length + analysis.missingImages.length
                } referenced ready`
              : ""}
            )
          </span>
        </div>

        <label
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition cursor-pointer ${
            busy ? "opacity-50 pointer-events-none" : ""
          }`}
        >
          {isUploading ? (
            <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
          ) : (
            <Upload className="h-3 w-3 text-emerald-400" />
          )}
          <span>{isUploading ? "Uploading..." : "Upload Asset"}</span>
          <input
            type="file"
            accept=".png,.jpg,.jpeg,.pdf"
            multiple
            disabled={busy}
            onChange={(e) => {
              const selected = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = "";
              void handleUploadFiles(selected);
            }}
            className="sr-only"
          />
        </label>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded border border-red-800/80 bg-red-950/40 px-2.5 py-1.5 text-[11px] text-red-300 flex items-center gap-1.5"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-400" />
          <span>{actionError}</span>
        </div>
      )}

      {analysis.missingImages.length > 0 && (
        <div className="rounded border border-amber-800/70 bg-amber-950/30 px-2.5 py-2 space-y-1.5">
          <p className="text-[11px] text-amber-300 font-medium flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>Referenced by LaTeX but unavailable for compilation:</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {analysis.missingImages.map((img) => (
              <label
                key={img}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-950/70 border border-amber-700/70 text-[10px] font-mono text-amber-200 cursor-pointer hover:border-amber-500 transition ${
                  busy ? "opacity-50 pointer-events-none" : ""
                }`}
                title={`Click to upload file for ${img}`}
              >
                <Upload className="h-2.5 w-2.5 text-amber-400" />
                <span>{img}</span>
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.pdf"
                  disabled={busy}
                  onChange={(e) => {
                    const selected = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = "";
                    void handleUploadFiles(selected.slice(0, 1), img);
                  }}
                  className="sr-only"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {assets.length > 0 && (
        <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
          {assets.map((asset) => {
            const normRef = normalizeAssetPath(asset.sanitized_reference).toLowerCase();
            const isReferenced = referencedSet.has(normRef);
            const isMissingStorage = asset.status === "missing_storage";
            const isRemoving = removingAssetId === asset.id;

            return (
              <div
                key={asset.id}
                className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                  isMissingStorage
                    ? "border-red-800/70 bg-red-950/30 text-red-200"
                    : "border-neutral-800 bg-neutral-900/70 text-neutral-200"
                }`}
              >
                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                  {isMissingStorage ? (
                    <AlertCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span className="font-mono font-medium truncate" title={asset.original_filename}>
                    {asset.sanitized_reference}
                  </span>
                  <span className="px-1.5 py-0 rounded bg-neutral-800 border border-neutral-700 text-[9px] font-semibold text-neutral-300">
                    {formatMimeLabel(asset.mime_type)}
                  </span>
                  <span className="text-[10px] text-neutral-400">
                    {formatBytes(asset.file_size_bytes)}
                  </span>
                  <span
                    className={`px-1.5 py-0 rounded border text-[9px] font-medium ${
                      isMissingStorage
                        ? "border-red-700/70 bg-red-950/60 text-red-300"
                        : isReferenced
                        ? "border-emerald-800/70 bg-emerald-950/50 text-emerald-300"
                        : "border-neutral-700 bg-neutral-800/70 text-neutral-300"
                    }`}
                  >
                    {isMissingStorage
                      ? "Missing in Storage • Unavailable"
                      : isReferenced
                      ? "Stored • Ready for Compile"
                      : "Stored • Unused in TeX"}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRemoveAsset(asset)}
                  disabled={busy}
                  aria-label={`Remove asset ${asset.sanitized_reference}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-neutral-400 hover:text-red-300 hover:bg-red-950/40 transition shrink-0 disabled:opacity-50"
                >
                  {isRemoving ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                  <span>Remove</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[10px] text-neutral-500">
        Stored privately per optimization (PNG, JPG/JPEG, PDF • max 2MB each, 5MB total) and restored server-side on recompile.
      </p>
    </div>
  );
}
