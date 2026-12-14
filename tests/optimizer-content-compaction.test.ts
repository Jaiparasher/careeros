import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  findUnresolvedPlaceholders,
  validateNoUnresolvedPlaceholders,
  isContentPlaceholder,
} from "@/features/optimizer/placeholder-validator";
import {
  validateCompactedBody,
  extractResumeDates,
  extractResumeEntities,
  extractImageTargets,
  compactContentForPageFit,
} from "@/features/optimizer/content-compactor";
import { AtsOptimizerService } from "@/features/optimizer/optimizer-service";
import { MockLatexCompilerAdapter } from "@/features/optimizer/compiler-adapter";
import {
  recompileVersionAction,
  getSignedPdfUrlAction,
} from "@/features/optimizer/actions";
import { geminiService } from "@/features/ai/gemini-service";

// Mock Supabase
let mockUser: { id: string; email: string } | null = {
  id: "user-1111-2222-3333-444444444444",
  email: "candidate@careeros.com",
};
let mockDbVersions: Array<Record<string, unknown>> = [];
let mockDbOptimizations: Array<Record<string, unknown>> = [];

const mockSupabase = {
  auth: {
    getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
  },
  from: vi.fn((table: string) => {
    if (table === "resume_optimizations") {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => {
                const opt = mockDbOptimizations[0];
                return opt ? { data: opt, error: null } : { data: null, error: { message: "Not found" } };
              }),
            })),
          })),
        })),
        insert: vi.fn((payload: Record<string, unknown>) => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => {
              const row = { id: "opt-123", ...payload, created_at: new Date().toISOString() };
              mockDbOptimizations.push(row);
              return { data: row, error: null };
            }),
          })),
        })),
        update: vi.fn((payload: Record<string, unknown>) => ({
          eq: vi.fn(async () => {
            if (mockDbOptimizations[0]) Object.assign(mockDbOptimizations[0], payload);
            return { data: null, error: null };
          }),
        })),
      };
    }

    if (table === "resume_optimization_versions") {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(() => ({
                limit: vi.fn((limitNum: number) => {
                  if (limitNum === 1) {
                    return {
                      single: vi.fn(async () => {
                        const ver = mockDbVersions[mockDbVersions.length - 1];
                        return ver ? { data: ver, error: null } : { data: null, error: { message: "Not found" } };
                      }),
                      maybeSingle: vi.fn(async () => ({
                        data: mockDbVersions[mockDbVersions.length - 1] || null,
                        error: null,
                      })),
                    };
                  }
                  return Promise.resolve({ data: [...mockDbVersions].reverse(), error: null });
                }),
              })),
              maybeSingle: vi.fn(async () => ({
                data: mockDbVersions[mockDbVersions.length - 1] || null,
                error: null,
              })),
            })),
            maybeSingle: vi.fn(async () => ({
              data: mockDbVersions[mockDbVersions.length - 1] || null,
              error: null,
            })),
          })),
        })),
        insert: vi.fn((payload: Record<string, unknown>) => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => {
              const row = { id: `ver-${mockDbVersions.length + 1}`, ...payload, created_at: new Date().toISOString() };
              mockDbVersions.push(row);
              return { data: row, error: null };
            }),
          })),
        })),
      };
    }

    return {
      select: vi.fn(() => ({ eq: vi.fn(() => ({ single: vi.fn(async () => ({ data: null, error: null })) })) })),
    };
  }),
  storage: {
    from: vi.fn(() => ({
      upload: vi.fn(async () => ({ data: { path: "some/path.pdf" }, error: null })),
      createSignedUrl: vi.fn(async (path: string) => ({
        data: { signedUrl: `https://storage.careeros.com/signed/${path}` },
        error: null,
      })),
    })),
  },
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("Remediation Batch 4: Page-Fitting, Content Compaction & Final Artifact Integrity", () => {
  const samplePreamble = `\\documentclass[letterpaper,11pt]{article}
\\usepackage{sourcesanspro}
\\usepackage{enumitem}
\\input{glyphtounicode}
\\pdfgentounicode=1`;

  const sampleBody = `\\begin{center}
    \\textbf{\\Huge Alex Morgan}
\\end{center}

\\section{Experience}
\\resumeSubheading{FinTech Global Solutions}{San Francisco, CA}{Senior Software Engineer}{July 2022 -- Present}
\\begin{itemize}[leftmargin=0.15in, label={}]
  \\item Architected and deployed 15+ microservices using Java 17 and Spring Boot, serving 2M+ active accounts with 99.98\\% uptime.
  \\item Engineered event-driven transaction ledger using Apache Kafka, reducing payment settlement latency from 450ms to 95ms.
\\end{itemize}

\\resumeSubheading{TechCorp Innovations}{Austin, TX}{Associate Software Engineer}{Jan 2021 -- June 2022}
\\begin{itemize}[leftmargin=0.15in, label={}]
  \\item Developed scalable RESTful APIs with Spring Boot and Hibernate JPA, handling 500K+ daily analytics requests.
\\end{itemize}`;

  const sampleDoc = `${samplePreamble}\n\n\\begin{document}\n\n${sampleBody}\n\n\\end{document}`;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockDbVersions = [];
    mockDbOptimizations = [];
    mockUser = { id: "user-1111-2222-3333-444444444444", email: "candidate@careeros.com" };
  });

  // ─── REQUIREMENT 15: VALID LATEX SYNTAX NOT FLAGGED AS PLACEHOLDERS ──────────
  describe("15. Distinguishing Valid LaTeX Syntax from Unresolved Placeholders", () => {
    it("does not flag valid LaTeX package options, environment settings, macro arguments, or math syntax", () => {
      const validLatexSnippets = [
        "\\documentclass[letterpaper,11pt]{article}",
        "\\usepackage[empty]{fullpage}",
        "\\usepackage[usenames,dvipsnames]{color}",
        "\\usepackage[hidelinks]{hyperref}",
        "\\begin{itemize}[leftmargin=0.15in, label={}]",
        "\\begin{itemize}[leftmargin=0.15in, label=\\textbullet]",
        "\\begin{tabular*}{0.97\\textwidth}[t]{l@{\\extracolsep{\\fill}}r}",
        "\\newcommand{\\resumeSubheading}[4]{...}",
        "\\titlespacing*{\\section}{0pt}{4pt plus 1pt minus 1pt}{2pt plus 1pt minus 1pt}",
        "\\item[\\textbullet] Standard bullet item",
        "\\[ a^2 + b^2 = c^2 \\]",
        "\\rule[0.5ex]{\\linewidth}{1pt}",
      ];

      for (const snippet of validLatexSnippets) {
        const matches = findUnresolvedPlaceholders(snippet);
        expect(matches).toEqual([]);
        const check = validateNoUnresolvedPlaceholders(snippet);
        expect(check.valid).toBe(true);
      }
    });

    it("correctly identifies valid content text vs placeholder", () => {
      expect(isContentPlaceholder("[leftmargin=0.15in]").isPlaceholder).toBe(false);
      expect(isContentPlaceholder("[11pt]").isPlaceholder).toBe(false);
      expect(isContentPlaceholder("[X%]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[insert number]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[Company Name]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[Your Name]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[Add metric]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[TODO: fill in]").isPlaceholder).toBe(true);
      expect(isContentPlaceholder("[...]").isPlaceholder).toBe(true);
    });
  });

  // ─── REQUIREMENT 14: UNRESOLVED PLACEHOLDER COMPILATION REJECTION ────────────
  describe("14. Unresolved Placeholder Compilation Rejection", () => {
    it("detects unconfirmed placeholders and returns actionable line-level error diagnostics", () => {
      const docWithPlaceholders = `${samplePreamble}
\\begin{document}
\\section{Experience}
Led a team of [number] engineers at [Company Name].
Increased query throughput by [X%] and reduced latency to [insert number]ms.
\\end{document}`;

      const check = validateNoUnresolvedPlaceholders(docWithPlaceholders);
      expect(check.valid).toBe(false);
      expect(check.matches.length).toBe(4);

      const placeholders = check.matches.map((m) => m.placeholder);
      expect(placeholders).toContain("[number]");
      expect(placeholders).toContain("[Company Name]");
      expect(placeholders).toContain("[X%]");
      expect(placeholders).toContain("[insert number]");

      expect(check.errorSummary).toContain("Detected 4 unresolved placeholders");
      expect(check.errorSummary).toContain("[number]");
      expect(check.errorSummary).toContain("[Company Name]");
    });
  });

  // ─── REQUIREMENT 16: DIRECT SERVER ACTION INVOCATION CANNOT BYPASS VALIDATION ─
  describe("16. Direct Server Action Placeholder Hard Gate", () => {
    it("rejects direct recompileVersionAction call when unresolved placeholders are present", async () => {
      mockDbOptimizations.push({ id: "opt-123", user_id: mockUser!.id });

      // Put placeholder in actual document body
      const texWithPlaceholder = sampleDoc.replace("FinTech Global Solutions", "[Company Name]");

      const res = await recompileVersionAction({
        optimizationId: "opt-123",
        latexSource: texWithPlaceholder,
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("unresolved placeholder");
      expect(res.placeholderErrors?.length).toBeGreaterThanOrEqual(1);
    });
  });

  // ─── REQUIREMENT 17: FAILED OPTIMIZATION CANNOT BECOME DOWNLOADABLE ──────────
  describe("17. Final Artifact Download Gate", () => {
    it("rejects getSignedPdfUrlAction if the version contains unresolved placeholders or failed status", async () => {
      mockDbVersions.push({
        id: "ver-fail",
        user_id: mockUser!.id,
        optimization_id: "opt-123",
        storage_path: `${mockUser!.id}/optimized-resumes/opt-123/v1.pdf`,
        compiler_status: "failed",
        latex_source: sampleDoc,
      });

      const res = await getSignedPdfUrlAction(`${mockUser!.id}/optimized-resumes/opt-123/v1.pdf`);
      expect(res.success).toBe(false);
      expect(res.error).toContain("compilation failed for this version");
    });

    it("rejects getSignedPdfUrlAction if the version has unresolved placeholders in LaTeX source", async () => {
      mockDbVersions.push({
        id: "ver-placeholder",
        user_id: mockUser!.id,
        optimization_id: "opt-123",
        storage_path: `${mockUser!.id}/optimized-resumes/opt-123/v2.pdf`,
        compiler_status: "success",
        latex_source: sampleDoc.replace("99.98\\%", "[X%]"),
      });

      const res = await getSignedPdfUrlAction(`${mockUser!.id}/optimized-resumes/opt-123/v2.pdf`);
      expect(res.success).toBe(false);
      expect(res.error).toContain("unresolved placeholders remain in this version");
    });
  });

  // ─── REQUIREMENTS 7, 8, 9, 10, 11, 12: DOMAIN PRESERVATION CHECKS ────────────
  describe("7-12. Structured Post-Compaction Validation & Domain Preservation", () => {
    it("extracts dates, entities, and image targets accurately", () => {
      const dates = extractResumeDates(sampleBody);
      expect(dates).toContain("July 2022 -- Present");
      expect(dates).toContain("Jan 2021 -- June 2022");

      const entities = extractResumeEntities(sampleBody);
      expect(entities).toContain("FinTech Global Solutions");
      expect(entities).toContain("TechCorp Innovations");

      const bodyWithImg = `${sampleBody}\n\\includegraphics[width=0.2\\textwidth]{assets/logo.png}`;
      const images = extractImageTargets(bodyWithImg);
      expect(images).toContain("assets/logo.png");
    });

    it("accepts safe compaction that preserves metrics, dates, entities, and keywords", () => {
      // Slightly shortened wording preserving all facts
      const compactedBody = `\\begin{center}
    \\textbf{\\Huge Alex Morgan}
\\end{center}

\\section{Experience}
\\resumeSubheading{FinTech Global Solutions}{San Francisco, CA}{Senior Software Engineer}{July 2022 -- Present}
\\begin{itemize}[leftmargin=0.15in, label={}]
  \\item Deployed 15+ microservices with Java 17 and Spring Boot for 2M+ accounts at 99.98\\% uptime.
  \\item Built Kafka transaction ledger, cutting settlement latency from 450ms to 95ms.
\\end{itemize}

\\resumeSubheading{TechCorp Innovations}{Austin, TX}{Associate Software Engineer}{Jan 2021 -- June 2022}
\\begin{itemize}[leftmargin=0.15in, label={}]
  \\item Engineered scalable Spring Boot and Hibernate JPA APIs handling 500K+ daily requests.
\\end{itemize}`;

      const check = validateCompactedBody(sampleBody, compactedBody, ["Kafka", "Spring Boot"]);
      expect(check.valid).toBe(true);
      expect(check.errors).toEqual([]);
    });

    it("rejects compaction that drops a quantified metric (Requirement 9)", () => {
      // Missing '99.98%' and '95ms'
      const badCompacted = sampleBody.replace("with 99.98\\% uptime", "with high uptime").replace("to 95ms", "significantly");
      const check = validateCompactedBody(sampleBody, badCompacted);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("dropped") && e.includes("quantified metric"))).toBe(true);
    });

    it("rejects compaction that drops dates or employers (Requirement 10)", () => {
      // Dropped TechCorp Innovations
      const badCompacted = sampleBody.replace("TechCorp Innovations", "Previous Employer");
      const check = validateCompactedBody(sampleBody, badCompacted);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("employer/institution heading"))).toBe(true);
    });

    it("rejects compaction that drops required ATS keywords (Requirement 11)", () => {
      // Dropped Kafka
      const badCompacted = sampleBody.replace("Apache Kafka", "message queuing");
      const check = validateCompactedBody(sampleBody, badCompacted, ["Kafka"]);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("critical ATS keyword"))).toBe(true);
    });

    it("rejects compaction that drops image references (Requirement 12)", () => {
      const origWithImg = `${sampleBody}\n\\includegraphics{profile.png}`;
      const compactedWithoutImg = sampleBody; // dropped profile.png
      const check = validateCompactedBody(origWithImg, compactedWithoutImg);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("template image asset"))).toBe(true);
    });

    it("rejects compaction that inserts layout or spacing overrides (Requirement 8)", () => {
      const compactedWithSpacing = `${sampleBody}\n\\setlength{\\parskip}{-2pt}`;
      const check = validateCompactedBody(sampleBody, compactedWithSpacing);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("forbidden layout override"))).toBe(true);
    });

    it("rejects compaction that injects preamble commands (Requirement 7)", () => {
      const compactedWithPreamble = `\\usepackage{fullpage}\n${sampleBody}`;
      const check = validateCompactedBody(sampleBody, compactedWithPreamble);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes("preamble commands"))).toBe(true);
    });
  });

  // ─── REQUIREMENT 13: MALFORMED AI RESPONSE REJECTION ────────────────────────
  describe("13. Malformed AI Response Rejection", () => {
    it("rejects truncated or empty AI responses safely without compiling", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "Too short",
        model: "gemini-2.5-flash",
      });

      const res = await compactContentForPageFit({
        originalTex: sampleDoc,
        attemptNumber: 1,
      });

      expect(res.success).toBe(false);
      expect(res.validationErrors?.some((e) => e.includes("too short") || e.includes("truncated"))).toBe(true);
    });
  });

  // ─── REQUIREMENTS 1, 2, 3, 4, 5, 6: ORCHESTRATION & BOUNDED RETRIES ──────────
  describe("1-6. Content Compaction Orchestration & Strict Retry Limits", () => {
    it("1. One-page PDF success on initial compilation does NOT trigger compaction", async () => {
      const mockCompiler = new MockLatexCompilerAdapter({
        pageCount: 1,
        success: true,
      });

      const service = new AtsOptimizerService(mockSupabase as unknown as SupabaseClient, mockCompiler);

      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody: sampleBody,
          bulletDiff: [],
          keywordsAdded: ["Kafka"],
          notes: "Optimized successfully",
        }),
        model: "gemini-2.5-flash",
      });

      const result = await service.runOptimization(mockUser!.id, {
        targetRole: "Senior Java Engineer",
        companyName: "Stripe",
        rawJdText: "Looking for a Senior Java Engineer with Kafka and Spring Boot experience.",
        rawTexSource: sampleDoc,
      });

      expect(result.latestVersion.version_number).toBe(1);
      expect(result.latestVersion.page_count).toBe(1);
      expect(result.latestVersion.compiler_status).toBe("success");
    });

    it("2-3. Initial multi-page PDF triggers compaction and succeeds on Attempt 1", async () => {
      // First compile: 2 pages; Second compile: 1 page
      let compileCallCount = 0;
      const mockCompiler: MockLatexCompilerAdapter = new MockLatexCompilerAdapter();
      vi.spyOn(mockCompiler, "compile").mockImplementation(async () => {
        compileCallCount++;
        const pageCount = compileCallCount === 1 ? 2 : 1;
        return {
          success: true,
          pageCount,
          isOnePage: pageCount === 1,
          pdfBuffer: Buffer.from("%PDF-1.4 mock bytes"),
          logs: `Compiled page count: ${pageCount}`,
          statusCode: 200,
        };
      });

      // Mock Gemini: first call for initial optimization, second call for compaction attempt 1
      vi.spyOn(geminiService, "generateContent")
        .mockResolvedValueOnce({
          text: JSON.stringify({
            optimizedBody: sampleBody,
            bulletDiff: [],
            keywordsAdded: ["Kafka"],
            notes: "Initial optimization",
          }),
          model: "gemini-2.5-flash",
        })
        .mockResolvedValueOnce({
          text: sampleBody.replace("Architected and deployed", "Architected"),
          model: "gemini-2.5-flash",
        });

      const service = new AtsOptimizerService(mockSupabase as unknown as SupabaseClient, mockCompiler);

      const result = await service.runOptimization(mockUser!.id, {
        targetRole: "Senior Java Engineer",
        companyName: "Stripe",
        rawJdText: "Looking for a Senior Java Engineer with Kafka and Spring Boot experience.",
        rawTexSource: sampleDoc,
      });

      // Version 2 should have been created via Attempt 1 compaction
      expect(result.latestVersion.version_number).toBe(2);
      expect(result.latestVersion.page_count).toBe(1);
      expect(result.latestVersion.compiler_status).toBe("success");
    });

    it("4. Multi-page after Attempt 1 triggers Attempt 2 and succeeds", async () => {
      let compileCount = 0;
      const mockCompiler = new MockLatexCompilerAdapter();
      vi.spyOn(mockCompiler, "compile").mockImplementation(async () => {
        compileCount++;
        // 1st: 2 pages, 2nd: 2 pages, 3rd: 1 page
        const pageCount = compileCount >= 3 ? 1 : 2;
        return {
          success: true,
          pageCount,
          isOnePage: pageCount === 1,
          pdfBuffer: Buffer.from("%PDF-1.4 mock bytes"),
          logs: `Compiled count: ${compileCount}`,
          statusCode: 200,
        };
      });

      vi.spyOn(geminiService, "generateContent")
        .mockResolvedValueOnce({
          text: JSON.stringify({
            optimizedBody: sampleBody,
            bulletDiff: [],
            keywordsAdded: ["Kafka"],
            notes: "Initial optimization",
          }),
          model: "gemini-2.5-flash",
        })
        .mockResolvedValueOnce({
          text: sampleBody.replace("Architected and deployed", "Architected"),
          model: "gemini-2.5-flash",
        })
        .mockResolvedValueOnce({
          text: sampleBody.replace("Architected and deployed", "Built"),
          model: "gemini-2.5-flash",
        });

      const service = new AtsOptimizerService(mockSupabase as unknown as SupabaseClient, mockCompiler);

      const result = await service.runOptimization(mockUser!.id, {
        targetRole: "Senior Java Engineer",
        companyName: "Stripe",
        rawJdText: "Looking for a Senior Java Engineer with Kafka and Spring Boot experience.",
        rawTexSource: sampleDoc,
      });

      expect(result.latestVersion.version_number).toBe(3);
      expect(result.latestVersion.page_count).toBe(1);
      expect(result.latestVersion.compiler_status).toBe("success");
    });

    it("5. Still multi-page after 2 attempts terminates retry loop and preserves best valid PDF", async () => {
      const mockCompiler = new MockLatexCompilerAdapter({
        pageCount: 2,
        success: true,
      });

      vi.spyOn(geminiService, "generateContent")
        .mockResolvedValueOnce({
          text: JSON.stringify({
            optimizedBody: sampleBody,
            bulletDiff: [],
            keywordsAdded: ["Kafka"],
            notes: "Initial optimization",
          }),
          model: "gemini-2.5-flash",
        })
        .mockResolvedValueOnce({
          text: sampleBody.replace("Architected and deployed", "Architected"),
          model: "gemini-2.5-flash",
        })
        .mockResolvedValueOnce({
          text: sampleBody.replace("Architected and deployed", "Built"),
          model: "gemini-2.5-flash",
        });

      const service = new AtsOptimizerService(mockSupabase as unknown as SupabaseClient, mockCompiler);

      const result = await service.runOptimization(mockUser!.id, {
        targetRole: "Senior Java Engineer",
        companyName: "Stripe",
        rawJdText: "Looking for a Senior Java Engineer with Kafka and Spring Boot experience.",
        rawTexSource: sampleDoc,
      });

      // Should stop at version 3 (1 initial + 2 compaction attempts)
      expect(result.latestVersion.version_number).toBe(3);
      expect(result.latestVersion.page_count).toBe(2);
      expect(result.latestVersion.compiler_status).toBe("overflow_error");
      expect(mockDbVersions.length).toBe(3);
    });

    it("6. Failed compilation does NOT overwrite previous valid version", async () => {
      mockDbOptimizations.push({ id: "opt-123", user_id: mockUser!.id, status: "compiled" });
      mockDbVersions.push({
        id: "ver-1",
        version_number: 1,
        user_id: mockUser!.id,
        optimization_id: "opt-123",
        storage_path: `${mockUser!.id}/optimized-resumes/opt-123/v1.pdf`,
        compiler_status: "success",
        page_count: 1,
        latex_source: sampleDoc,
      });

      // Broken LaTeX that fails compilation
      const brokenTex = "\\documentclass{article}\\begin{document}\\brokenMacro";

      const res = await recompileVersionAction({
        optimizationId: "opt-123",
        latexSource: brokenTex,
      });

      // The new version should be persisted as failed, but previous version 1 remains intact
      expect(res.success).toBe(false);
      expect(mockDbVersions.length).toBe(2);
      expect(mockDbVersions[0].compiler_status).toBe("success");
      expect(mockDbVersions[0].storage_path).toContain("v1.pdf");
      expect(mockDbVersions[1].compiler_status).toBe("failed");
    });
  });
});
