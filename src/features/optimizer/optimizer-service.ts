import "server-only";

import { SupabaseClient } from "@supabase/supabase-js";
import { geminiService, aiRateLimiter, AiServiceError } from "@/features/ai";
import {
  CreateOptimizationInput,
  ResumeOptimizationRow,
  ResumeOptimizationVersionRow,
  geminiOptimizerResponseSchema,
} from "./schema";
import {
  splitLatexDocument,
  recombineLatexDocument,
  sanitizePostgresText,
} from "./latex-utils";
import { calculateAtsScore, AtsEvaluationResult } from "./ats-scorer";
import { LatexCompilerProvider, defaultLatexCompiler } from "./compiler-adapter";
import { LatexTemplateService } from "./template-service";
import { validateNoUnresolvedPlaceholders } from "./placeholder-validator";
import { compactContentForPageFit, MAX_COMPACTION_ATTEMPTS } from "./content-compactor";
import { analyzeLatexDependencies } from "./dependency-analyzer";
import {
  OptimizerAssetService,
  sanitizeAndValidateAssetRef,
  validateAssetBinaryAndMime,
} from "./asset-service";
import {
  MAX_RESOURCE_COUNT,
  MAX_TOTAL_ASSETS_SIZE,
} from "./compiler-adapter";
import {
  MASTER_OPTIMIZER_SYSTEM_INSTRUCTION,
  buildMasterOptimizerPrompt,
} from "./master-prompt";
import {
  extractEditableLatexSlots,
  applySlotUpdatesToSkeleton,
} from "./latex-slots";

/**
 * Explicit higher budget strictly scoped to ATS Optimizer calls.
 * Allows full LaTeX body + multi-page JD context without truncating documents.
 * Preserves the default MAX_PROMPT_LENGTH = 10,000 for all other CareerOS features.
 */
export const MAX_OPTIMIZER_PROMPT_LENGTH = 35_000;
export const MAX_OPTIMIZER_OUTPUT_TOKENS = 16_384;

const OPTIMIZER_SLOT_RESPONSE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    slotUpdates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          updatedText: { type: "string" },
        },
        required: ["id", "updatedText"],
      },
    },
    bulletDiff: {
      type: "array",
      items: {
        type: "object",
        properties: {
          section: { type: "string" },
          original: { type: "string" },
          proposed: { type: "string" },
          reason: { type: "string" },
          metricsPreservedOrAdded: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["section", "original", "proposed", "reason", "metricsPreservedOrAdded"],
      },
    },
    atsObservations: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["slotUpdates", "bulletDiff", "atsObservations"],
};

const OPTIMIZER_RESPONSE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    optimizedBody: { type: "string" },
    bulletDiff: {
      type: "array",
      items: {
        type: "object",
        properties: {
          section: { type: "string" },
          original: { type: "string" },
          proposed: { type: "string" },
          reason: { type: "string" },
          metricsPreservedOrAdded: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["section", "original", "proposed", "reason", "metricsPreservedOrAdded"],
      },
    },
    atsObservations: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["optimizedBody", "bulletDiff", "atsObservations"],
};

function repairJsonStringLiterals(input: string): string {
  let out = "";
  let inString = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;

    if (!inString) {
      out += ch;
      if (ch === '"') {
        inString = true;
      }
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += '"';
      continue;
    }

    if (ch === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        out += "\\\\";
        continue;
      }
      if (
        next === '"' ||
        next === "\\" ||
        next === "/" ||
        next === "b" ||
        next === "f" ||
        next === "n" ||
        next === "r" ||
        next === "t"
      ) {
        out += "\\" + next;
        i += 1;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
        out += input.slice(i, i + 6);
        i += 5;
        continue;
      }
      out += "\\\\";
      continue;
    }

    if (ch === "\n") {
      out += "\\n";
      continue;
    }
    if (ch === "\r") {
      out += "\\r";
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      continue;
    }

    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      continue;
    }

    out += ch;
  }

  return out;
}

