import { z } from "zod";

// ─── TEMPLATES ────────────────────────────────────────────────────────────────

export const latexTemplateCategoryEnum = z.enum([
  "software_engineering",
  "full_stack",
  "data_engineering",
  "general_tech",
]);
export type LatexTemplateCategory = z.infer<typeof latexTemplateCategoryEnum>;

export const saveLatexTemplateSchema = z.object({
  name: z.string().trim().min(1, "Template name is required").max(100),
  description: z.string().trim().max(500).optional().default(""),
  category: latexTemplateCategoryEnum.default("software_engineering"),
  raw_tex: z.string().trim().min(50, "LaTeX template source is required"),
  is_default: z.boolean().optional().default(false),
});
export type SaveLatexTemplateInput = z.input<typeof saveLatexTemplateSchema>;
export type SaveLatexTemplateOutput = z.infer<typeof saveLatexTemplateSchema>;

export const resumeLatexTemplateRowSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string(),
  raw_tex: z.string(),
  preamble: z.string(),
  body_skeleton: z.string(),
  is_default: z.boolean(),
  is_system: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type ResumeLatexTemplateRow = z.infer<typeof resumeLatexTemplateRowSchema>;

// ─── 5-CATEGORY 100-POINT ATS RUBRIC ──────────────────────────────────────────

export const atsCategoryScoreSchema = z.object({
  score: z.number().min(0),
  maxScore: z.number().positive(),
  feedback: z.string(),
  breakdown: z.array(z.string()).default([]),
});
export type AtsCategoryScore = z.infer<typeof atsCategoryScoreSchema>;

export const atsScoreBreakdownSchema = z.object({
  // Category 1: Hard Skills & Keyword Match (35 pts)
  hardSkillsMatch: atsCategoryScoreSchema,
  // Category 2: Experience & Role Alignment (25 pts)
  experienceAlignment: atsCategoryScoreSchema,
  // Category 3: Impact & Quantifiable Metrics (15 pts)
  impactMetrics: atsCategoryScoreSchema,
  // Category 4: Formatting & Parsability (15 pts)
  formattingParsability: atsCategoryScoreSchema,
  // Category 5: Education & Extra Criteria (10 pts)
  educationExtra: atsCategoryScoreSchema,
  // Aggregate Score out of 100
  totalScore: z.number().min(0).max(100),
});
export type AtsScoreBreakdown = z.infer<typeof atsScoreBreakdownSchema>;

export const keywordItemSchema = z.object({
  keyword: z.string(),
  category: z.string().default("technical"),
  status: z.enum(["matched", "partial", "missing"]),
  occurrencesInResume: z.number().nonnegative().default(0),
  importance: z.enum(["critical", "high", "medium"]).default("high"),
  context: z.string().optional(),
});
export type KeywordItem = z.infer<typeof keywordItemSchema>;

export const compilerResourceSchema = z.object({
  path: z
    .string()
    .min(1, "Asset path is required")
    .max(255, "Asset path cannot exceed 255 characters")
    .regex(/^[a-zA-Z0-9_\-./]+$/, "Asset path contains invalid characters"),
  contentBase64: z.string().min(1, "Asset content cannot be empty"),
  mimeType: z.enum(["image/png", "image/jpeg", "image/jpg", "application/pdf"]),
});
export type CompilerResource = z.infer<typeof compilerResourceSchema>;

export const keywordAnalysisSchema = z.object({
  matchedKeywords: z.array(keywordItemSchema).default([]),
  partialKeywords: z.array(keywordItemSchema).default([]),
  missingKeywords: z.array(keywordItemSchema).default([]),
  matchPercentage: z.number().min(0).max(100).default(0),
  addedKeywords: z.array(z.string()).optional(),
  baselineMatchedKeywords: z.array(z.string()).optional(),
  skippedToAvoidFabrication: z.array(z.string()).optional(),
  missingMetrics: z.array(z.string()).optional(),
});
export type KeywordAnalysis = z.infer<typeof keywordAnalysisSchema>;

export const bulletDiffItemSchema = z.object({
  section: z.string().default("Experience"),
  original: z.string().min(1, "Original bullet is required"),
  proposed: z.string().min(1, "Proposed bullet is required"),
  reason: z.string().default("ATS optimization"),
  metricsPreservedOrAdded: z.array(z.string()).default([]),
});
export type BulletDiffItem = z.infer<typeof bulletDiffItemSchema>;

export const slotUpdateItemSchema = z.object({
  id: z.number().int().nonnegative(),
  updatedText: z.string(),
});
export type SlotUpdateItem = z.infer<typeof slotUpdateItemSchema>;

export const geminiOptimizerResponseSchema = z
  .object({
    slotUpdates: z.array(slotUpdateItemSchema).optional(),
    optimizedBody: z
      .string()
      .min(20, "Optimized LaTeX body is too short or empty")
      .optional(),
    bulletDiff: z.array(bulletDiffItemSchema).default([]),
    atsObservations: z.array(z.string()).default([]),
  })
  .refine(
    (data) =>
      data.slotUpdates !== undefined || typeof data.optimizedBody === "string",
    {
      message: "Optimized LaTeX body or slot updates are required",
      path: ["optimizedBody"],
    }
  );
export type GeminiOptimizerResponse = z.infer<typeof geminiOptimizerResponseSchema>;

