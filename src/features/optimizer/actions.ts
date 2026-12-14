"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  createOptimizationSchema,
  CreateOptimizationInput,
  saveLatexTemplateSchema,
  SaveLatexTemplateInput,
  ResumeOptimizationVersionRow,
  compilerResourceSchema,
  type CompilerResource,
  toOptimizerAssetSummary,
  type OptimizerAssetSummary,
} from "./schema";
import { AtsOptimizerService } from "./optimizer-service";
import { LatexTemplateService } from "./template-service";
import { OptimizerAssetService } from "./asset-service";
import { defaultLatexCompiler } from "./compiler-adapter";
import { validateNoUnresolvedPlaceholders } from "./placeholder-validator";
import { compactContentForPageFit } from "./content-compactor";
import { analyzeLatexDependencies } from "./dependency-analyzer";
import { sanitizePostgresText } from "./latex-utils";

function safeRevalidatePath(path: string) {
  try {
    revalidatePath(path);
  } catch {
    // Gracefully ignore in non-request contexts (e.g. unit tests)
  }
}

async function preflightBeforeAiAction(params: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  optimizationId: string;
  latexSource: string;
  resources: CompilerResource[];
  actionLabel: string;
}): Promise<
  | { ok: true; resolvedResources: CompilerResource[] }
  | { ok: false; error: string }
> {
  const { supabase, userId, optimizationId, latexSource, resources, actionLabel } = params;

  const compilerCheck = defaultLatexCompiler.preflight?.();
  if (compilerCheck && !compilerCheck.configured) {
    return {
      ok: false,
      error:
        compilerCheck.error ||
        `LaTeX compiler worker is not configured. Configure LATEX_COMPILER_WORKER_URL and LATEX_COMPILER_SECRET before ${actionLabel}.`,
    };
  }

  const assetService = new OptimizerAssetService(supabase);
  if (resources.length > 0) {
    const parsedResources = compilerResourceSchema.array().max(10).safeParse(resources);
    if (!parsedResources.success) {
      return {
        ok: false,
        error: parsedResources.error.issues.map((i) => i.message).join(", "),
      };
    }
    if (assetService.hasAssetsTableSupport()) {
      const infra = await assetService.verifyAssetsInfrastructure({
        requireBucketCheck: true,
      });
      if (!infra.ready) {
        return {
          ok: false,
          error:
            infra.reason ||
            "Optimizer assets infrastructure is unavailable (apply migrations 0016 and 0017).",
        };
      }
    }
  }

  const resolvedAssets = await assetService.resolveResourcesForCompilation(
    userId,
    optimizationId,
    resources
  );
  if (!resolvedAssets.success) {
    return {
      ok: false,
      error: resolvedAssets.error || `Failed to resolve optimization assets before ${actionLabel}.`,
    };
  }

  const depCheck = analyzeLatexDependencies(
    latexSource,
    resolvedAssets.resources.map((r) => r.path)
  );
  if (depCheck.hasUnsafeDependencies) {
    const diag = depCheck.diagnostics.find((d) => d.status === "unsafe");
    return {
      ok: false,
      error: diag?.message || "Dangerous TeX primitive detected in LaTeX template.",
    };
  }
  if (depCheck.hasUnsupportedDependencies) {
    const diag = depCheck.diagnostics.find((d) => d.status === "unsupported");
    return {
      ok: false,
      error: diag
        ? `${diag.message} ${diag.resolutionHint}`
        : "Unsupported LaTeX dependency detected in template.",
    };
  }
  if (depCheck.missingImages.length > 0) {
    return {
      ok: false,
      error: `Missing referenced LaTeX asset(s): ${depCheck.missingImages.join(", ")}. Re-upload them before ${actionLabel}.`,
    };
  }

  return { ok: true, resolvedResources: resolvedAssets.resources };
}