export function parseOptimizerJsonResponse(
  rawText: string,
  finishReason?: string
): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    if (finishReason === "MAX_TOKENS") {
      throw new AiServiceError(
        "AI optimizer output exceeded the token limit before producing JSON. Please retry with a more concise resume or job description.",
        "PROVIDER_ERROR",
        502
      );
    }
    throw new AiServiceError("AI optimizer response was empty.", "PROVIDER_ERROR", 502);
  }

  const candidates: string[] = [trimmed];

  const firstFenceMatch = trimmed.match(/```(?:json)?\s*/i);
  if (firstFenceMatch && firstFenceMatch.index !== undefined) {
    const startIdx = firstFenceMatch.index + firstFenceMatch[0].length;
    const lastFenceIdx = trimmed.lastIndexOf("```");
    if (lastFenceIdx > startIdx) {
      candidates.push(trimmed.slice(startIdx, lastFenceIdx).trim());
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1).trim());
  }

  let lastParseErr: unknown = null;

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch (err) {
      lastParseErr = err;
    }

    // Fallback repair for control characters, raw newlines, and unescaped LaTeX backslashes inside JSON strings
    try {
      return JSON.parse(repairJsonStringLiterals(candidate));
    } catch (err) {
      lastParseErr = err;
    }
  }

  if (finishReason === "MAX_TOKENS") {
    throw new AiServiceError(
      "AI optimizer response was truncated before completing valid JSON (MAX_TOKENS). Please try optimizing a shorter resume or job description.",
      "PROVIDER_ERROR",
      502
    );
  }

  console.error("[AtsOptimizerService] Failed to parse Gemini optimizer JSON response", {
    finishReason: finishReason || "unknown",
    length: trimmed.length,
    parseError: lastParseErr instanceof Error ? lastParseErr.message : String(lastParseErr),
  });

  throw new AiServiceError(
    "AI optimizer response was malformed or could not be parsed as JSON.",
    "PROVIDER_ERROR",
    502
  );
}

export class AtsOptimizerService {
  private templateService: LatexTemplateService;

  constructor(
    private supabase: SupabaseClient,
    private compiler: LatexCompilerProvider = defaultLatexCompiler
  ) {
    this.templateService = new LatexTemplateService(supabase);
  }

