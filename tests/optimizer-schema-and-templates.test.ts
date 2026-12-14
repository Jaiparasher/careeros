import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  saveLatexTemplateSchema,
  createOptimizationSchema,
  atsScoreBreakdownSchema,
  keywordAnalysisSchema,
} from "@/features/optimizer/schema";
import {
  splitLatexDocument,
  recombineLatexDocument,
  sanitizeLatexForCompiler,
  escapeLatexText,
  extractLatexSections,
} from "@/features/optimizer/latex-utils";
import { LatexTemplateService } from "@/features/optimizer/template-service";
import type { SupabaseClient } from "@supabase/supabase-js";

describe("Batch 1: ATS Resume Optimizer — Schema, LaTeX Utilities & Templates", () => {
  // ─── 1. MIGRATION 0015 INTEGRITY ──────────────────────────────────────────
  describe("1. Database Migration 0015", () => {
    it("migration file exists and contains all required table definitions and seed data", () => {
      const migrationPath = path.resolve(
        process.cwd(),
        "supabase/migrations/0015_ats_resume_optimizer.sql"
      );
      expect(fs.existsSync(migrationPath)).toBe(true);

      const sql = fs.readFileSync(migrationPath, "utf-8");
      expect(sql).toContain("create table if not exists public.resume_latex_templates");
      expect(sql).toContain("create table if not exists public.resume_optimizations");
      expect(sql).toContain("create table if not exists public.resume_optimization_versions");
      expect(sql).toContain("alter table public.resume_latex_templates enable row level security");
      expect(sql).toContain("alter table public.resume_optimizations enable row level security");
      expect(sql).toContain("alter table public.resume_optimization_versions enable row level security");
      expect(sql).toContain("resume_optimizations_app_owner_fk");
      expect(sql).toContain("resume_optimizations_jd_owner_fk");
      expect(sql).toContain("resume_optimizations_base_resume_owner_fk");
      expect(sql).toContain("resume_opt_versions_opt_owner_fk");
      expect(sql).toContain("resume_opt_versions_opt_ver_uidx");
      expect(sql).toContain("insert into public.resume_latex_templates");
      expect(sql).toContain("Software Engineer Classic (Overleaf)");
    });
  });

  // ─── 2. ZOD SCHEMAS & 5-CATEGORY 100-PT ATS RUBRIC ─────────────────────────
  describe("2. Domain Schemas & 5-Category ATS Rubric", () => {
    it("validates template creation schema", () => {
      const valid = saveLatexTemplateSchema.safeParse({
        name: "My SDE Resume",
        description: "Primary Overleaf resume for backend roles",
        category: "software_engineering",
        raw_tex: "\\documentclass{article}\n\\begin{document}\nHello World\n\\end{document}",
        is_default: true,
      });
      expect(valid.success).toBe(true);
    });

    it("rejects template creation with empty raw_tex", () => {
      const invalid = saveLatexTemplateSchema.safeParse({
        name: "Empty Resume",
        raw_tex: "Short",
      });
      expect(invalid.success).toBe(false);
    });

    it("validates 5-category 100-point ATS score rubric schema", () => {
      const sampleScore = {
        hardSkillsMatch: {
          score: 32,
          maxScore: 35,
          feedback: "Strong match on Core Java, Spring Boot, and Kafka.",
          breakdown: ["Java: matched (4x)", "Kafka: matched (2x)", "Docker: missing"],
        },
        experienceAlignment: {
          score: 23,
          maxScore: 25,
          feedback: "4+ years backend experience aligns with Senior SDE role.",
          breakdown: ["Distributed systems keywords present"],
        },
        impactMetrics: {
          score: 14,
          maxScore: 15,
          feedback: "Excellent Google X-Y-Z formatting with latency and uptime metrics.",
          breakdown: ["99.98% uptime", "42% latency reduction"],
        },
        formattingParsability: {
          score: 15,
          maxScore: 15,
          feedback: "Clean single-column Overleaf layout with glyphtounicode enabled.",
          breakdown: ["1-page fit", "Machine readable fonts"],
        },
        educationExtra: {
          score: 10,
          maxScore: 10,
          feedback: "BS in Computer Science matches requirements.",
          breakdown: ["CS degree detected"],
        },
        totalScore: 94,
      };

      const parsed = atsScoreBreakdownSchema.safeParse(sampleScore);
      expect(parsed.success).toBe(true);
    });

    it("validates keyword analysis and occurrences", () => {
      const sampleKeywords = {
        matchedKeywords: [
          { keyword: "Spring Boot", category: "framework", status: "matched", occurrencesInResume: 3, importance: "critical" },
        ],
        partialKeywords: [
          { keyword: "SQL", category: "database", status: "partial", occurrencesInResume: 1, importance: "high" },
        ],
        missingKeywords: [
          { keyword: "Kubernetes", category: "devops", status: "missing", occurrencesInResume: 0, importance: "medium" },
        ],
        matchPercentage: 82.5,
      };

      const parsed = keywordAnalysisSchema.safeParse(sampleKeywords);
      expect(parsed.success).toBe(true);
    });

    it("validates optimization creation input schema", () => {
      const valid = createOptimizationSchema.safeParse({
        targetRole: "Senior Java Engineer",
        companyName: "Stripe",
        rawJdText: "We are seeking a senior Java engineer with high-throughput distributed systems experience.",
      });
      expect(valid.success).toBe(true);
    });
  });

  // ─── 3. LATEX UTILITIES (PREAMBLE SPLITTING & RECOMBINING) ──────────────────
  describe("3. LaTeX Utilities & Deterministic Preamble Lock", () => {
    const sampleOverleafTex = `\\documentclass[letterpaper,11pt]{article}
\\usepackage{latexsym}
\\usepackage{sourcesanspro}
\\usepackage{fontawesome5}

% Custom macros
\\newcommand{\\resumeItem}[1]{\\item\\small{#1}}

\\begin{document}

\\begin{center}
    \\textbf{\\Huge John Doe}
\\end{center}

\\section{Experience}
\\begin{itemize}
    \\resumeItem{Architected 10+ microservices in Spring Boot.}
\\end{itemize}

\\end{document}`;

    it("splits raw Overleaf LaTeX on \\begin{document} into locked preamble and editable body", () => {
      const { preamble, body, hasDocumentBoundary } = splitLatexDocument(sampleOverleafTex);

      expect(hasDocumentBoundary).toBe(true);
      expect(preamble).toContain("\\documentclass[letterpaper,11pt]{article}");
      expect(preamble).toContain("\\newcommand{\\resumeItem}");
      expect(preamble).not.toContain("John Doe");

      expect(body).toContain("John Doe");
      expect(body).toContain("\\section{Experience}");
      expect(body).not.toContain("\\documentclass");
      expect(body).not.toContain("\\begin{document}");
      expect(body).not.toContain("\\end{document}");
    });

    it("handles LaTeX without \\begin{document} boundary gracefully", () => {
      const raw = "\\section{Experience}\n\\resumeItem{Built APIs.}";
      const { preamble, body, hasDocumentBoundary } = splitLatexDocument(raw);

      expect(hasDocumentBoundary).toBe(false);
      expect(preamble).toBe("");
      expect(body).toBe(raw);
    });

    it("deterministically recombines preamble and body into valid compilable LaTeX", () => {
      const { preamble, body } = splitLatexDocument(sampleOverleafTex);
      const recombined = recombineLatexDocument(preamble, body);

      expect(recombined).toContain(preamble);
      expect(recombined).toContain("\\begin{document}");
      expect(recombined).toContain(body);
      expect(recombined).toContain("\\end{document}");
    });

    it("sanitizes local \\includegraphics commands for cloud compilation", () => {
      const texWithImage = `\\begin{center}
\\includegraphics[width=2cm]{profile.jpg}
\\textbf{Jane Doe}
\\includegraphics{logo.png}
\\end{center}`;

      const sanitized = sanitizeLatexForCompiler(texWithImage);
      expect(sanitized).not.toContain("profile.jpg");
      expect(sanitized).not.toContain("logo.png");
      expect(sanitized).toContain("CareerOS: local image reference omitted");
    });

    it("escapes unescaped LaTeX characters without breaking existing escaped entities", () => {
      const rawText = "Optimized latency by 30% & reduced memory footprint by 15% on $10M transactions #1 priority_queue";
      const escaped = escapeLatexText(rawText);

      expect(escaped).toContain("30\\%");
      expect(escaped).toContain("\\&");
      expect(escaped).toContain("15\\%");
      expect(escaped).toContain("\\$10M");
      expect(escaped).toContain("\\#1");
      expect(escaped).toContain("priority\\_queue");

      // Verify idempotency on already escaped strings
      const reEscaped = escapeLatexText(escaped);
      expect(reEscaped).not.toContain("\\\\%");
      expect(reEscaped).not.toContain("\\\\&");
    });

    it("extracts named sections from LaTeX body", () => {
      const body = `\\begin{center}\\textbf{Alex}\\end{center}
\\section{Summary}
Experienced developer.
\\section{Experience}
\\resumeItem{Worked at Google.}
\\section{Education}
BS Computer Science.`;

      const sections = extractLatexSections(body);
      expect(sections.length).toBe(4);
      expect(sections[0].name).toBe("Header");
      expect(sections[1].name).toBe("Summary");
      expect(sections[2].name).toBe("Experience");
      expect(sections[3].name).toBe("Education");
    });
  });

  // ─── 4. TEMPLATE SERVICE ──────────────────────────────────────────────────
  describe("4. LatexTemplateService", () => {
    let mockSupabase: unknown;
    const userId = "123e4567-e89b-12d3-a456-426614174000";

    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it("saves a user master template and auto-splits preamble", async () => {
      const mockInserted = {
        id: "tpl-123",
        user_id: userId,
        name: "My Custom Resume",
        description: "Custom Overleaf template",
        category: "software_engineering",
        raw_tex: "\\documentclass{article}\n\\begin{document}\nAlex Morgan\n\\end{document}",
        preamble: "\\documentclass{article}",
        body_skeleton: "Alex Morgan",
        is_default: true,
        is_system: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      mockSupabase = {
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "resume_latex_templates") {
            return {
              update: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
              insert: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({ data: mockInserted, error: null }),
                }),
              }),
            };
          }
          return {};
        }),
      };

      const service = new LatexTemplateService(mockSupabase as SupabaseClient);
      const result = await service.saveTemplate(userId, {
        name: "My Custom Resume",
        description: "Custom Overleaf template",
        raw_tex: "\\documentclass{article}\n\\begin{document}\nAlex Morgan\n\\end{document}",
        is_default: true,
        category: "software_engineering",
      });

      expect(result.id).toBe("tpl-123");
      expect(result.preamble).toBe("\\documentclass{article}");
      expect(result.body_skeleton).toBe("Alex Morgan");
      expect(result.is_default).toBe(true);
    });

    it("fetches templates and prioritizes default and user templates over system templates", async () => {
      const mockRows = [
        {
          id: "sys-1",
          user_id: null,
          name: "System Starter",
          is_default: false,
          is_system: true,
          created_at: "2026-01-01T00:00:00Z",
        },
        {
          id: "user-1",
          user_id: userId,
          name: "User Default",
          is_default: true,
          is_system: false,
          created_at: "2026-02-01T00:00:00Z",
        },
        {
          id: "user-2",
          user_id: userId,
          name: "User Secondary",
          is_default: false,
          is_system: false,
          created_at: "2026-03-01T00:00:00Z",
        },
      ];

      mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            or: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({ data: mockRows, error: null }),
            }),
          }),
        }),
      };

      const service = new LatexTemplateService(mockSupabase as SupabaseClient);
      const templates = await service.getTemplates(userId);

      expect(templates.length).toBe(3);
      // First must be the user default
      expect(templates[0].id).toBe("user-1");
      // Second is the other user template
      expect(templates[1].id).toBe("user-2");
      // Last is system template
      expect(templates[2].id).toBe("sys-1");
    });

    it("prevents deletion of system default templates", async () => {
      mockSupabase = {
        from: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              or: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: "sys-1",
                    is_system: true,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      };

      const service = new LatexTemplateService(mockSupabase as SupabaseClient);
      await expect(service.deleteTemplate(userId, "sys-1")).rejects.toThrow(
        "System default templates cannot be deleted"
      );
    });
  });
});