export async function createOptimizationAction(rawInput: CreateOptimizationInput) {
  try {
    const parsed = createOptimizationSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues.map((i) => i.message).join(", "),
      };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const service = new AtsOptimizerService(supabase, defaultLatexCompiler);
    const result = await service.runOptimization(user.id, parsed.data);

    safeRevalidatePath("/resume/optimizer");
    return {
      success: true,
      optimizationId: result.optimization.id,
      optimization: result.optimization,
      latestVersion: result.latestVersion,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function recompileVersionAction(params: {
  optimizationId: string;
  latexSource: string;
  resources?: CompilerResource[];
}) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const { optimizationId, latexSource, resources = [] } = params;

    const resParse = compilerResourceSchema.array().max(10).safeParse(resources);
    if (!resParse.success) {
      return {
        success: false,
        error: `Invalid template asset payload: ${resParse.error.issues[0]?.message || "Bad request"}`,
      };
    }

    // Verify optimization ownership
    const { data: opt, error: optErr } = await supabase
      .from("resume_optimizations")
      .select("id")
      .eq("id", optimizationId)
      .eq("user_id", user.id)
      .single();

    if (optErr || !opt) {
      return { success: false, error: "Optimization not found or access denied." };
    }

    // Determine next version number
    const { data: versions } = await supabase
      .from("resume_optimization_versions")
      .select("version_number")
      .eq("optimization_id", optimizationId)
      .eq("user_id", user.id)
      .order("version_number", { ascending: false })
      .limit(1);

    const nextVer = (versions?.[0]?.version_number || 0) + 1;

    // Placeholder Hard Gate: block compilation if unresolved placeholders remain in content
    const placeholderCheck = validateNoUnresolvedPlaceholders(latexSource);
    if (!placeholderCheck.valid) {
      return {
        success: false,
        error: placeholderCheck.errorSummary,
        placeholderErrors: placeholderCheck.matches,
      };
    }

    // Resolve persisted optimization assets server-side from private storage (no public URLs)
    const assetService = new OptimizerAssetService(supabase);
    const resolvedAssets = await assetService.resolveResourcesForCompilation(
      user.id,
      optimizationId,
      resParse.data
    );
    if (!resolvedAssets.success) {
      return {
        success: false,
        error: resolvedAssets.error || "Failed to load persisted LaTeX assets.",
        missingAssets: resolvedAssets.missingAssetRefs,
      };
    }

    // Compile
    const compileResult = await defaultLatexCompiler.compile({
      texSource: latexSource,
      compiler: "tectonic",
      resources: resolvedAssets.resources,
    });

    let storagePath: string | null = null;
    let compilerStatus: "success" | "syntax_error" | "overflow_error" | "failed" = "failed";

    if (compileResult.success && compileResult.pdfBuffer) {
      compilerStatus = compileResult.isOnePage ? "success" : "overflow_error";
      const targetPath = `${user.id}/optimized-resumes/${optimizationId}/v${nextVer}.pdf`;
      const { error: uploadErr } = await supabase.storage
        .from("career-files")
        .upload(targetPath, compileResult.pdfBuffer, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (uploadErr) {
        // Storage failed: fail closed! Do not mark compilation as successful
        compilerStatus = "failed";
        storagePath = null;
        compileResult.success = false;
        compileResult.logs = `${compileResult.logs}\nPDF storage upload failed: ${uploadErr.message}`;
      } else {
        storagePath = targetPath;
      }
    } else if (compileResult.statusCode === 422) {
      compilerStatus = "syntax_error";
    } else {
      compilerStatus = "failed";
    }

    // Insert new version
    const { data: newVersion, error: verErr } = await supabase
      .from("resume_optimization_versions")
      .insert({
        user_id: user.id,
        optimization_id: optimizationId,
        version_number: nextVer,
        latex_source: sanitizePostgresText(latexSource),
        storage_path: storagePath,
        page_count: compileResult.pageCount || null,
        compiler_status: compilerStatus,
        compiler_logs: compileResult.logs ? sanitizePostgresText(compileResult.logs) : null,
      })
      .select()
      .single();

    if (verErr || !newVersion) {
      return { success: false, error: verErr?.message || "Failed to persist version" };
    }

    await supabase
      .from("resume_optimizations")
      .update({ status: compileResult.success ? "compiled" : "failed" })
      .eq("id", optimizationId);

    safeRevalidatePath(`/resume/optimizer/${optimizationId}`);

    if (!compileResult.success) {
      return {
        success: false,
        version: newVersion,
        error: compileResult.error || "Compilation failed",
        logs: compileResult.logs,
      };
    }

    return {
      success: true,
      version: newVersion,
      isOnePage: compileResult.isOnePage,
      pageCount: compileResult.pageCount,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function autoFitOnePageAction(params: {
  optimizationId: string;
  passNumber?: number;
  attemptNumber?: 1 | 2;
  resources?: CompilerResource[];
}) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const { optimizationId, attemptNumber: explicitAttempt, passNumber, resources = [] } = params;

    // Verify optimization ownership
    const { data: opt, error: optErr } = await supabase
      .from("resume_optimizations")
      .select("*")
      .eq("id", optimizationId)
      .eq("user_id", user.id)
      .single();

    if (optErr || !opt) {
      return { success: false, error: "Optimization not found or access denied." };
    }

    // Get latest version for this optimization
    const versionQuery = supabase
      .from("resume_optimization_versions")
      .select("*")
      .eq("optimization_id", optimizationId)
      .eq("user_id", user.id)
      .order("version_number", { ascending: false });

    type MaybeLimitable = {
      limit?: (n: number) => { single: () => Promise<{ data: ResumeOptimizationVersionRow | null }> };
      then?: (resolve: (v: { data: ResumeOptimizationVersionRow[] | ResumeOptimizationVersionRow | null }) => void) => Promise<unknown>;
    };
    const queryObj = versionQuery as unknown as MaybeLimitable;
    let latest: ResumeOptimizationVersionRow | null = null;
    if (typeof queryObj?.limit === "function") {
      const res = await queryObj.limit(1).single();
      latest = res.data;
    } else if (typeof queryObj?.then === "function") {
      const { data } = await versionQuery;
      if (Array.isArray(data)) {
        latest = (data[0] as ResumeOptimizationVersionRow) ?? null;
      } else if (data) {
        latest = data as ResumeOptimizationVersionRow;
      }
    }

    if (!latest) {
      return { success: false, error: "No existing version found to auto-fit." };
    }

    if (latest.page_count === 1) {
      return {
        success: true,
        version: latest,
        isOnePage: true,
        pageCount: 1,
        message: "Resume already fits on exactly 1 page.",
      };
    }

    // Preflight compiler & asset readiness BEFORE spending Gemini compaction quota
    const preflight = await preflightBeforeAiAction({
      supabase,
      userId: user.id,
      optimizationId,
      latexSource: latest.latex_source,
      resources,
      actionLabel: "running Auto-Fit",
    });
    if (!preflight.ok) {
      return { success: false, error: preflight.error };
    }

    const effectiveAttempt = (explicitAttempt || passNumber || 1) as 1 | 2;

    const criticalKeywords = (opt.keyword_analysis?.matchedKeywords as Array<{ keyword: string }> | undefined)
      ?.map((k) => k.keyword) || [];

    const compaction = await compactContentForPageFit({
      originalTex: latest.latex_source,
      attemptNumber: effectiveAttempt === 1 ? 1 : 2,
      targetRole: opt.target_role,
      companyName: opt.company_name,
      criticalKeywords,
      linesToSave: effectiveAttempt === 1 ? 5 : 3,
    });

    if (!compaction.success || !compaction.compactedTex) {
      return {
        success: false,
        error: compaction.validationErrors?.join("\n") || "Content compaction validation failed.",
        validationErrors: compaction.validationErrors,
      };
    }

    return await recompileVersionAction({
      optimizationId,
      latexSource: compaction.compactedTex,
      resources,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function repairSyntaxAction(params: {
  optimizationId: string;
  resources?: CompilerResource[];
}) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const { optimizationId, resources = [] } = params;

    const { data: latest } = await supabase
      .from("resume_optimization_versions")
      .select("*")
      .eq("optimization_id", optimizationId)
      .eq("user_id", user.id)
      .order("version_number", { ascending: false })
      .limit(1)
      .single();

    if (!latest) {
      return { success: false, error: "No version found to repair." };
    }

    // Preflight compiler & asset readiness BEFORE spending Gemini syntax-repair quota
    const preflight = await preflightBeforeAiAction({
      supabase,
      userId: user.id,
      optimizationId,
      latexSource: latest.latex_source,
      resources,
      actionLabel: "running syntax repair",
    });
    if (!preflight.ok) {
      return { success: false, error: preflight.error };
    }

    const service = new AtsOptimizerService(supabase);
    const fixedTex = await service.repairLatexSyntax(
      latest.latex_source,
      latest.compiler_logs || "Unknown syntax error"
    );

    return await recompileVersionAction({
      optimizationId,
      latexSource: fixedTex,
      resources,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function getSignedPdfUrlAction(storagePath: string) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    // Verify storage path begins with user ID for tenant safety
    if (!storagePath.startsWith(`${user.id}/`)) {
      return { success: false, error: "Access denied to requested artifact" };
    }

    // Verify the version is in a valid state and contains no unresolved placeholders
    const verQuery = supabase
      .from("resume_optimization_versions")
      .select("compiler_status, latex_source")
      .eq("storage_path", storagePath)
      .eq("user_id", user.id);

    type MaybeSingleQuery = {
      maybeSingle?: () => Promise<{ data: { compiler_status?: string | null; latex_source?: string | null } | null }>;
      single?: () => Promise<{ data: { compiler_status?: string | null; latex_source?: string | null } | null }>;
    };
    const vObj = verQuery as unknown as MaybeSingleQuery;
    let ver: { compiler_status?: string | null; latex_source?: string | null } | null = null;
    if (typeof vObj?.maybeSingle === "function") {
      const res = await vObj.maybeSingle();
      ver = res.data;
    } else if (typeof vObj?.single === "function") {
      const res = await vObj.single();
      ver = res.data;
    }

    if (
      ver &&
      (ver.compiler_status === "failed" ||
        ver.compiler_status === "syntax_error" ||
        ver.compiler_status === "pending")
    ) {
      return { success: false, error: "Cannot download PDF: compilation failed for this version." };
    }

    if (ver?.latex_source) {
      const placeholderCheck = validateNoUnresolvedPlaceholders(ver.latex_source);
      if (!placeholderCheck.valid) {
        return {
          success: false,
          error: "Cannot download PDF: unresolved placeholders remain in this version.",
          placeholderErrors: placeholderCheck.matches,
        };
      }
    }

    const { data, error } = await supabase.storage
      .from("career-files")
      .createSignedUrl(storagePath, 300);

    if (error || !data?.signedUrl) {
      return { success: false, error: error?.message || "Failed to generate signed URL" };
    }

    return { success: true, signedUrl: data.signedUrl };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function saveMasterTemplateAction(rawInput: SaveLatexTemplateInput) {
  try {
    const parsed = saveLatexTemplateSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues.map((i) => i.message).join(", "),
      };
    }

    const rawTex = parsed.data.raw_tex;
    if (
      !rawTex.includes("\\documentclass") ||
      !rawTex.includes("\\begin{document}") ||
      !rawTex.includes("\\end{document}")
    ) {
      return {
        success: false,
        error:
          "Incomplete Overleaf template: file must contain \\documentclass, \\begin{document}, and \\end{document}.",
      };
    }

    const depCheck = analyzeLatexDependencies(rawTex);
    if (depCheck.hasUnsafeDependencies) {
      const diag = depCheck.diagnostics.find((d) => d.status === "unsafe");
      return {
        success: false,
        error: diag?.message || "Dangerous TeX primitive detected in template.",
      };
    }
    if (depCheck.hasUnsupportedDependencies) {
      const diag = depCheck.diagnostics.find((d) => d.status === "unsupported");
      return {
        success: false,
        error: diag
          ? `${diag.message} ${diag.resolutionHint}`
          : "Unsupported multi-file LaTeX template dependency.",
      };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const service = new LatexTemplateService(supabase);
    const template = await service.saveTemplate(user.id, parsed.data);

    safeRevalidatePath("/resume/optimizer");
    return { success: true, template };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function setDefaultTemplateAction(templateId: string) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const service = new LatexTemplateService(supabase);
    await service.setDefaultTemplate(user.id, templateId);

    safeRevalidatePath("/resume/optimizer");
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function deleteTemplateAction(templateId: string) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const service = new LatexTemplateService(supabase);
    await service.deleteTemplate(user.id, templateId);

    safeRevalidatePath("/resume/optimizer");
    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

const linkOptimizationAppSchema = z.object({
  optimizationId: z.string().uuid("Invalid optimization ID"),
  applicationId: z.string().uuid("Invalid application ID").nullable(),
});

export async function linkOptimizationToApplicationAction(params: {
  optimizationId: string;
  applicationId: string | null;
}) {
  try {
    const parsed = linkOptimizationAppSchema.safeParse(params);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues.map((i) => i.message).join(", "),
      };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const { optimizationId, applicationId } = parsed.data;

    // Verify application ownership if linking
    if (applicationId) {
      const { data: appRow, error: appErr } = await supabase
        .from("job_applications")
        .select("id")
        .eq("id", applicationId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (appErr || !appRow) {
        return { success: false, error: "Selected job application was not found or access denied." };
      }
    }

    const { error } = await supabase
      .from("resume_optimizations")
      .update({ application_id: applicationId })
      .eq("id", optimizationId)
      .eq("user_id", user.id);

    if (error) {
      return { success: false, error: error.message };
    }

    safeRevalidatePath(`/resume/optimizer/${optimizationId}`);
    safeRevalidatePath("/resume/optimizer");
    if (applicationId) {
      safeRevalidatePath(`/applications/${applicationId}`);
    }

    return { success: true, applicationId };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

// ─── PERSISTENT OPTIMIZATION ASSET ACTIONS (BATCH 7) ─────────────────────────

const safeIdSchema = z
  .string()
  .trim()
  .min(1, "Identifier is required")
  .refine(
    (v) => !v.includes("/") && !v.includes("\\") && !v.includes(".."),
    "Invalid identifier format"
  );

export async function uploadOptimizationAssetAction(formData: FormData): Promise<{
  success: boolean;
  asset?: OptimizerAssetSummary;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const rawOptId = formData.get("optimizationId");
    const optParse = safeIdSchema.safeParse(rawOptId);
    if (!optParse.success) {
      return { success: false, error: "Invalid optimization identifier." };
    }

    const file = formData.get("file");
    if (!file || typeof (file as File).arrayBuffer !== "function") {
      return { success: false, error: "Please select a PNG, JPEG, or PDF asset file." };
    }

    const typedFile = file as File;
    const rawRef = formData.get("referencePath");
    const referencePath = typeof rawRef === "string" && rawRef.trim() ? rawRef.trim() : undefined;

    const buffer = Buffer.from(await typedFile.arrayBuffer());
    const assetService = new OptimizerAssetService(supabase);
    const createdRow = await assetService.uploadAsset(user.id, {
      optimizationId: optParse.data,
      buffer,
      originalFilename: typedFile.name || "asset",
      declaredMimeType: typedFile.type || null,
      referencePath,
    });

    safeRevalidatePath(`/resume/optimizer/${optParse.data}`);
    return {
      success: true,
      asset: toOptimizerAssetSummary(createdRow),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function listOptimizationAssetsAction(optimizationId: string): Promise<{
  success: boolean;
  assets?: OptimizerAssetSummary[];
  error?: string;
}> {
  try {
    const idParse = safeIdSchema.safeParse(optimizationId);
    if (!idParse.success) {
      return { success: false, error: "Invalid optimization identifier." };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const assetService = new OptimizerAssetService(supabase);
    const rows = await assetService.listAssets(user.id, idParse.data);
    return {
      success: true,
      assets: rows.map(toOptimizerAssetSummary),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function deleteOptimizationAssetAction(params: {
  optimizationId: string;
  assetId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const optParse = safeIdSchema.safeParse(params?.optimizationId);
    const assetParse = safeIdSchema.safeParse(params?.assetId);
    if (!optParse.success || !assetParse.success) {
      return { success: false, error: "Invalid optimization or asset identifier." };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const assetService = new OptimizerAssetService(supabase);
    const res = await assetService.deleteAsset(user.id, optParse.data, assetParse.data);
    if (res.success) {
      safeRevalidatePath(`/resume/optimizer/${optParse.data}`);
    }
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function deleteOptimizationAction(optimizationId: string): Promise<{
  success: boolean;
  removedAssets?: number;
  queuedOrphans?: number;
  error?: string;
}> {
  try {
    const idParse = safeIdSchema.safeParse(optimizationId);
    if (!idParse.success) {
      return { success: false, error: "Invalid optimization identifier." };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const assetService = new OptimizerAssetService(supabase);
    const res = await assetService.deleteOptimizationWithAssets(user.id, idParse.data);
    if (res.success) {
      safeRevalidatePath("/resume/optimizer");
      safeRevalidatePath(`/resume/optimizer/${idParse.data}`);
    }
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function retryOptimizationAssetCleanupAction(options?: {
  forceRetryPermanent?: boolean;
}): Promise<{
  success: boolean;
  resolved?: number;
  remaining?: number;
  permanentlyFailed?: number;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const assetService = new OptimizerAssetService(supabase);
    const counts = await assetService.retryPendingCleanup(user.id, {
      forceRetryPermanent: Boolean(options?.forceRetryPermanent),
    });
    return { success: true, ...counts };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}

export async function listPendingAssetCleanupAction() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required" };
    }

    const assetService = new OptimizerAssetService(supabase);
    const items = await assetService.listPendingCleanup(user.id);
    return { success: true, items };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: msg };
  }
}