  /**
   * Executes an end-to-end ATS resume optimization run.
   */
  async runOptimization(
    userId: string,
    input: CreateOptimizationInput
  ): Promise<{
    optimization: ResumeOptimizationRow;
    latestVersion: ResumeOptimizationVersionRow;
    atsEvaluation: AtsEvaluationResult;
  }> {
    // 1. Rate limiter check (M-01)
    const rateLimit = aiRateLimiter.check(userId);
    if (!rateLimit.allowed) {
      throw new AiServiceError(
        `Rate limit exceeded. Please wait ${rateLimit.retryAfterSeconds} seconds before optimizing again.`,
        "RATE_LIMITED",
        429
      );
    }

    // 2. Resolve Master LaTeX Template
    let rawTexSource = input.rawTexSource;
    let templateId = input.templateId;

    if (!rawTexSource) {
      if (templateId) {
        const tpl = await this.templateService.getTemplateById(userId, templateId);
        if (tpl) rawTexSource = tpl.raw_tex;
      }
      if (!rawTexSource) {
        const defaultTpl = await this.templateService.getDefaultTemplate(userId);
        if (defaultTpl) {
          rawTexSource = defaultTpl.raw_tex;
          templateId = defaultTpl.id;
        }
      }
    }

    if (!rawTexSource || rawTexSource.trim().length < 50) {
      throw new Error(
        "No valid LaTeX resume source provided. Please paste your Overleaf LaTeX code or select a starter template."
      );
    }

    const resources = input.resources || [];

    // Validate resource binaries, magic bytes, paths, duplicates, and bounds before consuming AI quota
    if (resources.length > MAX_RESOURCE_COUNT) {
      throw new Error(`Maximum of ${MAX_RESOURCE_COUNT} assets allowed per optimization.`);
    }
    if (resources.length > 0) {
      const seenRefs = new Set<string>();
      let totalResourceBytes = 0;
      for (const res of resources) {
        const pathCheck = sanitizeAndValidateAssetRef(res.path, res.path);
        if (!pathCheck.valid || !pathCheck.sanitizedReference) {
          throw new Error(pathCheck.error || "Invalid template asset reference.");
        }
        const normKey = pathCheck.sanitizedReference.toLowerCase();
        if (seenRefs.has(normKey)) {
          throw new Error(`Duplicate asset reference detected: '${pathCheck.sanitizedReference}'.`);
        }
        seenRefs.add(normKey);

        const buf = Buffer.from(res.contentBase64, "base64");
        const binCheck = validateAssetBinaryAndMime(buf, res.mimeType, pathCheck.sanitizedReference);
        if (!binCheck.valid) {
          throw new Error(binCheck.error || `Invalid asset content for '${res.path}'.`);
        }
        totalResourceBytes += buf.length;
        if (totalResourceBytes > MAX_TOTAL_ASSETS_SIZE) {
          throw new Error("Total attached assets exceed 5MB maximum limit.");
        }
      }
    }

    // Preflight dependency safety & compatibility gate before consuming LLM quota
    const preflightDeps = analyzeLatexDependencies(
      rawTexSource,
      resources.map((r) => r.path)
    );
    if (preflightDeps.hasUnsafeDependencies) {
      const diag = preflightDeps.diagnostics.find((d) => d.status === "unsafe");
      throw new Error(diag?.message || "Dangerous TeX primitive detected in LaTeX template.");
    }
    if (preflightDeps.hasUnsupportedDependencies) {
      const diag = preflightDeps.diagnostics.find((d) => d.status === "unsupported");
      throw new Error(
        diag
          ? `${diag.message} ${diag.resolutionHint}`
          : "Unsupported LaTeX dependency detected in template."
      );
    }

    // Preflight compiler configuration and asset persistence infrastructure before consuming Gemini quota
    const compilerCheck = this.compiler.preflight?.();
    if (compilerCheck && !compilerCheck.configured) {
      throw new Error(
        compilerCheck.error ||
        "LaTeX compiler worker is not configured. Configure LATEX_COMPILER_WORKER_URL and LATEX_COMPILER_SECRET first."
      );
    }

    if (resources.length > 0) {
      const assetService = new OptimizerAssetService(this.supabase);
      if (assetService.hasAssetsTableSupport()) {
        const infra = await assetService.verifyAssetsInfrastructure({
          requireBucketCheck: true,
        });
        if (!infra.ready) {
          throw new Error(
            infra.reason ||
            "Optimizer assets infrastructure is not available. Apply migrations 0016 and 0017 before attaching assets."
          );
        }
      }
    }

    // 3. Deterministically separate preamble from body
    const { preamble, body } = splitLatexDocument(rawTexSource);

    // 4. Calculate baseline ATS Score before optimization
    const baselineAts = calculateAtsScore({
      resumeText: body,
      jdText: input.rawJdText,
      isAfterOptimization: false,
    });

    // 5. Extract immutable LaTeX skeleton + plain-text slots and construct master prompt
    const extractedSlots = extractEditableLatexSlots(body);
    const useSlotMode = extractedSlots.slots.length > 0;

    const userPrompt = buildMasterOptimizerPrompt({
      companyName: input.companyName,
      targetRole: input.targetRole,
      rawJdText: input.rawJdText,
      body,
      baselineAts,
      slots: useSlotMode ? extractedSlots.slots : undefined,
    });

    // 6. Call Gemini LLM with structured JSON mode and expanded optimizer budget
    const aiResponse = await geminiService.generateContent({
      prompt: userPrompt,
      systemInstruction: MASTER_OPTIMIZER_SYSTEM_INSTRUCTION,
      temperature: 0.2,
      maxOutputTokens: MAX_OPTIMIZER_OUTPUT_TOKENS,
      timeoutMs: 45_000,
      maxPromptLength: MAX_OPTIMIZER_PROMPT_LENGTH,
      responseMimeType: "application/json",
      responseJsonSchema: useSlotMode
        ? OPTIMIZER_SLOT_RESPONSE_JSON_SCHEMA
        : OPTIMIZER_RESPONSE_JSON_SCHEMA,
    });

    // 7. Parse and validate structured JSON output
    const parsedRaw = parseOptimizerJsonResponse(aiResponse.text, aiResponse.finishReason);

    const validation = geminiOptimizerResponseSchema.safeParse(parsedRaw);
    if (!validation.success) {
      const issues = validation.error.issues
        .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
        .join("; ");
      throw new AiServiceError(
        `AI optimizer response failed schema validation: ${issues}`,
        "PROVIDER_ERROR",
        502
      );
    }

    const { slotUpdates, optimizedBody: rawOptimizedBody, bulletDiff } = validation.data;

    let optimizedBody: string;
    if (useSlotMode && slotUpdates !== undefined) {
      // Slot-locked reconstruction: 100% of original LaTeX commands, environments, TikZ, braces, and spacing stay untouched
      optimizedBody = applySlotUpdatesToSkeleton(
        extractedSlots.skeleton,
        extractedSlots.slots,
        slotUpdates
      );
    } else {
      optimizedBody = (rawOptimizedBody || "").trim();
      if (optimizedBody.startsWith("\\begin{document}")) {
        optimizedBody = optimizedBody.replace(/^\\begin\{document\}\s*/i, "");
      }
      if (optimizedBody.endsWith("\\end{document}")) {
        optimizedBody = optimizedBody.replace(/\s*\\end\{document\}$/i, "");
      }
      optimizedBody = optimizedBody.trim();

      if (optimizedBody.includes("\\documentclass") || optimizedBody.includes("\\usepackage")) {
        throw new AiServiceError(
          "AI optimizer returned preamble commands in the body. Body optimization must not alter preamble.",
          "PROVIDER_ERROR",
          502
        );
      }

      // Verify all original \includegraphics commands are preserved in optimized body
      const origImgMatches = Array.from(
        body.matchAll(/\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/gi),
        (m) => m[1].trim()
      );
      if (origImgMatches.length > 0) {
        const optImgTargets = new Set(
          Array.from(
            optimizedBody.matchAll(/\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/gi),
            (m) => m[1].trim()
          )
        );
        for (const origTarget of origImgMatches) {
          if (!optImgTargets.has(origTarget)) {
            throw new AiServiceError(
              `AI optimizer removed required template image asset: '\\includegraphics{${origTarget}}'. Template assets must be preserved.`,
              "PROVIDER_ERROR",
              502
            );
          }
        }
      }
    }

    // 8. Recombine locked preamble with optimized body and verify preamble immutability
    const compiledTex = sanitizePostgresText(recombineLatexDocument(preamble, optimizedBody));
    const verifySplit = splitLatexDocument(compiledTex);
    if (verifySplit.preamble !== preamble) {
      throw new Error(
        "Preamble integrity violation: original preamble was altered during body optimization."
      );
    }

    // 8.5. Placeholder Hard Gate: block compilation if unresolved placeholders exist
    const placeholderCheck = validateNoUnresolvedPlaceholders(compiledTex);
    if (!placeholderCheck.valid) {
      throw new Error(
        `Optimization generated content with unresolved placeholders: ${placeholderCheck.errorSummary}`
      );
    }

    // 9. Calculate final ATS evaluation (identical deterministic rubric, with original text comparison)
    const finalAts = calculateAtsScore({
      resumeText: optimizedBody,
      jdText: input.rawJdText,
      originalResumeText: body,
    });

    // Compute genuine newly added keywords (present in optimizedBody and absent in original body)
    const baselineMatchedSet = new Set(
      baselineAts.keywordAnalysis.matchedKeywords.map((k) => k.keyword.toLowerCase())
    );
    const addedKeywords = finalAts.keywordAnalysis.matchedKeywords
      .map((k) => k.keyword)
      .filter((kw) => !baselineMatchedSet.has(kw.toLowerCase()));

    const enrichedKeywordAnalysis = {
      ...finalAts.keywordAnalysis,
      addedKeywords,
      baselineMatchedKeywords: baselineAts.keywordAnalysis.matchedKeywords.map((k) => k.keyword),
      skippedToAvoidFabrication: finalAts.skippedToAvoidFabrication,
      missingMetrics: finalAts.missingMetrics || [],
    };

    // 10. Persist optimization run into resume_optimizations
    const optPayload = {
      user_id: userId,
      template_id: templateId || null,
      base_resume_id: input.baseResumeId || null,
      job_description_id: input.jobDescriptionId || null,
      application_id: input.applicationId || null,
      target_role: input.targetRole,
      company_name: input.companyName,
      raw_jd_text: sanitizePostgresText(input.rawJdText),
      initial_score: baselineAts.totalScore,
      final_score: finalAts.totalScore,
      score_breakdown: finalAts.scoreBreakdown,
      keyword_analysis: enrichedKeywordAnalysis,
      bullet_diff: bulletDiff,
      status: "optimizing",
    };

    const { data: optRow, error: optError } = await this.supabase
      .from("resume_optimizations")
      .insert(optPayload)
      .select()
      .single();

    if (optError || !optRow) {
      throw new Error(`Failed to save optimization run: ${optError?.message || "Database error"}`);
    }

    // 10.5 Persist attached assets into private storage tied to optimization_id so reloads preserve them
    if (resources.length > 0) {
      const assetService = new OptimizerAssetService(this.supabase);
      if (assetService.hasAssetsTableSupport()) {
        try {
          await assetService.persistInitialResources(userId, optRow.id, resources);
        } catch (assetErr: unknown) {
          // Clean up empty optimization record if initial asset persistence fails
          try {
            await this.supabase
              .from("resume_optimizations")
              .delete()
              .eq("id", optRow.id)
              .eq("user_id", userId);
          } catch {
            // Best effort
          }
          const msg = assetErr instanceof Error ? assetErr.message : String(assetErr);
          throw new Error(`Failed to persist template assets: ${msg}`);
        }
      }
    }

    // 11. Compile Version 1 to PDF via LaTeX Compiler Provider
    const compileResult = await this.compiler.compile({
      texSource: compiledTex,
      compiler: "tectonic",
      resources,
    });

    let storagePath: string | null = null;
    let compilerStatus: ResumeOptimizationVersionRow["compiler_status"] = "failed";

    if (compileResult.success && compileResult.pdfBuffer) {
      compilerStatus = compileResult.isOnePage ? "success" : "overflow_error";
      // Upload PDF artifact to private Supabase bucket
      storagePath = `${userId}/optimized-resumes/${optRow.id}/v1.pdf`;
      const { error: uploadErr } = await this.supabase.storage
        .from("career-files")
        .upload(storagePath, compileResult.pdfBuffer, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (uploadErr) {
        // Storage failed: fail closed! Do not mark as compiled or store misleading path
        compilerStatus = "failed";
        storagePath = null;
        compileResult.success = false;
        compileResult.logs = `${compileResult.logs}\nPDF storage upload failed: ${uploadErr.message}`;
      }
    } else if (compileResult.statusCode === 422) {
      compilerStatus = "syntax_error";
    } else {
      compilerStatus = "failed";
    }

    // 12. Persist Version 1 artifact record
    const versionPayload = {
      user_id: userId,
      optimization_id: optRow.id,
      version_number: 1,
      latex_source: sanitizePostgresText(compiledTex),
      storage_path: storagePath,
      page_count: compileResult.pageCount || null,
      compiler_status: compilerStatus,
      compiler_logs: compileResult.logs ? sanitizePostgresText(compileResult.logs) : null,
    };

    const { data: versionRow, error: versionError } = await this.supabase
      .from("resume_optimization_versions")
      .insert(versionPayload)
      .select()
      .single();

    if (versionError || !versionRow) {
      throw new Error(`Failed to save optimization version: ${versionError?.message || "Database error"}`);
    }

    let latestVersionRow = versionRow as ResumeOptimizationVersionRow;
    let currentTex = compiledTex;
    let isCurrentOnePage = compileResult.isOnePage;

    // 13. Automated Bounded Content Compaction Loop (Max 2 Attempts)
    // If the initial PDF spills over 1 page, run content compaction without changing formatting
    if (compileResult.success && !isCurrentOnePage) {
      const criticalKeywords = finalAts.keywordAnalysis.matchedKeywords.map((k) => k.keyword);

      for (let attempt = 1; attempt <= MAX_COMPACTION_ATTEMPTS && !isCurrentOnePage; attempt++) {
        const compaction = await compactContentForPageFit({
          originalTex: currentTex,
          attemptNumber: attempt as 1 | 2,
          targetRole: input.targetRole,
          companyName: input.companyName,
          criticalKeywords,
          linesToSave: attempt === 1 ? 5 : 3,
        });

        if (!compaction.success || !compaction.compactedTex) {
          // Validation failed or AI failed: preserve latest valid version and break loop
          break;
        }

        // Compile compacted version
        const compactCompile = await this.compiler.compile({
          texSource: compaction.compactedTex,
          compiler: "tectonic",
          resources,
        });

        if (!compactCompile.success || !compactCompile.pdfBuffer) {
          // Compilation failed: do not overwrite previous valid PDF, break loop
          break;
        }

        const nextVerNum = attempt + 1;
        const nextStoragePath = `${userId}/optimized-resumes/${optRow.id}/v${nextVerNum}.pdf`;
        const { error: uploadErr } = await this.supabase.storage
          .from("career-files")
          .upload(nextStoragePath, compactCompile.pdfBuffer, {
            contentType: "application/pdf",
            upsert: true,
          });

        if (uploadErr) {
          break;
        }

        const { data: newVerRow } = await this.supabase
          .from("resume_optimization_versions")
          .insert({
            user_id: userId,
            optimization_id: optRow.id,
            version_number: nextVerNum,
            latex_source: sanitizePostgresText(compaction.compactedTex),
            storage_path: nextStoragePath,
            page_count: compactCompile.pageCount || null,
            compiler_status: compactCompile.isOnePage ? "success" : "overflow_error",
            compiler_logs: compactCompile.logs ? sanitizePostgresText(compactCompile.logs) : null,
          })
          .select()
          .single();

        if (newVerRow) {
          latestVersionRow = newVerRow as ResumeOptimizationVersionRow;
          currentTex = compaction.compactedTex;
          isCurrentOnePage = compactCompile.isOnePage;
        }
      }
    }

    // Update status on parent optimization
    await this.supabase
      .from("resume_optimizations")
      .update({ status: compileResult.success ? "compiled" : "failed" })
      .eq("id", optRow.id);

    return {
      optimization: {
        ...optRow,
        status: compileResult.success ? "compiled" : "failed",
      } as ResumeOptimizationRow,
      latestVersion: latestVersionRow,
      atsEvaluation: finalAts,
    };
  }

  /**
   * Protected syntax-repair generator:
   * 1. Deterministically splits document into preamble and body.
   * 2. Preserves the preamble untouched as immutable.
   * 3. Sends ONLY the editable body to Gemini with relevant compiler error diagnostics.
   * 4. Validates returned body (rejects preamble injections, empty content).
   * 5. Recombines with original preamble and verifies byte-for-byte preamble immutability.
   */
  async repairLatexSyntax(
    brokenTex: string,
    compilerLogs: string
  ): Promise<string> {
    const split = splitLatexDocument(brokenTex);
    if (!split.hasDocumentBoundary || !split.preamble.trim()) {
      throw new Error(
        "Unable to safely repair LaTeX: document must contain explicit \\begin{document} and \\end{document} boundaries to protect your preamble."
      );
    }

    if (split.body.length > MAX_OPTIMIZER_PROMPT_LENGTH) {
      throw new Error(
        `Document body (${split.body.length} characters) exceeds the maximum allowed prompt budget (${MAX_OPTIMIZER_PROMPT_LENGTH} characters). Please reduce document length before repairing.`
      );
    }

    const missingFileMatch = compilerLogs.match(
      /!\s*LaTeX Error:\s*File\s*[`'"]?([^\s'"`]+?\.(?:sty|cls|def|fd))[`'"]?\s*not found/i
    );
    const missingTikzLibMatch = compilerLogs.match(
      /Package tikz Error:\s*I did not find the tikz library\s*(?:[`'"]([^\n'"`]+)[`'"]|([^\s.,;]+))/i
    );
    const missingTikzLibName = (missingTikzLibMatch?.[1] || missingTikzLibMatch?.[2] || "").replace(/\.+$/, "");
    const missingPkg =
      missingFileMatch?.[1] ||
      (missingTikzLibName ? `tikzlibrary${missingTikzLibName}.code.tex` : null);
    if (missingPkg) {
      throw new Error(
        `Cannot auto-repair missing LaTeX package '${missingPkg}': your template preamble requires '${missingPkg}', which is not present in the compiler worker cache. Rebuild the LaTeX worker with '${missingPkg}' cached or remove that package from your template.`
      );
    }

