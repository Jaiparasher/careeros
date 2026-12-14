import { describe, expect, it, vi, beforeEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  splitLatexDocument,
  recombineLatexDocument,
  sanitizePostgresText,
} from "@/features/optimizer/latex-utils";
import {
  extractEditableLatexSlots,
  applySlotUpdatesToSkeleton,
  sanitizeSlotTextForLatex,
} from "@/features/optimizer/latex-slots";
import { AtsOptimizerService } from "@/features/optimizer/optimizer-service";
import {
  MockLatexCompilerAdapter,
  sanitizeCompilerLogs,
} from "@/features/optimizer/compiler-adapter";
import { geminiService, aiRateLimiter } from "@/features/ai";

describe("Deterministic LaTeX Slot Locking & Code Immutability", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    aiRateLimiter.reset();
  });

  it("splitLatexDocument ignores commented \\begin{document} and \\end{document} lines", () => {
    const tex = `% Usage: put content between \\begin{document} and \\end{document}
\\documentclass[11pt]{article}
\\usepackage{tikz}
\\begin{document}
% Section marker % \\end{document}
\\section{Experience}
Built distributed Java services.
\\end{document}`;

    const split = splitLatexDocument(tex);
    expect(split.hasDocumentBoundary).toBe(true);
    expect(split.preamble).toContain("\\usepackage{tikz}");
    expect(split.body).toContain("\\section{Experience}");
    expect(split.body).toContain("Built distributed Java services.");

    const recombined = recombineLatexDocument(split.preamble, split.body);
    expect(recombined.lastIndexOf("\\begin{document}")).toBeGreaterThan(
      recombined.indexOf("\\usepackage{tikz}")
    );
    expect(recombined.lastIndexOf("\\end{document}")).toBeGreaterThan(
      recombined.indexOf("Built distributed Java services.")
    );
  });

  it("extracts prose slots while locking TikZ, macros, comments, dates, URLs, and braces byte-for-byte", () => {
    const complexBody = `%-----------EXPERIENCE-----------
\\section{Experience}
\\begin{tikzpicture}[remember picture]
  \\fill svg {M 0 0 L 10 0 L 10 10 Z};
  \\node at (0,0) {Accent};
\\end{tikzpicture}
\\resumeSubheading{Acme Corp}{Remote}{Backend Engineer}{Jan 2022 -- Present}
\\resumeItemListStart
  \\resumeItem{Built \\textbf{REST APIs} serving 50K+ users with 99.9\\% uptime.}
\\resumeItemListEnd
\\textbf{Skills}{: Java, Python, SQL}
\\href{https://github.com/candidate/repo}{github.com/candidate/repo}`;

    const { skeleton, slots } = extractEditableLatexSlots(complexBody);

    // Skeleton must preserve TikZ, comments, section headings, subheading dates, URLs, and macro braces verbatim
    expect(skeleton).toContain("%-----------EXPERIENCE-----------");
    expect(skeleton).toContain("\\begin{tikzpicture}[remember picture]");
    expect(skeleton).toContain("\\fill svg {M 0 0 L 10 0 L 10 10 Z};");
    expect(skeleton).toContain("\\section{Experience}");
    expect(skeleton).toContain("Jan 2022 -- Present");
    expect(skeleton).toContain("\\href{https://github.com/candidate/repo}");
    expect(skeleton).toContain("github.com/candidate/repo");

    // Reconstructing with no updates must yield exact byte-for-byte original body
    expect(applySlotUpdatesToSkeleton(skeleton, slots, [])).toBe(complexBody);

    // Must extract the skills list and bullet text runs as editable slots
    const joinedSlots = slots.map((s) => s.originalText).join(" | ");
    expect(joinedSlots).toContain("Java, Python, SQL");
    expect(joinedSlots).toContain("serving 50K+ users with 99.9\\% uptime.");
  });

  it("blocks AI code injection, dropped metrics, wild expansion, and auto-escapes special TeX symbols in slots", () => {
    const origBullet = "Built payment services serving 50K+ users with 99.9\\% uptime.";

    // Attempting to inject LaTeX commands/braces falls back to original text
    expect(
      sanitizeSlotTextForLatex(
        "Engineered \\textbf{microservices} {hack} \\end{document}",
        origBullet
      )
    ).toBe(origBullet);

    // Dropping original metric falls back to original text
    expect(
      sanitizeSlotTextForLatex(
        "Engineered scalable payment services with high uptime.",
        origBullet
      )
    ).toBe(origBullet);

    // Wildly expanding bullet length beyond strict lock falls back cleanly
    expect(
      sanitizeSlotTextForLatex(
        "Engineered distributed cloud-native microservices serving 50K+ users with 99.9\\% uptime across multiple regions worldwide.",
        origBullet
      )
    ).toBe(origBullet);

    // Valid keyword swap with raw & and % is safely TeX-escaped without breaking syntax
    const validSwap = sanitizeSlotTextForLatex(
      "Engineered Java & Spring Boot payment APIs for 50K+ users with 99.9% uptime.",
      origBullet
    );
    expect(validSwap).toBe(
      "Engineered Java \\& Spring Boot payment APIs for 50K+ users with 99.9\\% uptime."
    );
  });

  it("runs AtsOptimizerService.runOptimization in slot-locked mode preserving TikZ and macros untouched", async () => {
    const rawTex = `% Template preamble comment mentioning \\begin{document}
\\documentclass[11pt]{article}
\\usepackage{tikz}
\\usetikzlibrary{svg.path}
\\begin{document}
\\section{Experience}
\\begin{tikzpicture}\\fill svg {M 0 0 L 4 0 Z};\\end{tikzpicture}
\\resumeItem{Built Java services serving 50K+ users with 99.9\\% uptime.}
\\textbf{Skills}{: Java, SQL}
\\end{document}`;

    let insertedVersionTex = "";
    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "resume_optimizations") {
          return {
            insert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn(async () => ({
                  data: {
                    id: "opt-slot-1",
                    user_id: "user-slot-1",
                    target_role: "Java Backend Engineer",
                    company_name: "Acme",
                    raw_jd_text: "Requires Java, Spring Boot, Microservices, PostgreSQL.",
                    status: "optimizing",
                  },
                  error: null,
                })),
              })),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(async () => ({ error: null })),
            })),
          };
        }
        if (table === "resume_optimization_versions") {
          return {
            insert: vi.fn((payload: { latex_source: string }) => {
              insertedVersionTex = payload.latex_source;
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: {
                      id: "ver-slot-1",
                      version_number: 1,
                      latex_source: payload.latex_source,
                      compiler_status: "success",
                      page_count: 1,
                    },
                    error: null,
                  })),
                })),
              };
            }),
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

    const { body } = splitLatexDocument(rawTex);
    const { slots } = extractEditableLatexSlots(body);
    const bulletSlot = slots.find((s) => s.originalText.includes("50K+ users"))!;
    const skillsSlot = slots.find((s) => s.originalText.includes("Java, SQL"))!;

    vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
      text: JSON.stringify({
        slotUpdates: [
          {
            id: bulletSlot.id,
            updatedText: "Engineered Spring Boot microservices serving 50K+ users with 99.9% uptime.",
          },
          {
            id: skillsSlot.id,
            updatedText: "Java, Spring Boot, PostgreSQL, Microservices",
          },
        ],
        bulletDiff: [],
        atsObservations: ["Aligned Spring Boot and PostgreSQL keywords."],
      }),
      model: "gemini-3.1-flash-lite",
    });

    const service = new AtsOptimizerService(
      fakeSupabase,
      new MockLatexCompilerAdapter({ pageCount: 1, success: true })
    );

    const res = await service.runOptimization("user-slot-1", {
      companyName: "Acme",
      targetRole: "Java Backend Engineer",
      rawJdText: "Looking for Java, Spring Boot, Microservices, PostgreSQL engineer.",
      rawTexSource: rawTex,
    });

    expect(res.latestVersion.compiler_status).toBe("success");
    expect(insertedVersionTex).toContain("\\usetikzlibrary{svg.path}");
    expect(insertedVersionTex).toContain("\\begin{tikzpicture}\\fill svg {M 0 0 L 4 0 Z};\\end{tikzpicture}");
    expect(insertedVersionTex).toContain(
      "\\resumeItem{Engineered Spring Boot microservices serving 50K+ users with 99.9\\% uptime.}"
    );
    expect(insertedVersionTex).toContain(
      "\\textbf{Skills}{: Java, Spring Boot, PostgreSQL, Microservices}"
    );
  });

  it("strips NUL bytes and unpaired surrogates before PostgreSQL version persistence", async () => {
    expect(sanitizePostgresText("abc\u0000def\uD800xyz")).toBe("abcdef\uFFFDxyz");
    expect(sanitizeCompilerLogs("/tmp/work/document.tex: warning \u0000 bad \uDC00 char")).toBe(
      "document.tex: warning  bad \uFFFD char"
    );

    const slotRes = sanitizeSlotTextForLatex(
      "Engineered Java \\& Spring Boot APIs with 99.9\\% SLA.",
      "Built Java services with 99.9\\% SLA."
    );
    expect(slotRes).toBe("Engineered Java \\& Spring Boot APIs with 99.9\\% SLA.");
    expect(slotRes).not.toContain("\u0000");

    let persistedLogs: string | null = null;
    let persistedLatex = "";
    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "resume_optimizations") {
          return {
            insert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn(async () => ({
                  data: {
                    id: "opt-nul-1",
                    user_id: "user-nul-1",
                    target_role: "Java Engineer",
                    company_name: "Acme",
                    raw_jd_text: "Java Spring Boot",
                    status: "optimizing",
                  },
                  error: null,
                })),
              })),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(async () => ({ error: null })),
            })),
          };
        }
        if (table === "resume_optimization_versions") {
          return {
            insert: vi.fn((payload: { latex_source: string; compiler_logs: string | null }) => {
              persistedLatex = payload.latex_source;
              persistedLogs = payload.compiler_logs;
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: {
                      id: "ver-nul-1",
                      version_number: 1,
                      latex_source: payload.latex_source,
                      compiler_logs: payload.compiler_logs,
                      compiler_status: "success",
                      page_count: 1,
                    },
                    error: null,
                  })),
                })),
              };
            }),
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

    vi.spyOn(geminiService, "generateContent").mockResolvedValueOnce({
      text: JSON.stringify({
        slotUpdates: [],
        bulletDiff: [],
        atsObservations: [],
      }),
      model: "gemini-3.1-flash-lite",
    });

    const service = new AtsOptimizerService(
      fakeSupabase,
      new MockLatexCompilerAdapter({
        pageCount: 1,
        success: true,
        logs: "warning: Missing character: \u0000 and \uD83D in font",
      })
    );

    const rawTex = `\\documentclass{article}\n\\begin{document}\nBuilt Java backend APIs\uD83D cleanly.\n\\end{document}`;
    await service.runOptimization("user-nul-1", {
      companyName: "Acme",
      targetRole: "Java Engineer",
      rawJdText: "Requires Java and Spring Boot experience.",
      rawTexSource: rawTex,
    });

    expect(persistedLogs).toBe("warning: Missing character:  and \uFFFD in font");
    expect(persistedLatex).not.toContain("\u0000");
    expect(persistedLatex).toContain("\uFFFD");
  });
});
