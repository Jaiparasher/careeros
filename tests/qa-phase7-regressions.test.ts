import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

import { ResumeViewContainer } from "@/app/(app)/resume/components/resume-view-container";
import { ResumeVersionCard } from "@/app/(app)/resume/components/resume-version-card";
import { Header } from "@/components/layout/header";
import { DSATable } from "@/app/(app)/dsa/components/dsa-table";
import { getProjectsSummaryStats } from "@/features/projects/service";
import type { ProjectRecord } from "@/features/projects/service";

describe("Phase 7 QA Bug Regression Coverage", () => {
  it("ResumeViewContainer uses flex-wrap on top tab strip to prevent mobile/tablet overflow", () => {
    const html = renderToStaticMarkup(
      React.createElement(ResumeViewContainer, {
        resumes: [],
        jobDescriptions: [],
        applications: [],
        initialAnalyses: [],
      })
    );
    expect(html).toContain("flex-wrap items-center gap-2");

    const cardHtml = renderToStaticMarkup(
      React.createElement(ResumeVersionCard, {
        resume: {
          id: "11111111-1111-4111-8111-111111111111",
          user_id: "22222222-2222-4222-8222-222222222222",
          version_label: "Java Backend v1",
          file_name: "resume.pdf",
          storage_path: "u/resume.pdf",
          file_size_bytes: 12000,
          mime_type: "application/pdf",
          target_role: "Backend Engineer",
          notes: null,
          extracted_text: null,
          extraction_status: "pending",
          is_primary: true,
          deleted_at: null,
          created_at: "2026-01-01T00:00:00Z",
        },
        onSelectForAnalysis: () => {},
      })
    );
    expect(cardHtml).toContain("flex items-start justify-between gap-3 flex-wrap");
    expect(cardHtml).toContain("flex flex-wrap items-center gap-2");
  });

  it("Header mobile menu toggle exposes aria-expanded and drawer Escape/close support in source", () => {
    const html = renderToStaticMarkup(
      React.createElement(Header, { userEmail: "dev@example.com", displayName: "Dev" })
    );
    expect(html).toContain('aria-label="Toggle navigation menu"');
    expect(html).toContain('aria-expanded="false"');

    const headerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/layout/header.tsx"),
      "utf8"
    );
    expect(headerSrc).toContain('e.key === "Escape"');
    expect(headerSrc).toContain('role="dialog"');
    expect(headerSrc).toContain('aria-label="Close navigation menu"');
  });

  it("LearningFilterBar avoids disabled Clear lock and merges latest filter selections cleanly", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/learning/components/learning-controls.tsx"),
      "utf8"
    );
    expect(src).toContain("latestRef.current");
    expect(src).toContain("QueryNavLink");
    expect(src).toContain('href="/learning"');
    // Must not use disabled={isPending} on filter submit/clear controls
    const filterBarSection = src.slice(
      src.indexOf("export function LearningFilterBar"),
      src.indexOf("export function SeedLearningButton")
    );
    expect(filterBarSection).not.toContain("disabled={isPending}");
  });

  it("DSAPage filter form keys on filter state so Reset clears uncontrolled inputs cleanly", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/dsa/page.tsx"),
      "utf8"
    );
    expect(src).toContain('key={`${tab}|${search ?? ""}|${difficulty ?? ""}|${status ?? ""}|${pattern ?? ""}`}');
    expect(src).toContain('aria-label="Search DSA questions"');

    const html = renderToStaticMarkup(
      React.createElement(DSATable, {
        questions: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            user_id: "22222222-2222-4222-8222-222222222222",
            title: "Two Sum",
            url: "https://leetcode.com/problems/two-sum/",
            normalized_url: "https://leetcode.com/problems/two-sum",
            difficulty: "easy",
            patterns: ["Array"],
            source: "Grind75",
            source_snapshot_date: null,
            collection_tags: ["grind75"],
            collection_order: 1,
            status: "not_started",
            notes: null,
            optimal_time_complexity: "O(n)",
            optimal_space_complexity: "O(n)",
            is_bookmarked: false,
            last_submitted_at: null,
            archived_at: null,
            external_problem_slug: "two-sum",
            spec_id: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 1,
        page: 1,
      })
    );
    expect(html).toContain('aria-label="Open Two Sum on LeetCode"');
  });

  it("getProjectsSummaryStats aggregates per-project feature and open bug counts cleanly", async () => {
    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "projects") {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  { status: "in_progress" },
                  { status: "completed" },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "project_features") {
          return {
            select: () => ({
              eq: async () => ({
                data: [
                  { project_id: "p1", status: "done" },
                  { project_id: "p1", status: "planned" },
                  { project_id: "p2", status: "in_progress" },
                ],
                error: null,
              }),
            }),
          };
        }
        if (table === "project_bugs") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [{ project_id: "p1" }],
                  count: 1,
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as unknown as Parameters<typeof getProjectsSummaryStats>[0];

    const stats = await getProjectsSummaryStats(fakeSupabase, "u1");
    expect(stats.total).toBe(2);
    expect(stats.totalFeatures).toBe(3);
    expect(stats.activeBugs).toBe(1);
    expect(stats.countsByProjectId).toEqual({
      p1: { features: 2, bugs: 1 },
      p2: { features: 1, bugs: 0 },
    });

    // ProjectsPage wires counts to ProjectCard
    const pageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/projects/page.tsx"),
      "utf8"
    );
    expect(pageSrc).toContain("featureCount={itemCounts?.features ?? 0}");
    expect(pageSrc).toContain("bugCount={itemCounts?.bugs ?? 0}");
    void ({} as ProjectRecord);
  });

  it("removes nested button inside Link on interview views and adds dialog/star aria labels", () => {
    const interviewPage = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/interview/page.tsx"),
      "utf8"
    );
    expect(interviewPage).not.toMatch(/<Link[\s\S]{0,200}<Button/);

    const resultsView = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/interview/components/interview-results-view.tsx"),
      "utf8"
    );
    expect(resultsView).not.toMatch(/<Link[\s\S]{0,200}<Button/);

    const interviewSessionPage = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/interview/[id]/page.tsx"),
      "utf8"
    );
    expect(interviewSessionPage).not.toMatch(/<Link[\s\S]{0,200}<Button/);

    const qaForm = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/(app)/interview-questions/components/question-answer-form.tsx"),
      "utf8"
    );
    expect(qaForm).toContain("Rate confidence ${star} out of 5");
    expect(qaForm).toContain("aria-pressed={star <= confidence}");

    const modals = [
      "src/app/(app)/dsa/components/add-question-modal.tsx",
      "src/app/(app)/dsa/components/record-attempt-modal.tsx",
      "src/app/(app)/applications/components/create-application-modal.tsx",
      "src/app/(app)/applications/components/followup-templates-modal.tsx",
      "src/app/(app)/projects/components/create-project-modal.tsx",
      "src/app/(app)/projects/components/edit-project-modal.tsx",
    ];
    for (const rel of modals) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(content).toContain('role="dialog"');
      expect(content).toContain('aria-modal="true"');
      expect(content).toContain('aria-label="Close modal"');
      expect(content).toContain('"Escape"');
    }
  });
});