    // Extract relevant error lines from raw compiler log
    const relevantErrors = this.extractRelevantCompilerErrors(compilerLogs);

    const prompt = `A LaTeX resume body failed compilation with the following compiler error log:

<compiler_errors>
${relevantErrors}
</compiler_errors>

<editable_body>
${split.body}
</editable_body>

Fix ONLY the LaTeX syntax errors, unescaped characters (such as unescaped %, &, $, #, _), or broken environments inside this document body.
CRITICAL RULES:
- Output ONLY the corrected content between \\begin{document} and \\end{document}.
- Do NOT include document class, packages, or preamble definitions.
- Preserve all existing text, dates, metrics, image commands (\\includegraphics), and sections.
- Return ONLY the raw LaTeX body.`;

    const response = await geminiService.generateContent({
      prompt,
      systemInstruction:
        "You are a LaTeX syntax repair engine for resume bodies. Fix syntax errors inside the body without altering preamble or removing content. Output ONLY the corrected body.",
      temperature: 0.1,
      maxOutputTokens: MAX_OPTIMIZER_OUTPUT_TOKENS,
      maxPromptLength: MAX_OPTIMIZER_PROMPT_LENGTH,
    });

    let repairedBody = response.text.trim();
    const match = repairedBody.match(/```(?:latex|tex)?\s*([\s\S]*?)\s*```/i);
    if (match) {
      repairedBody = match[1].trim();
    }

