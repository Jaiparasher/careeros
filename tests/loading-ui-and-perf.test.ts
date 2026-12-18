import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  InlineSpinner,
  ButtonLoader,
  CardSkeleton,
  TableSkeleton,
  SectionSkeleton,
  PageLoader,
  CodeExecutionLoader,
} from "@/components/ui/loading";
import { MockInterviewService } from "@/features/interview/mock-interview-service";
import { OptimizerAssetService } from "@/features/optimizer/asset-service";

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Loading UI Primitives & Accessibility", () => {
  it("renders reduced-motion friendly loading primitives without fake progress percentages", () => {
    const spinnerHtml = renderToStaticMarkup(
      React.createElement(InlineSpinner, { label: "Loading rows" })
    );
    expect(spinnerHtml).toContain('role="status"');
    expect(spinnerHtml).toContain("motion-reduce:animate-none");

    const btnHtml = renderToStaticMarkup(
      React.createElement(ButtonLoader, { label: "Saving..." })
    );
    expect(btnHtml).toContain("Saving...");
    expect(btnHtml).toContain("motion-reduce:animate-none");

    const cardHtml = renderToStaticMarkup(React.createElement(CardSkeleton, { lines: 3 }));
    expect(cardHtml).toContain("motion-reduce:animate-none");

    const tableHtml = renderToStaticMarkup(React.createElement(TableSkeleton, { rows: 4, columns: 4 }));
    expect(tableHtml).toContain("motion-reduce:animate-none");

    const sectionHtml = renderToStaticMarkup(React.createElement(SectionSkeleton, { rows: 2 }));
    expect(sectionHtml).toContain("motion-reduce:animate-none");

    const pageHtml = renderToStaticMarkup(React.createElement(PageLoader));
    expect(pageHtml).toContain('role="status"');
    expect(pageHtml).toContain('aria-live="polite"');
    expect(pageHtml).toContain('aria-label="Loading page content"');
    expect(pageHtml).toContain("Loading...");
  });

  it("renders CodeExecutionLoader cleanly for all execution modes without fake percentages", () => {
    for (const mode of ["samples", "custom", "submit"] as const) {
      const html = renderToStaticMarkup(
        React.createElement(CodeExecutionLoader, { mode, language: "Java" })
      );
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain("Java");
      expect(html).toContain("motion-reduce:animate-none");
      expect(html).not.toMatch(/\b\d{1,3}%/);
    }
  });

  it("provides loading.tsx route skeletons for all core App Router pages and login", async () => {
    const loadingModules = [
      () => import("@/app/(app)/loading"),
      () => import("@/app/(app)/dashboard/loading"),
      () => import("@/app/(app)/dsa/loading"),
      () => import("@/app/(app)/dsa/[id]/loading"),
      () => import("@/app/(app)/learning/loading"),
      () => import("@/app/(app)/interview/loading"),
      () => import("@/app/(app)/interview/[id]/loading"),
      () => import("@/app/(app)/interview-questions/loading"),
      () => import("@/app/(app)/interview-questions/[id]/loading"),
      () => import("@/app/(app)/planner/loading"),
      () => import("@/app/(app)/planner/sprint/loading"),
      () => import("@/app/(app)/planner/recommendations/loading"),
      () => import("@/app/(app)/projects/loading"),
      () => import("@/app/(app)/projects/[id]/loading"),
      () => import("@/app/(app)/applications/loading"),
      () => import("@/app/(app)/applications/[id]/loading"),
      () => import("@/app/(app)/resume/loading"),
      () => import("@/app/(app)/resume/analysis/[id]/loading"),
      () => import("@/app/(app)/resume/optimizer/loading"),
      () => import("@/app/(app)/resume/optimizer/[id]/loading"),
      () => import("@/app/(app)/settings/loading"),
      () => import("@/app/(app)/onboarding/loading"),
      () => import("@/app/(auth)/login/loading"),
    ];

    for (const loadMod of loadingModules) {
      const mod = await loadMod();
      const html = renderToStaticMarkup(React.createElement(mod.default));
      expect(html).toContain('role="status"');
    }
  });

  it("includes prefers-reduced-motion fallback CSS in globals.css", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});

