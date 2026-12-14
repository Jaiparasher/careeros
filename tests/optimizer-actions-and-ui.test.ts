import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createOptimizationAction,
  recompileVersionAction,
  autoFitOnePageAction,
  repairSyntaxAction,
  getSignedPdfUrlAction,
  saveMasterTemplateAction,
  setDefaultTemplateAction,
} from "@/features/optimizer/actions";
import { defaultLatexCompiler } from "@/features/optimizer/compiler-adapter";
import { geminiService, aiRateLimiter } from "@/features/ai";

let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("Batch 4: ATS Resume Optimizer — Server Actions & Workspace Logic", () => {
  const userId = "123e4567-e89b-12d3-a456-426614174000";

  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
    mockUser = { id: userId, email: "alex@example.com" };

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
              name: "Overleaf SDE",
              raw_tex: "\\documentclass{article}\\begin{document}Alex\\end{document}",
              preamble: "\\documentclass{article}",
              body_skeleton: "Alex",
            },
            error: null,
          });

          return {
            select: vi.fn().mockReturnValue(tplQuery),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
            }),
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: "tpl-new",
                    name: "Overleaf SDE",
                    is_default: true,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "resume_optimizations") {
          return {
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: "opt-1",
                    user_id: userId,
                    target_role: "SDE",
                    company_name: "Amazon",
                    status: "optimizing",
                  },
                  error: null,
                }),
              }),
            }),
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { id: "opt-1", user_id: userId },
                    error: null,
                  }),
                }),
              }),
            }),
            update: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }
        if (table === "resume_optimization_versions") {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  order: vi.fn().mockReturnValue({
                    limit: vi.fn().mockReturnValue({
                      single: vi.fn().mockResolvedValue({
                        data: {
                          id: "v-1",
                          version_number: 1,
                          latex_source:
                            "\\documentclass{article}\\begin{document}\\section{Experience}\\resumeItem{Software engineer building scalable systems.}\\end{document}",
                          compiler_logs: "No errors",
                        },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({
                  data: {
                    id: "v-2",
                    version_number: 2,
                    page_count: 1,
                    compiler_status: "success",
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
          upload: vi.fn().mockResolvedValue({ error: null }),
          createSignedUrl: vi.fn().mockResolvedValue({
            data: { signedUrl: "https://storage.supabase.co/signed/resume.pdf" },
            error: null,
          }),
        }),
      },
    };
  });

  // ─── 1. CREATE OPTIMIZATION ACTION ─────────────────────────────────────────
  describe("1. createOptimizationAction", () => {
    it("returns error on invalid schema input", async () => {
      const result = await createOptimizationAction({
        targetRole: "",
        companyName: "",
        rawJdText: "short",
      });
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });

    it("requires authenticated session", async () => {
      mockUser = null;
      const result = await createOptimizationAction({
        targetRole: "Backend Engineer",
        companyName: "Google",
        rawJdText: "We need an engineer with 4+ years Java experience.",
      });
      expect(result.success).toBe(false);
      expect(result.error).toContain("Authentication required");
    });

    it("runs optimization and returns optimizationId and version", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: JSON.stringify({
          optimizedBody: "\\section{Experience}\n\\resumeItem{Built cloud APIs.}",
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
        targetRole: "Backend Engineer",
        companyName: "Google",
        rawJdText: "We need an engineer with 4+ years Java experience.",
        rawTexSource: "\\documentclass{article}\\begin{document}Hello\\end{document}",
      });

      expect(result.success).toBe(true);
      expect(result.optimizationId).toBe("opt-1");
    });
  });

  // ─── 2. RECOMPILE VERSION ACTION ───────────────────────────────────────────
  describe("2. recompileVersionAction", () => {
    it("recompiles modified LaTeX code and stores new version record", async () => {
      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Recompile OK",
      });

      const result = await recompileVersionAction({
        optimizationId: "opt-1",
        latexSource: "\\documentclass{article}\\begin{document}Edited Body\\end{document}",
      });

      expect(result.success).toBe(true);
      expect(result.pageCount).toBe(1);
      expect(result.isOnePage).toBe(true);
    });
  });

  // ─── 3. AUTO-FIT ONE-PAGE ACTION ───────────────────────────────────────────
  describe("3. autoFitOnePageAction", () => {
    it("applies page-fit pass and triggers recompilation", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "\\section{Experience}\n\\resumeItem{Software engineer building scalable systems.}",
        model: "gemini-2.5-flash",
      });
      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Auto-fit compile OK",
      });

      const result = await autoFitOnePageAction({
        optimizationId: "opt-1",
        passNumber: 1,
      });

      expect(result.success).toBe(true);
      expect(result.isOnePage).toBe(true);
    });

    it("automatically selects next pass when passNumber is omitted", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "\\section{Experience}\n\\resumeItem{Software engineer building scalable systems.}",
        model: "gemini-2.5-flash",
      });
      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Auto-fit compile OK",
      });

      const result = await autoFitOnePageAction({
        optimizationId: "opt-1",
      });

      expect(result.success).toBe(true);
      expect(result.isOnePage).toBe(true);
    });
  });

  // ─── 4. REPAIR SYNTAX ACTION ───────────────────────────────────────────────
  describe("4. repairSyntaxAction", () => {
    it("calls Gemini syntax repair and recompiles corrected code", async () => {
      vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
        text: "\\section{Experience}\n\\resumeItem{Fixed unescaped \\% and \\& here.}",
        model: "gemini-2.5-flash",
      });

      vi.spyOn(defaultLatexCompiler, "compile").mockResolvedValueOnce({
        success: true,
        pdfBuffer: Buffer.from("%PDF-1.5 test"),
        pageCount: 1,
        isOnePage: true,
        logs: "Repaired compile OK",
      });

      const result = await repairSyntaxAction({
        optimizationId: "opt-1",
      });

      expect(result.success).toBe(true);
      expect(geminiService.generateContent).toHaveBeenCalledTimes(1);
    });
  });

  // ─── 5. SIGNED PDF URL ACTION ──────────────────────────────────────────────
  describe("5. getSignedPdfUrlAction", () => {
    it("blocks access if storage path does not belong to user ID", async () => {
      const result = await getSignedPdfUrlAction("other-user-uuid/optimized-resumes/v1.pdf");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Access denied");
    });

    it("returns signed URL for user-owned storage path", async () => {
      const result = await getSignedPdfUrlAction(`${userId}/optimized-resumes/opt-1/v1.pdf`);
      expect(result.success).toBe(true);
      expect(result.signedUrl).toContain("https://storage.supabase.co");
    });
  });

  // ─── 6. TEMPLATE ACTIONS ───────────────────────────────────────────────────
  describe("6. Master Template Actions", () => {
    it("saves custom template via saveMasterTemplateAction", async () => {
      const result = await saveMasterTemplateAction({
        name: "My Overleaf SDE",
        raw_tex: "\\documentclass{article}\\begin{document}Alex\\end{document}",
        is_default: true,
        category: "software_engineering",
      });
      expect(result.success).toBe(true);
      expect(result.template?.name).toBe("Overleaf SDE");
    });

    it("sets default template via setDefaultTemplateAction", async () => {
      const result = await setDefaultTemplateAction("tpl-1");
      expect(result.success).toBe(true);
    });
  });
});
