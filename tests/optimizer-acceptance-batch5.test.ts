import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GeminiService } from "@/features/ai/gemini-service";
import { MAX_PROMPT_LENGTH } from "@/features/ai/schema";
import {
  calculateAtsScore,
  extractAndMatchKeywords,
  extractMetricTokens,
} from "@/features/optimizer/ats-scorer";
import { analyzeLatexDependencies } from "@/features/optimizer/dependency-analyzer";
import {
  validateLatexSourceForWorker,
  MockLatexCompilerAdapter,
  defaultLatexCompiler,
} from "@/features/optimizer/compiler-adapter";
import {
  findUnresolvedPlaceholders,
  validateNoUnresolvedPlaceholders,
} from "@/features/optimizer/placeholder-validator";
import { AtsOptimizerService } from "@/features/optimizer/optimizer-service";
import { LatexTemplateService } from "@/features/optimizer/template-service";
import {
  saveMasterTemplateAction,
  createOptimizationAction,
  recompileVersionAction,
  getSignedPdfUrlAction,
  linkOptimizationToApplicationAction,
} from "@/features/optimizer/actions";
import { geminiService, aiRateLimiter } from "@/features/ai";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createServer } = require("../docker/latex-worker/server");

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("Batch 5 Acceptance Audit: End-to-End Integrity, Boundaries & Fixed Defects", () => {
  const userId = "11111111-1111-4000-a000-000000000001";
  const ownedAppId = "22222222-2222-4000-a000-000000000002";
  const optId = "33333333-3333-4000-a000-000000000003";

  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
    mockUser = { id: userId, email: "candidate@careeros.dev" };
  });

  // ─── 1. SEED SYSTEM DEFAULT TEMPLATE COMPATIBILITY ────────────────────────
  describe("1. Seeded System Template (Migration 0015) & Worker Compatibility", () => {
    function loadSeedTemplateTex(): string {
      const sql = fs.readFileSync(
        path.resolve(process.cwd(), "supabase/migrations/0015_ats_resume_optimizer.sql"),
        "utf-8"
      );
      const match = sql.match(/\$TEX\$([\s\S]*?)\$TEX\$/);
      if (!match) {
        throw new Error("Could not extract $TEX$ seed template from Migration 0015");
      }
      return match[1];
    }

    it("passes analyzeLatexDependencies and validateLatexSourceForWorker cleanly despite \\input{glyphtounicode}", () => {
      const seedTex = loadSeedTemplateTex();
      expect(seedTex).toContain("\\input{glyphtounicode}");
      expect(seedTex).toContain("\\pdfgentounicode=1");

      const depAnalysis = analyzeLatexDependencies(seedTex);
      expect(depAnalysis.hasUnsafeDependencies).toBe(false);
      expect(depAnalysis.hasUnsupportedDependencies).toBe(false);
      expect(depAnalysis.hasMissingDependencies).toBe(false);

      const workerPreflight = validateLatexSourceForWorker(seedTex);
      expect(workerPreflight.valid).toBe(true);
    });

    it("pre-seeds docker/latex-worker/seed.tex with tikz and standard Overleaf resume packages", () => {
      const workerSeedTex = fs.readFileSync(
        path.resolve(process.cwd(), "docker/latex-worker/seed.tex"),
        "utf-8"
      );
      expect(workerSeedTex).toContain("\\usepackage{tikz}");
      expect(workerSeedTex).toContain("svg.path");
      expect(workerSeedTex).toContain("\\begin{tikzpicture}");
      expect(workerSeedTex).toContain("\\usepackage{tcolorbox}");
      expect(workerSeedTex).toContain("\\usepackage{etoolbox}");
      const workerPreflight = validateLatexSourceForWorker(workerSeedTex, [
        {
          path: "seed.png",
          mimeType: "image/png",
          contentBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        },
      ]);
      expect(workerPreflight.valid).toBe(true);
    });

    it("pre-seeds Computer Modern optical sizes and math metrics/PFBs independently of lmodern", () => {
      const cmSeedTex = fs.readFileSync(
        path.resolve(process.cwd(), "docker/latex-worker/seed-cm-fonts.tex"),
        "utf-8"
      );
      const seedRunnerJs = fs.readFileSync(
        path.resolve(process.cwd(), "docker/latex-worker/seed-runner.js"),
        "utf-8"
      );
      const dockerfile = fs.readFileSync(
        path.resolve(process.cwd(), "docker/latex-worker/Dockerfile"),
        "utf-8"
      );

      // Must keep Computer Modern active (not overridden by lmodern or sourcesanspro)
      expect(cmSeedTex).not.toContain("\\usepackage{lmodern}");
      expect(cmSeedTex).not.toContain("\\usepackage{sourcesanspro}");
      expect(cmSeedTex).toContain("\\footnotesize");
      expect(cmSeedTex).toContain("\\fontsize{9}{11}\\selectfont");
      expect(cmSeedTex).toContain("\\underline{");
      expect(validateLatexSourceForWorker(cmSeedTex).valid).toBe(true);

      // Seed runner must compile pure CM (10pt/11pt/12pt + extarticle + sourcesans+CM math + T1 CM)
      expect(seedRunnerJs).toContain("seed-cm-fonts.tex");
      expect(seedRunnerJs).toContain("seed-sourcesans-cm.tex");
      expect(seedRunnerJs).toContain("seed-cm-t1.tex");
      expect(dockerfile).toContain("seed-cm-fonts.tex");
    });

    it("isolated worker /compile neutralizes pdfTeX glyphtounicode commands safely in tempDir only", async () => {
      const seedTex = loadSeedTemplateTex();
      const server: http.Server = createServer({
        secret: "acceptance-test-secret-key",
        customRunner: "node",
      });

      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address() as { port: number };

      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}/compile`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Compiler-Secret": "acceptance-test-secret-key",
          },
          body: JSON.stringify({
            texSource: seedTex,
            compiler: "tectonic",
          }),
        });

        // Preflight must NOT return 400 (Unsupported multi-file dependency); reaches compiler runner (422 with node mock)
        expect(res.status).toBe(422);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("still rejects actual multi-file Overleaf inclusions (\\input{sections/experience.tex})", async () => {
      const multiFileTex = `\\documentclass{article}
\\begin{document}
\\input{sections/experience.tex}
\\end{document}`;

      const dep = analyzeLatexDependencies(multiFileTex);
      expect(dep.hasUnsupportedDependencies).toBe(true);

      const saveRes = await saveMasterTemplateAction({
        name: "Modular CV",
        raw_tex: multiFileTex,
        category: "software_engineering",
      });
      expect(saveRes.success).toBe(false);
      expect(saveRes.error).toContain("Modular multi-file LaTeX dependency");
    });
  });

  // ─── 2. EXPANDED PROMPT BUDGET FOR OPTIMIZER ──────────────────────────────
  describe("2. GeminiService Expanded Prompt Budget", () => {
    it("keeps default 10,000 char ceiling when maxPromptLength is omitted", async () => {
      const mockClient = {
        models: { generateContent: vi.fn() },
      } as unknown as import("@google/genai").GoogleGenAI;
      const service = new GeminiService({ apiKey: "mock-key", client: mockClient });

      await expect(
        service.generateContent({
          prompt: "X".repeat(MAX_PROMPT_LENGTH + 500),
        })
      ).rejects.toMatchObject({
        code: "INVALID_REQUEST",
        status: 400,
      });
    });

    it("supports realistic 18,000-char Overleaf resume + JD prompt when optimizer supplies maxPromptLength", async () => {
      const mockGenerate = vi.fn().mockResolvedValue({
        text: "Response OK",
        candidates: [{ finishReason: "STOP" }],
      });
      const mockClient = {
        models: { generateContent: mockGenerate },
      } as unknown as import("@google/genai").GoogleGenAI;

      const service = new GeminiService({ apiKey: "mock-key", client: mockClient });
      const res = await service.generateContent({
        prompt: "A".repeat(18_000),
        maxPromptLength: 35_000,
      });

      expect(res.text).toBe("Response OK");
      expect(mockGenerate).toHaveBeenCalledTimes(1);
    });
  });

  // ─── 3. ATS SCORING & REPORT INTEGRITY ────────────────────────────────────
  describe("3. ATS Scoring Determinism, LaTeX Metrics & Keyword Integrity", () => {
    it("extracts and scores LaTeX-escaped percentages (99.98\\%, 42\\%) accurately", () => {
      const latexResume = `
\\section{Experience}
\\resumeItem{Architected 15+ microservices delivering 99.98\\% uptime and cutting p99 latency from 450ms to 95ms.}
\\resumeItem{Optimized PostgreSQL indexing, reducing query latency by 42\\% across 2M+ accounts.}
\\resumeItem{Handled 500K+ requests with C++ and Java.}`;

      const tokens = extractMetricTokens(latexResume);
      expect(tokens).toContain("15+");
      expect(tokens).toContain("99.98%");
      expect(tokens).toContain("450ms");
      expect(tokens).toContain("95ms");
      expect(tokens).toContain("42%");
      expect(tokens).toContain("2m+");
      expect(tokens).toContain("500k+");

      const scoreEval = calculateAtsScore({
        resumeText: latexResume,
        jdText: "Looking for Java and C++ backend engineer.",
      });
      expect(scoreEval.scoreBreakdown.impactMetrics.score).toBe(15);
      expect(
        scoreEval.scoreBreakdown.hardSkillsMatch.maxScore +
          scoreEval.scoreBreakdown.experienceAlignment.maxScore +
          scoreEval.scoreBreakdown.impactMetrics.maxScore +
          scoreEval.scoreBreakdown.formattingParsability.maxScore +
          scoreEval.scoreBreakdown.educationExtra.maxScore
      ).toBe(100);
    });

    it("matches special symbol skills like C++ accurately", () => {
      const kw = extractAndMatchKeywords(
        "Built low-latency trading engines in C++ and Java.",
        "Requirements: C++, Java, Kafka"
      );
      const matched = kw.matchedKeywords.map((k) => k.keyword);
      expect(matched).toContain("C++");
      expect(matched).toContain("Java");
      expect(kw.missingKeywords.map((k) => k.keyword)).toContain("Apache Kafka");
    });

    it("records only genuinely added keywords on keyword_analysis and preserves skipped notices", async () => {
      let insertedOptPayload: Record<string, unknown> | null = null;
      const fakeSupabase = {
        from: vi.fn((table: string) => {
          if (table === "resume_optimizations") {
            return {
              insert: vi.fn((payload: Record<string, unknown>) => {
                insertedOptPayload = payload;
                return {
                  select: vi.fn(() => ({
                    single: vi.fn(async () => ({
                      data: { id: optId, ...payload },
                      error: null,
                    })),
                  })),
                };
              }),
              update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
            };
          }
          if (table === "resume_optimization_versions") {
            return {
              insert: vi.fn((payload: Record<string, unknown>) => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: { id: "v-1", ...payload },
                    error: null,
                  })),
                })),
              })),
            };
          }
          return {};
        }),
        storage: {
          from: vi.fn(() => ({
            upload: vi.fn(async () => ({ error: null })),
          })),
        },
      } as unknown as SupabaseClient;

      // Baseline has Java only; JD asks for Java, Redis, Kubernetes.
      // Mock AI adds Redis genuinely, omits Kubernetes (missing/skipped).
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody:
            "\\section{Experience}\n\\resumeItem{Built Java APIs backed by Redis caching serving 100K+ users with 99.9\\% uptime.}",
          bulletDiff: [
            {
              section: "Experience",
              original: "Built Java APIs.",
              proposed: "Built Java APIs backed by Redis caching serving 100K+ users with 99.9% uptime.",
              reason: "Added Redis detail",
              metricsPreservedOrAdded: ["100K+ users"],
            },
          ],
          atsObservations: ["Added Redis"],
        }),
        model: "gemini-2.5-flash",
      });

      const service = new AtsOptimizerService(
        fakeSupabase,
        new MockLatexCompilerAdapter({ pageCount: 1, success: true })
      );

      await service.runOptimization(userId, {
        companyName: "Stripe",
        targetRole: "Backend Engineer",
        rawJdText: "Requires Java, Redis caching, and Kubernetes orchestration.",
        rawTexSource: `\\documentclass{article}
\\begin{document}
\\section{Experience}
\\resumeItem{Built Java APIs serving 100K+ users with 99.9\\% uptime.}
\\end{document}`,
      });

      const ka = (insertedOptPayload as { keyword_analysis?: Record<string, unknown> } | null)
        ?.keyword_analysis;
      expect(ka).toBeDefined();
      expect(ka?.addedKeywords).toContain("REDIS");
      expect(ka?.addedKeywords).not.toContain("Kubernetes");
      expect(
        (ka?.missingKeywords as Array<{ keyword: string }>).map((k) => k.keyword)
      ).toContain("Kubernetes");
    });
  });

  // ─── 4. PLACEHOLDER VALIDATOR BOUNDARY PRECISION ──────────────────────────
  describe("4. Placeholder Validator Precision on Legitimate Bracketed Content", () => {
    it("does NOT falsely block bracketed technical terms, citations, array indexing, or line spacing", () => {
      const legitResumeTex = `\\documentclass[letterpaper,11pt]{article}
\\begin{document}
\\section[Experience]{Software Engineering Experience}
\\begin{itemize}
  \\item Implemented dynamic programming cache dp[0] and dp[n] alongside [C++] and [React] modules.
  \\item Handled HTTP [200] and [429] responses \\[4pt]
  \\includegraphics[width=0.2\\textwidth]{assets/photo.png}
\\end{itemize}
\\[ x[0] + y[1] = z \\]
\\end{document}`;

      const matches = findUnresolvedPlaceholders(legitResumeTex);
      expect(matches).toEqual([]);
      expect(validateNoUnresolvedPlaceholders(legitResumeTex).valid).toBe(true);
    });

    it("detects [X%], [N], [Yms], [30%?], [Company Name], [insert number]", () => {
      const invalidTex = `\\begin{document}
Reduced latency by [X%] saving [N] hours with [Yms] SLA at [Company Name].
Improved accuracy [30%?] via [insert number] nodes.
\\end{document}`;
      const matches = findUnresolvedPlaceholders(invalidTex).map((m) => m.placeholder);
      expect(matches).toContain("[X%]");
      expect(matches).toContain("[N]");
      expect(matches).toContain("[Yms]");
      expect(matches).toContain("[Company Name]");
      expect(matches).toContain("[30%?]");
      expect(matches).toContain("[insert number]");
    });
  });

  // ─── 5. IMAGE ASSET FORWARDING & RECOMPILATION BOUNDARY ──────────────────
  describe("5. Local Image Asset Forwarding Across Actions & Compiler", () => {
    const validPngBase64 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
    ]).toString("base64");

    it("forwards resources through createOptimizationAction and recompileVersionAction", async () => {
      let capturedResourcesCount = 0;

      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn((table: string) => {
          if (table === "resume_optimizations") {
            return {
              insert: vi.fn((payload: Record<string, unknown>) => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: { id: optId, ...payload }, error: null })),
                })),
              })),
              select: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    single: vi.fn(async () => ({ data: { id: optId, user_id: userId }, error: null })),
                  })),
                })),
              })),
              update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
            };
          }
          if (table === "resume_optimization_versions") {
            return {
              select: vi.fn(() => ({
                eq: vi.fn(() => ({
                  eq: vi.fn(() => ({
                    order: vi.fn(() => ({
                      limit: vi.fn(async () => ({ data: [{ version_number: 1 }], error: null })),
                    })),
                  })),
                })),
              })),
              insert: vi.fn((payload: Record<string, unknown>) => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({ data: { id: "v-next", ...payload }, error: null })),
                })),
              })),
            };
          }
          return {};
        }),
        storage: {
          from: vi.fn(() => ({
            upload: vi.fn(async () => ({ error: null })),
          })),
        },
      };

      const texWithImg = `\\documentclass{article}
\\begin{document}
\\includegraphics[width=1in]{assets/photo.png}
\\section{Experience}
\\resumeItem{Built scalable Java APIs.}
\\end{document}`;

      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody:
            "\\includegraphics[width=1in]{assets/photo.png}\n\\section{Experience}\n\\resumeItem{Built scalable Java microservices.}",
          bulletDiff: [],
        }),
        model: "gemini-2.5-flash",
      });

      const compileSpy = vi
        .spyOn(defaultLatexCompiler, "compile")
        .mockImplementation(async (opts) => {
          capturedResourcesCount = opts.resources?.length || 0;
          return {
            success: true,
            pdfBuffer: Buffer.from("%PDF-1.5 test"),
            pageCount: 1,
            isOnePage: true,
            logs: "Compiled with assets OK",
          };
        });

      const optRes = await createOptimizationAction({
        companyName: "Stripe",
        targetRole: "Backend Engineer",
        rawJdText: "Looking for Java backend engineer with microservices experience.",
        rawTexSource: texWithImg,
        resources: [
          { path: "assets/photo.png", contentBase64: validPngBase64, mimeType: "image/png" },
        ],
      });

      expect(optRes.success).toBe(true);
      expect(capturedResourcesCount).toBe(1);

      const recompileRes = await recompileVersionAction({
        optimizationId: optId,
        latexSource: texWithImg,
        resources: [
          { path: "assets/photo.png", contentBase64: validPngBase64, mimeType: "image/png" },
        ],
      });

      expect(recompileRes.success).toBe(true);
      expect(compileSpy).toHaveBeenCalledTimes(2);
    });
  });

  // ─── 6. JOB TRACKER LINKING, TEMPLATE DEFAULT & DOWNLOAD GATES ─────────────
  describe("6. Job Tracker Linking, Template Defaulting & Download Security Gates", () => {
    it("verifies ownership when linking an optimization to a Job Tracker application", async () => {
      let updatedAppId: string | null | undefined;
      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn((table: string) => {
          if (table === "job_applications") {
            return {
              select: vi.fn(() => ({
                eq: vi.fn((_col: string, val: string) => ({
                  eq: vi.fn(() => ({
                    maybeSingle: vi.fn(async () => ({
                      data: val === ownedAppId ? { id: ownedAppId } : null,
                      error: null,
                    })),
                  })),
                })),
              })),
            };
          }
          if (table === "resume_optimizations") {
            return {
              update: vi.fn((payload: { application_id: string | null }) => {
                updatedAppId = payload.application_id;
                return {
                  eq: vi.fn(() => ({
                    eq: vi.fn(async () => ({ error: null })),
                  })),
                };
              }),
            };
          }
          return {};
        }),
      };

      // Foreign application must be rejected
      const badLink = await linkOptimizationToApplicationAction({
        optimizationId: optId,
        applicationId: "99999999-9999-4000-a000-999999999999",
      });
      expect(badLink.success).toBe(false);
      expect(badLink.error).toContain("not found or access denied");

      // Owned application links cleanly
      const goodLink = await linkOptimizationToApplicationAction({
        optimizationId: optId,
        applicationId: ownedAppId,
      });
      expect(goodLink.success).toBe(true);
      expect(updatedAppId).toBe(ownedAppId);
    });

    it("rejects syntax_error and pending versions in getSignedPdfUrlAction", async () => {
      let currentStatus = "syntax_error";
      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: {
                    compiler_status: currentStatus,
                    latex_source: "\\documentclass{article}\\begin{document}Test\\end{document}",
                  },
                  error: null,
                })),
              })),
            })),
          })),
        })),
      };

      const errRes = await getSignedPdfUrlAction(`${userId}/optimized-resumes/${optId}/v2.pdf`);
      expect(errRes.success).toBe(false);
      expect(errRes.error).toContain("compilation failed");

      currentStatus = "pending";
      const pendRes = await getSignedPdfUrlAction(`${userId}/optimized-resumes/${optId}/v3.pdf`);
      expect(pendRes.success).toBe(false);
      expect(pendRes.error).toContain("compilation failed");
    });

    it("clears custom defaults cleanly when reverting to system default template", async () => {
      let clearedUserDefaults = false;
      const fakeSb = {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              or: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: {
                    id: "00000000-0000-0000-0000-000000000001",
                    user_id: null,
                    name: "Software Engineer Classic (Overleaf)",
                    category: "software_engineering",
                    raw_tex: "\\documentclass{article}\\begin{document}Hi\\end{document}",
                    preamble: "\\documentclass{article}",
                    body_skeleton: "Hi",
                    is_default: true,
                    is_system: true,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                })),
              })),
            })),
          })),
          update: vi.fn(() => ({
            eq: vi.fn(async () => {
              clearedUserDefaults = true;
              return { error: null };
            }),
          })),
        })),
      } as unknown as SupabaseClient;

      const tplService = new LatexTemplateService(fakeSb);
      const ok = await tplService.setDefaultTemplate(userId, "00000000-0000-0000-0000-000000000001");
      expect(ok).toBe(true);
      expect(clearedUserDefaults).toBe(true);
    });
  });
});