describe("Server Action Auth & Waterfall Eliminations", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("verifies zero direct supabase.auth.getUser() calls remain in Server Actions or /api/ai/verify", () => {
    const actionDirs = [
      "src/features/applications/actions.ts",
      "src/features/dsa/actions.ts",
      "src/features/interview/actions.ts",
      "src/features/interview/mock-actions.ts",
      "src/features/learning/actions.ts",
      "src/features/optimizer/actions.ts",
      "src/features/planner/actions.ts",
      "src/features/planner/recommendation-actions.ts",
      "src/features/profile/actions.ts",
      "src/features/projects/actions.ts",
      "src/features/resumes/actions.ts",
      "src/features/resumes/ai-actions.ts",
      "src/app/api/ai/verify/route.ts",
    ];

    for (const rel of actionDirs) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(src, `${rel} should use verifySessionUser instead of auth.getUser()`).not.toContain(
        "auth.getUser("
      );
      expect(src, `${rel} should import verifySessionUser`).toContain("verifySessionUser");
    }
  });

  it("MockInterviewService.getSession queries interview_sessions and interview_questions concurrently", async () => {
    const sessionDef = createDeferred<{ data: Record<string, unknown>; error: null }>();
    const questionsDef = createDeferred<{ data: Array<Record<string, unknown>>; error: null }>();
    const queriedTables: string[] = [];

    const mockSupabase = {
      from: (table: string) => {
        queriedTables.push(table);
        if (table === "interview_sessions") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  single: () => sessionDef.promise,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => questionsDef.promise,
              }),
            }),
          }),
        };
      },
    } as unknown as ConstructorParameters<typeof MockInterviewService>[0];

    const service = new MockInterviewService(mockSupabase);
    const pendingSession = service.getSession("user-1", "sess-1");

    // Both queries must be dispatched immediately before session query resolves
    expect(queriedTables).toEqual(["interview_sessions", "interview_questions"]);

    sessionDef.resolve({ data: { id: "sess-1", user_id: "user-1", status: "in_progress" }, error: null });
    questionsDef.resolve({ data: [{ id: "q-1", sequence_number: 1 }], error: null });

    const session = await pendingSession;
    expect(session?.id).toBe("sess-1");
    expect(session?.questions).toHaveLength(1);
  });

  it("OptimizerAssetService.resolveResourcesForCompilation downloads storage objects concurrently", async () => {
    const asset1Def = createDeferred<{ data: Blob | null; error: null }>();
    const asset2Def = createDeferred<{ data: Blob | null; error: null }>();
    const downloadedPaths: string[] = [];

    const validPngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);

    const mockSupabase = {
      from: (table: string) => {
        if (table === "resume_optimizations") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  single: async () => ({ data: { id: "opt-1", user_id: "user-1" }, error: null }),
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                neq: () => ({
                  neq: () => ({
                    order: async () => ({
                      data: [
                        {
                          id: "a1",
                          sanitized_reference: "assets/photo1.png",
                          storage_bucket: "career-files",
                          storage_path: "user-1/opt-1/photo1.png",
                          mime_type: "image/png",
                          status: "ready",
                          sha256_checksum: null,
                        },
                        {
                          id: "a2",
                          sanitized_reference: "assets/photo2.png",
                          storage_bucket: "career-files",
                          storage_path: "user-1/opt-1/photo2.png",
                          mime_type: "image/png",
                          status: "ready",
                          sha256_checksum: null,
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(),
        };
      },
      storage: {
        from: () => ({
          download: (storagePath: string) => {
            downloadedPaths.push(storagePath);
            return storagePath.includes("photo1") ? asset1Def.promise : asset2Def.promise;
          },
        }),
      },
    } as unknown as ConstructorParameters<typeof OptimizerAssetService>[0];

    const service = new OptimizerAssetService(mockSupabase);
    const pending = service.resolveResourcesForCompilation("user-1", "opt-1");

    // Allow microtasks to complete ownership & DB query before downloads resolve
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
    expect(downloadedPaths).toEqual([
      "user-1/opt-1/photo1.png",
      "user-1/opt-1/photo2.png",
    ]);

    asset1Def.resolve({ data: new Blob([validPngBytes], { type: "image/png" }), error: null });
    asset2Def.resolve({ data: new Blob([validPngBytes], { type: "image/png" }), error: null });

    const res = await pending;
    expect(res.success).toBe(true);
    expect(res.resources.map((r) => r.path)).toEqual(["assets/photo1.png", "assets/photo2.png"]);
  });

  it("AiAnalysisTab renders provided initialAnalyses immediately without showing empty state", async () => {
    vi.resetModules();
    vi.doMock("next/navigation", () => ({
      useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
    }));
    vi.doMock("next/link", () => ({
      default: ({ href, children }: { href: string; children: React.ReactNode }) =>
        React.createElement("a", { href }, children),
    }));

    const { AiAnalysisTab } = await import(
      "@/app/(app)/resume/components/ai-analysis-tab"
    );

    const htmlWithData = renderToStaticMarkup(
      React.createElement(AiAnalysisTab, {
        resumes: [
          {
            id: "r1",
            user_id: "u1",
            version_label: "V1",
            file_name: "resume.pdf",
            file_size_bytes: 1024,
            mime_type: "application/pdf",
            storage_path: "u1/r1.pdf",
            extracted_text: "Java Spring Boot Engineer with Kafka",
            extraction_status: "completed",
            target_role: "Java Backend Engineer",
            is_primary: true,
            notes: null,
            deleted_at: null,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        jobDescriptions: [],
        applications: [],
        initialAnalyses: [
          {
            id: "a1",
            resumeId: "r1",
            jobDescriptionId: null,
            applicationId: null,
            company: "Acme Corp",
            roleTitle: "Backend Engineer",
            targetRole: "Java Backend Engineer",
            analyzedAt: "2026-02-01T00:00:00Z",
            resumeVersion: "V1",
            readinessLevel: "Strong Match",
            headline: "Strong Java & Spring Alignment",
            executiveSummary: "Solid backend experience.",
            keyStrengthsSummary: ["Spring Boot microservices"],
            criticalGapsSummary: [],
            matchingSkills: [],
            mentionedNotDemonstrated: [],
            missingSkills: [],
            partiallyMatchingOrRelated: [],
            demonstratedExperience: [],
            undemonstratedRequirements: [],
            jdKeywords: [],
            bulletImprovements: [],
            screeningQuestions: [],
            technicalInterviewTopics: [],
            targetedInterviewQuestions: [],
          },
        ],
      })
    );

    expect(htmlWithData).toContain("Strong Java &amp; Spring Alignment");
    expect(htmlWithData).not.toContain("No Analysis Run Yet");

    // When initialAnalyses is omitted, initial SSR/mount must render a loading skeleton instead of flashing empty state
    const htmlLoading = renderToStaticMarkup(
      React.createElement(AiAnalysisTab, {
        resumes: [],
        jobDescriptions: [],
        applications: [],
      })
    );
    expect(htmlLoading).toContain("animate-pulse");
    expect(htmlLoading).not.toContain("No Analysis Run Yet");
  });
});
