"use client";

import { useState } from "react";
import { ImagePlus, CheckCircle2, AlertTriangle, Trash2, Upload } from "lucide-react";
import {
  analyzeLatexDependencies,
  validateAssetSignature,
  normalizeAssetPath,
} from "@/features/optimizer/dependency-analyzer";
import type { CompilerResource } from "@/features/optimizer/schema";

const MAX_SINGLE_ASSET_SIZE = 2 * 1024 * 1024;
const MAX_TOTAL_ASSETS_SIZE = 5 * 1024 * 1024;
const MAX_RESOURCE_COUNT = 10;

interface TemplateAssetUploaderProps {
  texSource: string;
  assets: CompilerResource[];
  onAssetsChange: (assets: CompilerResource[]) => void;
  disabled?: boolean;
  compact?: boolean;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function inferMimeType(file: File): CompilerResource["mimeType"] | null {
  const name = file.name.toLowerCase();
  if (file.type === "image/png" || name.endsWith(".png")) return "image/png";
  if (file.type === "image/jpeg" || name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "application/pdf";
  return null;
}

export function TemplateAssetUploader({
  texSource,
  assets,
  onAssetsChange,
  disabled = false,
  compact = false,
}: TemplateAssetUploaderProps) {
  const [uploadError, setUploadError] = useState<string | null>(null);

  const analysis = analyzeLatexDependencies(
    texSource,
    assets.map((a) => a.path)
  );

  const hasImageRefs =
    analysis.missingImages.length > 0 ||
    analysis.supportedImages.length > 0 ||
    assets.length > 0;

  if (!hasImageRefs) {
    return null;
  }

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (files.length === 0) return;

    const updated = [...assets];
    let totalBytes = updated.reduce((acc, item) => {
      try {
        return acc + Math.floor((item.contentBase64.length * 3) / 4);
      } catch {
        return acc;
      }
    }, 0);

    for (const file of files) {
      if (updated.length >= MAX_RESOURCE_COUNT) {
        setUploadError(`Maximum ${MAX_RESOURCE_COUNT} assets allowed per compilation.`);
        break;
      }

      if (file.size === 0) {
        setUploadError(`File '${file.name}' is empty (0 bytes).`);
        continue;
      }

      if (file.size > MAX_SINGLE_ASSET_SIZE) {
        setUploadError(`Asset '${file.name}' exceeds the 2MB per-file limit.`);
        continue;
      }

      if (totalBytes + file.size > MAX_TOTAL_ASSETS_SIZE) {
        setUploadError("Total attached assets size exceeds 5MB limit.");
        break;
      }

      const mimeType = inferMimeType(file);
      if (!mimeType) {
        setUploadError(
          `Unsupported file format '${file.name}'. Only PNG, JPG/JPEG, and PDF image assets are supported.`
        );
        continue;
      }

      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const sig = validateAssetSignature(bytes, mimeType);
      if (!sig.valid) {
        setUploadError(`${file.name}: ${sig.error}`);
        continue;
      }

      // Match missing referenced path by basename (e.g. photo.png -> assets/photo.png) if applicable
      const cleanFileName = normalizeAssetPath(file.name);
      const matchedTarget = analysis.missingImages.find((target) => {
        const normTarget = normalizeAssetPath(target);
        const targetBase = normTarget.split("/").pop()?.toLowerCase();
        return (
          normTarget.toLowerCase() === cleanFileName.toLowerCase() ||
          targetBase === cleanFileName.toLowerCase()
        );
      });

      const targetPath = matchedTarget ? normalizeAssetPath(matchedTarget) : cleanFileName;
      const contentBase64 = arrayBufferToBase64(buf);

      const existingIdx = updated.findIndex(
        (a) => normalizeAssetPath(a.path).toLowerCase() === targetPath.toLowerCase()
      );
      if (existingIdx >= 0) {
        updated[existingIdx] = { path: targetPath, contentBase64, mimeType };
      } else {
        updated.push({ path: targetPath, contentBase64, mimeType });
        totalBytes += file.size;
      }
    }

    onAssetsChange(updated);
  }

  function handleRemoveAsset(assetPath: string) {
    onAssetsChange(assets.filter((a) => a.path !== assetPath));
  }

  return (
    <div
      className={`rounded-lg border ${
        analysis.hasMissingDependencies
          ? "border-amber-800/80 bg-amber-950/20"
          : "border-emerald-800/50 bg-emerald-950/15"
      } ${compact ? "p-2.5 space-y-2" : "p-3.5 space-y-2.5"}`}
    >
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-200">
          <ImagePlus className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span>
            Referenced Image Assets (
            {analysis.supportedImages.length}/
            {analysis.supportedImages.length + analysis.missingImages.length} ready)
          </span>
        </div>

        <label
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition cursor-pointer ${
            disabled ? "opacity-50 pointer-events-none" : ""
          }`}
        >
          <Upload className="h-3 w-3 text-emerald-400" />
          <span>Upload Asset(s)</span>
          <input
            type="file"
            accept=".png,.jpg,.jpeg,.pdf"
            multiple
            disabled={disabled}
            onChange={handleFilesSelected}
            className="sr-only"
          />
        </label>
      </div>

      {uploadError && (
        <div className="rounded border border-red-800/80 bg-red-950/40 px-2.5 py-1.5 text-[11px] text-red-300 flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
          <span>{uploadError}</span>
        </div>
      )}

      {analysis.missingImages.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] text-amber-300 font-medium">
            Missing required template assets (upload matching files before compiling):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {analysis.missingImages.map((img) => (
              <span
                key={img}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/70 text-[10px] font-mono text-amber-200"
              >
                <AlertTriangle className="h-2.5 w-2.5 text-amber-400" />
                {img}
              </span>
            ))}
          </div>
        </div>
      )}

      {assets.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {assets.map((asset) => (
            <span
              key={asset.path}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-800/70 text-[10px] font-mono text-emerald-200"
            >
              <CheckCircle2 className="h-2.5 w-2.5 text-emerald-400" />
              <span>{asset.path}</span>
              <button
                type="button"
                onClick={() => handleRemoveAsset(asset.path)}
                disabled={disabled}
                aria-label={`Remove asset ${asset.path}`}
                className="text-neutral-400 hover:text-red-400 ml-0.5"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <p className="text-[10px] text-neutral-500 leading-relaxed">
        Supported: PNG, JPG/JPEG, PDF image assets (max 2MB each, 5MB total). Persisted privately once the optimization starts and restored across reloads.
      </p>
    </div>
  );
}
