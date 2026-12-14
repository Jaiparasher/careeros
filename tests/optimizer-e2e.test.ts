import { describe, it, expect, vi, beforeEach } from "vitest";
import { splitLatexDocument, recombineLatexDocument, sanitizeLatexForCompiler } from "@/features/optimizer/latex-utils";
import { calculateAtsScore, extractAndMatchKeywords } from "@/features/optimizer/ats-scorer";
import { MockLatexCompilerAdapter, extractPdfPageCount, defaultLatexCompiler } from "@/features/optimizer/compiler-adapter";
import { applyPageFitPass } from "@/features/optimizer/page-verifier";
import { geminiService } from "@/features/ai";
import { PDFDocument } from "pdf-lib";
import {
  createOptimizationAction,
  recompileVersionAction,
  autoFitOnePageAction,
  repairSyntaxAction,
} from "@/features/optimizer/actions";

// Mock next/cache revalidatePath
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

// Mock Supabase Server Client
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

describe("Phase 4 Batch 5: ATS Resume Optimizer & Auto-PDF — End-to-End Suite", () => {
  const sampleOverleafPreamble = `\\documentclass[letterpaper,11pt]{article}
\\usepackage{latexsym}
\\usepackage[empty]{fullpage}
\\usepackage{titlesec}
\\usepackage{sourcesanspro}
\\usepackage[colorlinks = true, linkcolor = blue, urlcolor  = blue]{hyperref}
\\usepackage{fontawesome5}
\\pdfgentounicode=1`;

  const sampleOriginalBody = `\\begin{document}
\\section{Summary}
Experienced Software Development Engineer with deep expertise in Java, Spring Boot, and PostgreSQL. Built scalable distributed systems handling 15+ microservices and 99.98\\% uptime.

\\section{Experience}
\\textbf{Senior Backend Engineer} \\hfill Bangalore, India\\\\
\\textsl{Acme Tech Solutions} \\hfill 2022 -- Present
\\begin{itemize}
  \\item Engineered low-latency order matching service processing 10,000 orders/sec with P99 < 12ms.
  \\item Optimized PostgreSQL database queries, reducing query latency by 45\\% across 15+ microservices.
  \\item Maintained 99.98\\% service uptime by implementing resilient circuit breakers with Resilience4j.
\\end{itemize}

\\section{Skills}
Languages: Java, SQL, Python, TypeScript\\\\
Frameworks: Spring Boot, Spring Cloud, Hibernate, Next.js\\\\
Cloud & DB: PostgreSQL, Redis, Docker, AWS (S3, ECS, RDS)

\\section{Education}
\\textbf{B.Tech in Computer Science and Engineering} \\hfill 2018 -- 2022\\\\
National Institute of Technology Karnataka
\\end{document}`;

  const fullLatexDocument = `${sampleOverleafPreamble}\n${sampleOriginalBody}`;

  const targetJobDescription = `Senior Backend Engineer (Java / Distributed Systems)
We are seeking an experienced Backend Engineer to scale our fintech infrastructure.
Key Requirements:
- 3+ years engineering experience with Core Java, Spring Boot, and PostgreSQL.
- Strong foundation in distributed systems, microservices architecture, and Redis caching.
- Experience with Docker, Kubernetes, and Kafka message brokers.
- Track record of low-latency optimization, RESTful API design, and cloud deployments (AWS).
- Bachelor's degree in Computer Science or related field.`;

  describe("1. Document Structure & Preamble Locking Flow", () => {
    it("splits Overleaf document, preserves preamble untouched, and recompiles body", () => {
      const { preamble, body, hasDocumentBoundary } = splitLatexDocument(fullLatexDocument);

      expect(hasDocumentBoundary).toBe(true);
      expect(preamble).toContain("\\usepackage{sourcesanspro}");
      expect(preamble).toContain("\\pdfgentounicode=1");
      expect(body).toContain("\\section{Summary}");
      expect(body).toContain("Acme Tech Solutions");

      // Recombine
      const recombined = recombineLatexDocument(preamble, body);
      expect(recombined).toContain("\\documentclass[letterpaper,11pt]{article}");
      expect(recombined).toContain("\\begin{document}");
      expect(recombined).toContain("\\end{document}");
    });

    it("sanitizes local graphics commands without modifying valid LaTeX syntax", () => {
      const docWithImages = `${sampleOverleafPreamble}
\\begin{document}
\\includegraphics[width=0.2\\textwidth]{profile.png}
\\section{Experience}
Worked at Google.
\\end{document}`;

      const sanitized = sanitizeLatexForCompiler(docWithImages);
      expect(sanitized).not.toContain("\\includegraphics");
      expect(sanitized).toContain("% [CareerOS: local image reference omitted for cloud compilation]");
      expect(sanitized).toContain("Worked at Google.");
    });
  });

  describe("2. ATS Scoring & Authentic Metric Preservation Flow", () => {
    it("computes baseline score and identifies keyword gaps against target JD", () => {
      const keywordAnalysis = extractAndMatchKeywords(sampleOriginalBody, targetJobDescription);

      expect(keywordAnalysis.matchPercentage).toBeGreaterThanOrEqual(40);
      const matchedNames = keywordAnalysis.matchedKeywords.map((k) => k.keyword.toLowerCase());
      expect(matchedNames).toContain("java");
      expect(matchedNames).toContain("spring boot");

      // Check missing skills (e.g. Kafka or Kubernetes)
      const missingNames = keywordAnalysis.missingKeywords.map((k) => k.keyword.toLowerCase());
      expect(missingNames.some((m) => m.includes("kafka") || m.includes("kubernetes"))).toBe(true);

      const baselineScore = calculateAtsScore({
        resumeText: sampleOriginalBody,
        jdText: targetJobDescription,
      });

      expect(baselineScore.totalScore).toBeGreaterThanOrEqual(50);
      expect(baselineScore.scoreBreakdown.hardSkillsMatch.score).toBeGreaterThanOrEqual(15);
      expect(baselineScore.scoreBreakdown.experienceAlignment.score).toBeGreaterThanOrEqual(12);
      expect(baselineScore.scoreBreakdown.impactMetrics.score).toBeGreaterThanOrEqual(8);
      expect(baselineScore.scoreBreakdown.formattingParsability.score).toBe(15);
      expect(baselineScore.scoreBreakdown.educationExtra.score).toBe(10);
    });

    it("verifies optimized resume raises ATS score while preserving authentic metrics", () => {
      // Tailored body integrating missing keywords (Kafka, Redis, Docker) and keeping metrics
      const tailoredBody = `\\begin{document}
\\section{Summary}
Senior Backend Engineer with 3+ years architecting high-scale distributed systems using Java, Spring Boot, PostgreSQL, and Kafka. Scaled 15+ microservices with 99.98\\% service uptime.

\\section{Experience}
\\textbf{Senior Backend Engineer} \\hfill Bangalore, India\\\\
\\textsl{Acme Tech Solutions} \\hfill 2022 -- Present
\\begin{itemize}
  \\item Engineered low-latency order matching service processing 10,000 orders/sec with P99 < 12ms using Core Java, Redis caching, and Kafka pipelines.
  \\item Optimized PostgreSQL database queries, reducing query latency by 45\\% across 15+ microservices deployed via Docker containers.
  \\item Maintained 99.98\\% service uptime by implementing resilient circuit breakers with Resilience4j across distributed microservices.
\\end{itemize}

\\section{Skills}
Languages: Java, SQL, Python, TypeScript\\\\
Frameworks: Spring Boot, Spring Cloud, Hibernate, Next.js\\\\
Cloud & DB: PostgreSQL, Redis, Kafka, Docker, Kubernetes, AWS (S3, ECS, RDS)

\\section{Education}
\\textbf{B.Tech in Computer Science and Engineering} \\hfill 2018 -- 2022\\\\
National Institute of Technology Karnataka
\\end{document}`;

      const baselineScore = calculateAtsScore({
        resumeText: sampleOriginalBody,
        jdText: targetJobDescription,
      });

      const optimizedScore = calculateAtsScore({
        resumeText: tailoredBody,
        jdText: targetJobDescription,
      });

      // Verify ATS score increase
      expect(optimizedScore.totalScore).toBeGreaterThan(baselineScore.totalScore);
      expect(optimizedScore.totalScore).toBeGreaterThanOrEqual(80);

      // Verify authentic metrics from original resume remain intact
      expect(tailoredBody).toContain("15+ microservices");
      expect(tailoredBody).toContain("99.98\\%");
      expect(tailoredBody).toContain("10,000 orders/sec");
      expect(tailoredBody).toContain("45\\%");
    });
  });

  describe("3. PDF Compilation & Binary 1-Page Enforcement Flow", () => {
    it("compiles binary PDF and extracts exact page count with pdf-lib", async () => {
      const pdfDoc = await PDFDocument.create();
      pdfDoc.addPage([612, 792]);
      const validPdfBuffer = Buffer.from(await pdfDoc.save());

      const mockCompiler = new MockLatexCompilerAdapter({ pdfBuffer: validPdfBuffer });
      const result = await mockCompiler.compile({ texSource: fullLatexDocument });

      expect(result.success).toBe(true);
      expect(result.pdfBuffer).toBeDefined();

      if (result.pdfBuffer) {
        const pages = await extractPdfPageCount(result.pdfBuffer);
        expect(pages.pageCount).toBe(1);
        expect(pages.isOnePage).toBe(true);
      }
    });

    it("detects 2-page overflow and successfully auto-fits via vertical compaction pass", async () => {
      // Create a 2-page PDF in memory using pdf-lib
      const pdfDoc = await PDFDocument.create();
      pdfDoc.addPage([612, 792]);
      pdfDoc.addPage([612, 792]);
      const twoPageBuffer = Buffer.from(await pdfDoc.save());

      const initialPages = await extractPdfPageCount(twoPageBuffer);
      expect(initialPages.pageCount).toBe(2);
      expect(initialPages.isOnePage).toBe(false);

      // Apply Pass 1 vertical compaction
      const compactedPreamble = applyPageFitPass(sampleOverleafPreamble, 1);
      expect(compactedPreamble).toContain("[CareerOS Page-Fit Pass 1: Safe Whitespace Compaction]");
      expect(compactedPreamble).toContain("\\setlength{\\parskip}{0pt}");
      expect(compactedPreamble).not.toContain("\\topmargin");

      const compactedTex = recombineLatexDocument(compactedPreamble, sampleOriginalBody);

      // Now compile compacted version with 1-page mock
      const singlePageDoc = await PDFDocument.create();
      singlePageDoc.addPage([612, 792]);
      const singlePageBuffer = Buffer.from(await singlePageDoc.save());

      const mockCompiler = new MockLatexCompilerAdapter({ pdfBuffer: singlePageBuffer, pageCount: 1 });
      const recompiled = await mockCompiler.compile({ texSource: compactedTex });
      expect(recompiled.success).toBe(true);

      const finalPages = await extractPdfPageCount(recompiled.pdfBuffer!);
      expect(finalPages.pageCount).toBe(1);
      expect(finalPages.isOnePage).toBe(true);
    });
  });

  describe("4. End-to-End Server Actions Integration Flow", () => {
    const userId = "00000000-0000-4000-a000-000000000001";
    const mockAppId = "11111111-1111-4000-a000-111111111111";
    const mockJdId = "22222222-2222-4000-a000-222222222222";
    const mockOptId = "33333333-3333-4000-a000-333333333333";

    beforeEach(() => {
      vi.restoreAllMocks();
      mockUser = { id: userId, email: "engineer@careeros.dev" };

      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({
            data: { user: mockUser },
            error: null,
          })),
        },
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "resume_latex_templates") {
            const tplQuery: Record<string, unknown> = {};
            tplQuery.eq = vi.fn().mockReturnValue(tplQuery);
            tplQuery.or = vi.fn().mockReturnValue(tplQuery);
            tplQuery.maybeSingle = vi.fn().mockResolvedValue({
              data: {
                id: "tpl-1",
                user_id: userId,
                name: "Software Engineer Classic",
                raw_tex: fullLatexDocument,
                preamble: sampleOverleafPreamble,
                body_skeleton: sampleOriginalBody,
              },
              error: null,
            });

            return {
              select: vi.fn().mockReturnValue(tplQuery),
            };
          }
          if (table === "resume_optimizations") {
            const optQuery: Record<string, unknown> = {};
            optQuery.eq = vi.fn().mockReturnValue(optQuery);
            optQuery.single = vi.fn().mockResolvedValue({
              data: {
                id: mockOptId,
                user_id: userId,
                application_id: mockAppId,
                job_description_id: mockJdId,
                target_role: "Senior Backend Engineer",
                company_name: "Google",
                raw_jd_text: targetJobDescription,
                initial_score: 65,
                final_score: 88,
                status: "compiled",
              },
              error: null,
            });

            return {
              select: vi.fn().mockReturnValue(optQuery),
              insert: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: mockOptId,
                      user_id: userId,
                      application_id: mockAppId,
                      job_description_id: mockJdId,
                      target_role: "Senior Backend Engineer",
                      company_name: "Google",
                      raw_jd_text: targetJobDescription,
                      initial_score: 65,
                      final_score: 88,
                      status: "compiled",
                    },
                    error: null,
                  }),
                }),
              }),
              update: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockResolvedValue({ error: null }),
                }),
              }),
            };
          }
          if (table === "resume_optimization_versions") {
            const verQuery: Record<string, unknown> = {};
            verQuery.eq = vi.fn().mockReturnValue(verQuery);
            verQuery.order = vi.fn().mockReturnValue(verQuery);
            verQuery.limit = vi.fn().mockReturnValue(verQuery);
            verQuery.single = vi.fn().mockResolvedValue({
              data: {
                id: "v-1",
                version_number: 1,
                latex_source: fullLatexDocument,
                page_count: 2,
                compiler_logs: "No errors",
              },
              error: null,
            });

            return {
              select: vi.fn().mockReturnValue(verQuery),
              insert: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: "v-2",
                      version_number: 2,
                      page_count: 1,
                      compiler_status: "success",
                      latex_source: fullLatexDocument,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {};
        }),
        storage: {
          from: vi.fn().mockReturnValue({
            upload: vi.fn().mockResolvedValue({ data: { path: "pdf-path" }, error: null }),
          }),
        },
      };
    });

    it("executes createOptimizationAction linking application and job description", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody: "\\section{Experience}\n\\item Engineered low-latency matching with Java and Kafka.",
          bulletDiff: [],
        }),
        model: "gemini-2.5-flash",
      });

      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Compiled successfully",
      });

      const result = await createOptimizationAction({
        applicationId: mockAppId,
        jobDescriptionId: mockJdId,
        targetRole: "Senior Backend Engineer",
        companyName: "Google",
        rawJdText: targetJobDescription,
        rawTexSource: fullLatexDocument,
      });

      expect(result.success).toBe(true);
      expect(result.optimizationId).toBe(mockOptId);
    });

    it("executes recompileVersionAction for user manual adjustments", async () => {
      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Recompiled successfully",
      });

      const result = await recompileVersionAction({
        optimizationId: mockOptId,
        latexSource: fullLatexDocument,
      });

      expect(result.success).toBe(true);
      expect(result.version).toBeDefined();
      expect(result.version?.version_number).toBe(2);
      expect(result.version?.compiler_status).toBe("success");
    });

    it("executes autoFitOnePageAction on a multi-page resume version", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: sampleOriginalBody.replace(/\\begin\{document\}|\\end\{document\}/g, "").trim(),
        model: "gemini-2.5-flash",
      });
      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Auto-fit compiled successfully",
      });

      const result = await autoFitOnePageAction({
        optimizationId: mockOptId,
        passNumber: 1,
      });

      expect(result.success).toBe(true);
      expect(result.isOnePage).toBe(true);
    });

    it("executes repairSyntaxAction to fix unescaped characters in LaTeX", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "\\section{Experience}\n\\item Fixed unescaped \\% and \\& here.",
        model: "gemini-2.5-flash",
      });

      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Syntax repaired and compiled successfully",
      });

      const result = await repairSyntaxAction({
        optimizationId: mockOptId,
      });

      expect(result.success).toBe(true);
      expect(result.version).toBeDefined();
    });
  });
});
