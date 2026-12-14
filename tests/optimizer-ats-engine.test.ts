import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  calculateAtsScore,
  detectUnconfirmedPlaceholders,
  extractMetricTokens,
  verifyMetricPreservation,
} from "@/features/optimizer/ats-scorer";
import {
  AtsOptimizerService,
  MAX_OPTIMIZER_PROMPT_LENGTH,
} from "@/features/optimizer/optimizer-service";
import { geminiOptimizerResponseSchema } from "@/features/optimizer/schema";
import { geminiService, aiRateLimiter } from "@/features/ai";
import type { SupabaseClient } from "@supabase/supabase-js";

describe("Batch 1 Remediation: ATS Scoring Integrity, AI Guardrails & Preamble Protection", () => {
  const sampleResumeText = `
Alex Morgan
Software Development Engineer
Summary: Results-driven backend engineer with 4 years building Java microservices and Spring Boot REST APIs.
Experience:
- Architected and deployed 15+ microservices using Java 17 and Spring Boot, serving 2M+ active accounts with 99.98% uptime.
- Engineered event-driven transaction ledger using Apache Kafka, reducing settlement latency from 450ms to 95ms.
- Optimized PostgreSQL queries and connection pools, decreasing average latency by 42%.
Technical Skills: Java, Spring Boot, Apache Kafka, PostgreSQL, Docker, AWS, Git
Education: Bachelor of Science in Computer Science, State University, 2022
`;

  const sampleJdText = `
Senior Software Engineer - Backend
Company: Acme Global
Requirements:
- 4+ years of professional backend software development in Java and Spring Boot.
- Deep expertise in event streaming using Apache Kafka and microservices architecture.
- Solid experience with PostgreSQL database optimization and high-concurrency systems.
- Familiarity with Redis caching and Kubernetes container orchestration.
- BS or MS degree in Computer Science.
`;

  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
  });

  // ─── TASK 1: REMOVE ARTIFICIAL ATS SCORE INFLATION ─────────────────────────
  describe("Task 1: Deterministic ATS Scoring & Anti-Inflation", () => {
    it("calculates identical scores for an unchanged resume before and after optimization", () => {
      const eval1 = calculateAtsScore({
        resumeText: sampleResumeText,
        jdText: sampleJdText,
      });

      const eval2 = calculateAtsScore({
        resumeText: sampleResumeText,
        jdText: sampleJdText,
        isAfterOptimization: true,
      });

      // Proof of zero artificial score inflation
      expect(eval1.totalScore).toBe(eval2.totalScore);
      expect(eval1.scoreBreakdown.hardSkillsMatch.score).toBe(eval2.scoreBreakdown.hardSkillsMatch.score);
      expect(eval1.scoreBreakdown.experienceAlignment.score).toBe(eval2.scoreBreakdown.experienceAlignment.score);
      expect(eval1.scoreBreakdown.impactMetrics.score).toBe(eval2.scoreBreakdown.impactMetrics.score);
      expect(eval1.scoreBreakdown.formattingParsability.score).toBe(eval2.scoreBreakdown.formattingParsability.score);
      expect(eval1.scoreBreakdown.educationExtra.score).toBe(eval2.scoreBreakdown.educationExtra.score);
    });

    it("gives zero artificial score increase if an optimization adds no relevant keywords", () => {
      const paraphrasedText = sampleResumeText.replace("Results-driven", "Impact-focused");

      const evalOriginal = calculateAtsScore({
        resumeText: sampleResumeText,
        jdText: sampleJdText,
      });

      const evalParaphrased = calculateAtsScore({
        resumeText: paraphrasedText,
        jdText: sampleJdText,
      });

      expect(evalParaphrased.scoreBreakdown.hardSkillsMatch.score).toBe(
        evalOriginal.scoreBreakdown.hardSkillsMatch.score
      );
      expect(evalParaphrased.totalScore).toBe(evalOriginal.totalScore);
    });

    it("genuinely increases score when missing JD keywords are authentically integrated into the resume", () => {
      // Adding missing JD keywords: Redis and Kubernetes
      const enrichedText = `${sampleResumeText}\nCloud & DB Additions: Redis distributed cache, Kubernetes clusters`;

      const evalOriginal = calculateAtsScore({
        resumeText: sampleResumeText,
        jdText: sampleJdText,
      });

      const evalEnriched = calculateAtsScore({
        resumeText: enrichedText,
        jdText: sampleJdText,
      });

      expect(evalEnriched.keywordAnalysis.matchedKeywords.length).toBeGreaterThan(
        evalOriginal.keywordAnalysis.matchedKeywords.length
      );
      expect(evalEnriched.scoreBreakdown.hardSkillsMatch.score).toBeGreaterThan(
        evalOriginal.scoreBreakdown.hardSkillsMatch.score
      );
      expect(evalEnriched.totalScore).toBeGreaterThan(evalOriginal.totalScore);
    });

    it("penalizes removal of factual content and metrics instead of rewarding it", () => {
      // Stripping metrics and core tech
      const degradedText = `
Alex Morgan
Software Engineer
Summary: Backend engineer.
Experience:
- Worked on services using Java.
- Worked on database queries.
`;

      const evalOriginal = calculateAtsScore({
        resumeText: sampleResumeText,
        jdText: sampleJdText,
      });

      const evalDegraded = calculateAtsScore({
        resumeText: degradedText,
        jdText: sampleJdText,
        originalResumeText: sampleResumeText,
      });

      expect(evalDegraded.totalScore).toBeLessThan(evalOriginal.totalScore);
      expect(evalDegraded.scoreBreakdown.impactMetrics.score).toBeLessThan(
        evalOriginal.scoreBreakdown.impactMetrics.score
      );
      expect(evalDegraded.skippedToAvoidFabrication.some((s) => s.includes("was not detected"))).toBe(true);
    });
  });

  // ─── TASK 2: PROTECT LATEX PREAMBLE DURING SYNTAX REPAIR ───────────────────
  describe("Task 2: Preamble Protection During Syntax Repair", () => {
    const originalPreamble = `\\documentclass[letterpaper,11pt]{article}
\\usepackage{sourcesanspro}
\\usepackage{fontawesome5}
\\pdfgentounicode=1
\\newcommand{\\customMacro}[1]{\\textbf{#1}}`;

    const brokenBody = `\\section{Experience}
\\item Built 15+ APIs with 99% uptime & 450ms latency.`;

    const fullBrokenTex = `${originalPreamble}\n\\begin{document}\n${brokenBody}\n\\end{document}`;

    it("verifies the preamble is never included in the repair prompt sent to Gemini", async () => {
      let capturedPrompt = "";
      vi.spyOn(geminiService, "generateContent").mockImplementationOnce(async (req) => {
        capturedPrompt = req.prompt;
        return {
          text: `\\section{Experience}\n\\item Built 15+ APIs with 99\\% uptime \\& 450ms latency.`,
          model: "gemini-2.5-flash",
        };
      });

      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await service.repairLatexSyntax(fullBrokenTex, "! LaTeX Error: unescaped & on line 2");

      expect(capturedPrompt).not.toContain(originalPreamble);
      expect(capturedPrompt).not.toContain("\\documentclass");
      expect(capturedPrompt).not.toContain("\\usepackage{sourcesanspro}");
      expect(capturedPrompt).toContain(brokenBody);
    });

    it("asserts that the original preamble remains byte-for-byte identical after repair", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: `\\section{Experience}\n\\item Built 15+ APIs with 99\\% uptime \\& 450ms latency.`,
        model: "gemini-2.5-flash",
      });

      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      const repaired = await service.repairLatexSyntax(fullBrokenTex, "! LaTeX Error: unescaped &");

      expect(repaired.startsWith(originalPreamble)).toBe(true);
      expect(repaired).toContain("\\newcommand{\\customMacro}[1]{\\textbf{#1}}");
      expect(repaired).toContain("\\begin{document}");
      expect(repaired).toContain("\\end{document}");
    });

    it("rejects syntax repair if Gemini attempts to return documentclass or usepackage in the body", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: `\\documentclass{report}\n\\usepackage{malicious}\n\\begin{document}Bad body\\end{document}`,
        model: "gemini-2.5-flash",
      });

      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await expect(
        service.repairLatexSyntax(fullBrokenTex, "! LaTeX Error")
      ).rejects.toThrow(/preamble commands inside the body/i);
    });

    it("rejects truncated or empty responses from Gemini", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "Too short",
        model: "gemini-2.5-flash",
      });

      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await expect(
        service.repairLatexSyntax(fullBrokenTex, "! LaTeX Error")
      ).rejects.toThrow(/empty or truncated body/i);
    });

    it("rejects documents without explicit document boundaries", async () => {
      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await expect(
        service.repairLatexSyntax("\\section{Just Body Without Begin Document}", "! Error")
      ).rejects.toThrow(/must contain explicit \\begin\{document\}/i);
    });

    it("rejects oversized documents exceeding prompt budget with a clear error instead of silently truncating", async () => {
      const hugeBody = "A".repeat(MAX_OPTIMIZER_PROMPT_LENGTH + 100);
      const hugeDoc = `${originalPreamble}\n\\begin{document}\n${hugeBody}\n\\end{document}`;

      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await expect(
        service.repairLatexSyntax(hugeDoc, "! Error")
      ).rejects.toThrow(/exceeds the maximum allowed prompt budget/i);
    });

    it("fails fast without calling Gemini when compiler logs report a missing preamble package (.sty/.cls)", async () => {
      const aiSpy = vi.spyOn(geminiService, "generateContent");
      const mockSupabase = {} as unknown as SupabaseClient;
      const service = new AtsOptimizerService(mockSupabase);

      await expect(
        service.repairLatexSyntax(
          fullBrokenTex,
          "error: document.tex:21: ! LaTeX Error: File `tikz.sty' not found."
        )
      ).rejects.toThrow(/Cannot auto-repair missing LaTeX package 'tikz\.sty'/);

      await expect(
        service.repairLatexSyntax(
          fullBrokenTex,
          "error: document.tex:24: Package tikz Error: I did not find the tikz library 'svg.path'."
        )
      ).rejects.toThrow(/Cannot auto-repair missing LaTeX package 'tikzlibrarysvg\.path\.code\.tex'/);

      expect(aiSpy).not.toHaveBeenCalled();
    });
  });

  // ─── TASK 3: VALIDATE GEMINI bulletDiff OUTPUT ─────────────────────────────
  describe("Task 3: Strict Schema Validation of Gemini Output", () => {
    it("accepts full valid Gemini response matching schema", () => {
      const validPayload = {
        optimizedBody: "\\section{Experience}\n\\item Optimized distributed orders.",
        bulletDiff: [
          {
            section: "Experience",
            original: "Engineered low-latency order matching.",
            proposed: "Engineered low-latency order matching using Java and Kafka.",
            reason: "Keyword alignment",
            metricsPreservedOrAdded: ["10,000 orders/sec"],
          },
        ],
        atsObservations: ["Clean alignment"],
      };

      const result = geminiOptimizerResponseSchema.safeParse(validPayload);
      expect(result.success).toBe(true);
    });

    it("accepts valid Gemini response with empty bulletDiff", () => {
      const validPayload = {
        optimizedBody: "\\section{Experience}\n\\item Preserved existing experience cleanly.",
        bulletDiff: [],
      };

      const result = geminiOptimizerResponseSchema.safeParse(validPayload);
      expect(result.success).toBe(true);
    });

    it("rejects Gemini response missing required fields (e.g. missing optimizedBody)", () => {
      const missingBodyPayload = {
        bulletDiff: [],
        atsObservations: ["Missing body"],
      };

      const result = geminiOptimizerResponseSchema.safeParse(missingBodyPayload);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.path.includes("optimizedBody"))).toBe(true);
      }
    });

    it("rejects Gemini response with incorrect bulletDiff item types", () => {
      const invalidTypesPayload = {
        optimizedBody: "\\section{Experience}\n\\item Valid body content here.",
        bulletDiff: [
          {
            section: "Experience",
            original: 12345, // invalid type; must be string
            proposed: "Valid string",
          },
        ],
      };

      const result = geminiOptimizerResponseSchema.safeParse(invalidTypesPayload);
      expect(result.success).toBe(false);
    });

    it("rejects Gemini response when optimizedBody is too short", () => {
      const shortBodyPayload = {
        optimizedBody: "Short",
        bulletDiff: [],
      };

      const result = geminiOptimizerResponseSchema.safeParse(shortBodyPayload);
      expect(result.success).toBe(false);
    });
  });

  // ─── TASK 4: PRESERVE FACTUAL CONTENT & PLACEHOLDER DETECTION ──────────────
  describe("Task 4: Metric Preservation & Placeholder Detection", () => {
    it("detects unconfirmed bracketed placeholders in resume text", () => {
      const textWithPlaceholders = "Engineered pipeline reducing latency by [X%] and saving [N] developer hours.";
      const detected = detectUnconfirmedPlaceholders(textWithPlaceholders);

      expect(detected).toContain("[X%]");
      expect(detected).toContain("[N]");
      expect(detected).toHaveLength(2);
    });

    it("extracts authentic metric tokens from resume text", () => {
      const text = "Architected 15+ microservices with 99.98% uptime, serving 2M+ accounts with P99 < 95ms.";
      const metrics = extractMetricTokens(text);

      expect(metrics).toContain("15+");
      expect(metrics).toContain("99.98%");
      expect(metrics).toContain("2m+");
      expect(metrics).toContain("95ms");
    });

    it("flags missing metrics when an optimized version drops original numbers", () => {
      const original = "Processed 10,000 orders/sec with 99.98% uptime across 15+ microservices.";
      const dropped = "Processed orders with high uptime across microservices.";

      const check = verifyMetricPreservation(original, dropped);

      expect(check.missingMetrics.length).toBeGreaterThanOrEqual(2);
      expect(check.missingMetrics).toContain("99.98%");
      expect(check.missingMetrics).toContain("15+");
    });

    it("penalizes impact score if resume contains unconfirmed bracketed placeholders", () => {
      const verifiedText = "Deployed 15+ microservices with 99.98% uptime handling 500K+ requests with 45ms latency and 42% speedup.";
      const placeholderText = "Deployed microservices with [X%] uptime handling [N] requests with [Yms] latency.";

      const evalVerified = calculateAtsScore({
        resumeText: verifiedText,
        jdText: sampleJdText,
      });

      const evalPlaceholder = calculateAtsScore({
        resumeText: placeholderText,
        jdText: sampleJdText,
      });

      expect(evalPlaceholder.unconfirmedPlaceholders?.length).toBeGreaterThan(0);
      expect(evalPlaceholder.scoreBreakdown.impactMetrics.score).toBeLessThan(
        evalVerified.scoreBreakdown.impactMetrics.score
      );
    });
  });
});