export const optimizationStatusEnum = z.enum([
  "draft",
  "optimizing",
  "compiled",
  "failed",
]);
export type OptimizationStatus = z.infer<typeof optimizationStatusEnum>;

export const compilerStatusEnum = z.enum([
  "pending",
  "success",
  "syntax_error",
  "overflow_error",
  "failed",
]);
export type CompilerStatus = z.infer<typeof compilerStatusEnum>;

// ─── OPTIMIZATION RUN INPUTS & ROWS ───────────────────────────────────────────

export const createOptimizationSchema = z.object({
  templateId: z.string().uuid("Invalid template ID").optional().nullable(),
  baseResumeId: z.string().uuid("Invalid resume ID").optional().nullable(),
  jobDescriptionId: z.string().uuid("Invalid JD ID").optional().nullable(),
  applicationId: z.string().uuid("Invalid application ID").optional().nullable(),
  targetRole: z.string().trim().min(1, "Target role is required").max(120),
  companyName: z.string().trim().min(1, "Company name is required").max(120),
  rawJdText: z.string().trim().min(10, "Job description must be at least 10 characters"),
  rawTexSource: z.string().trim().min(50, "LaTeX source is required").optional(),
  resources: z.array(compilerResourceSchema).max(10).optional().default([]),
});
export type CreateOptimizationInput = z.input<typeof createOptimizationSchema>;
export type CreateOptimizationOutput = z.infer<typeof createOptimizationSchema>;

export const resumeOptimizationRowSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  template_id: z.string().uuid().nullable(),
  base_resume_id: z.string().uuid().nullable(),
  job_description_id: z.string().uuid().nullable(),
  application_id: z.string().uuid().nullable(),
  target_role: z.string(),
  company_name: z.string(),
  raw_jd_text: z.string(),
  initial_score: z.number().nullable(),
  final_score: z.number().nullable(),
  score_breakdown: z.record(z.unknown()),
  keyword_analysis: z.record(z.unknown()),
  bullet_diff: z.array(z.record(z.unknown())),
  status: optimizationStatusEnum,
  created_at: z.string(),
  updated_at: z.string(),
});
export type ResumeOptimizationRow = z.infer<typeof resumeOptimizationRowSchema>;

export const resumeOptimizationVersionRowSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  optimization_id: z.string().uuid(),
  version_number: z.number().int().positive(),
  latex_source: z.string(),
  storage_path: z.string().nullable(),
  page_count: z.number().int().nullable(),
  compiler_status: compilerStatusEnum,
  compiler_logs: z.string().nullable(),
  created_at: z.string(),
});
export type ResumeOptimizationVersionRow = z.infer<typeof resumeOptimizationVersionRowSchema>;

// ─── PERSISTENT LATEX ASSETS (BATCH 7) ───────────────────────────────────────

export const OPTIMIZER_ASSETS_BUCKET = "optimizer-assets" as const;

export const assetMimeTypeEnum = z.enum(["image/png", "image/jpeg", "application/pdf"]);
export type AssetMimeType = z.infer<typeof assetMimeTypeEnum>;

export const assetStatusEnum = z.enum(["uploading", "ready", "missing_storage", "deleting"]);
export type AssetStatus = z.infer<typeof assetStatusEnum>;

export const cleanupQueueStatusEnum = z.enum(["pending", "failed_permanent"]);
export type CleanupQueueStatus = z.infer<typeof cleanupQueueStatusEnum>;

export const cleanupQueueItemSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  optimization_id: z.string().uuid(),
  asset_id: z.string().uuid().nullable(),
  storage_bucket: z.enum(["optimizer-assets", "career-files"]),
  storage_path: z.string().min(1),
  attempts: z.number().int().nonnegative(),
  max_attempts: z.number().int().positive().default(5),
  status: cleanupQueueStatusEnum.default("pending"),
  last_error: z.string().nullable(),
  last_attempted_at: z.string().nullable().optional(),
  next_retry_at: z.string().optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
});
export type CleanupQueueItem = z.infer<typeof cleanupQueueItemSchema>;

export const resumeOptimizationAssetRowSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  optimization_id: z.string().uuid(),
  original_filename: z.string().min(1),
  sanitized_reference: z.string().min(1),
  mime_type: assetMimeTypeEnum,
  file_size_bytes: z.number().int().positive(),
  storage_bucket: z.literal(OPTIMIZER_ASSETS_BUCKET).default(OPTIMIZER_ASSETS_BUCKET),
  storage_path: z.string().min(1),
  sha256_checksum: z.string().length(64),
  status: assetStatusEnum,
  created_at: z.string(),
  updated_at: z.string(),
});
export type ResumeOptimizationAssetRow = z.infer<typeof resumeOptimizationAssetRowSchema>;

export const optimizerAssetSummarySchema = resumeOptimizationAssetRowSchema.omit({
  storage_bucket: true,
  storage_path: true,
});
export type OptimizerAssetSummary = z.infer<typeof optimizerAssetSummarySchema>;

export function toOptimizerAssetSummary(
  row: ResumeOptimizationAssetRow
): OptimizerAssetSummary {
  return {
    id: row.id,
    user_id: row.user_id,
    optimization_id: row.optimization_id,
    original_filename: row.original_filename,
    sanitized_reference: row.sanitized_reference,
    mime_type: row.mime_type,
    file_size_bytes: row.file_size_bytes,
    sha256_checksum: row.sha256_checksum,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