    // Strip accidental \begin{document} or \end{document} wrappers
    if (repairedBody.startsWith("\\begin{document}")) {
      repairedBody = repairedBody.replace(/^\\begin\{document\}\s*/i, "");
    }
    if (repairedBody.endsWith("\\end{document}")) {
      repairedBody = repairedBody.replace(/\s*\\end\{document\}$/i, "");
    }
    repairedBody = repairedBody.trim();

    if (repairedBody.length < 20) {
      throw new Error("Syntax repair failed: AI returned an empty or truncated body.");
    }

    if (repairedBody.includes("\\documentclass") || repairedBody.includes("\\usepackage")) {
      throw new Error(
        "Syntax repair rejected: AI returned preamble commands inside the body. Original preamble is protected."
      );
    }

    // Recombine with original pristine preamble
    const recombined = recombineLatexDocument(split.preamble, repairedBody);

    // Byte-for-byte preamble immutability assertion
    const verifySplit = splitLatexDocument(recombined);
    if (verifySplit.preamble !== split.preamble) {
      throw new Error(
        "Preamble integrity violation: original LaTeX preamble was altered during syntax repair. Operation aborted."
      );
    }

    return recombined;
  }

  private extractRelevantCompilerErrors(logs: string): string {
    if (!logs) return "LaTeX compilation failed with an unspecified error.";

    const lines = logs.split("\n");
    const errorLines: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (
        trimmed.startsWith("!") ||
        trimmed.startsWith("l.") ||
        /^(?:fatal|error|undefined control sequence|missing|runaway|emergency stop)/i.test(trimmed)
      ) {
        errorLines.push(trimmed);
      }
    }

    if (errorLines.length > 0) {
      return errorLines.slice(0, 25).join("\n").slice(0, 2000);
    }

    return lines.slice(-20).join("\n").slice(0, 2000);
  }
}
