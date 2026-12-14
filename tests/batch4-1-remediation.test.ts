import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordAttemptSchema } from "@/features/dsa/schema";
import { buildTodayDashboardResult, getTodayDashboardData } from "@/features/dashboard/today-service";
import { ResumeService } from "@/features/resumes/service";
import { ALLOWED_RESUME_MIME_TYPES, MAX_RESUME_FILE_SIZE_BYTES } from "@/features/resumes/schema";
import { MockInterviewService } from "@/features/interview/mock-interview-service";

const VALID_PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"
);
const VALID_DOCX_BYTES = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from("mock-ooxml-content"),
]);

describe("Batch 4.1: Core Workflow & Data Integrity Remediation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // ---------------------------------------------------------------------------
  // 1. P1-01: DSA "Could Not Solve" attempt outcome
  // ---------------------------------------------------------------------------
  describe("P1-01: DSA RecordAttemptModal unable_to_solve alignment", () => {
    it("uses unable_to_solve option value matching recordAttemptSchema (never could_not_solve)", () => {
      const modalSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/app/(app)/dsa/components/record-attempt-modal.tsx"),
        "utf-8"
      );
      expect(modalSrc).toContain('value="unable_to_solve"');
      expect(modalSrc).not.toContain("could_not_solve");

      expect(recordAttemptSchema.safeParse({ outcome: "unable_to_solve" }).success).toBe(true);
      expect(recordAttemptSchema.safeParse({ outcome: "could_not_solve" }).success).toBe(false);
    });

    it("records unable_to_solve attempt via recordAttemptAction as needs_revision with 1-day revision", async () => {
      vi.resetModules();
      const insertedAttempts: Record<string, unknown>[] = [];
      const updatedQuestions: Record<string, unknown>[] = [];
      const insertedRevisions: Record<string, unknown>[] = [];

      vi.doMock("next/cache", () => ({
        revalidatePath: vi.fn(),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        createClient: vi.fn(async () => ({
          auth: {
            getUser: vi.fn(async () => ({ data: { user: { id: "user-dsa-1" } }, error: null })),
          },
          from: vi.fn((table: string) => {
            if (table === "dsa_attempts") {
              return {
                insert: vi.fn(async (payload: Record<string, unknown>) => {
                  insertedAttempts.push(payload);
                  return { error: null };
                }),
              };
            }
            if (table === "dsa_questions") {
              return {
                update: vi.fn((payload: Record<string, unknown>) => {
                  updatedQuestions.push(payload);
                  return {
                    eq: vi.fn().mockReturnThis(),
                    then: (resolve: (val: unknown) => void) => resolve({ error: null }),
                  };
                }),
              };
            }
            if (table === "revision_schedules") {
              return {
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                maybeSingle: vi.fn(async () => ({ data: { interval_days: 14 }, error: null })),
                update: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnThis(),
                  then: (resolve: (val: unknown) => void) => resolve({ error: null }),
                }),
                insert: vi.fn(async (payload: Record<string, unknown>) => {
                  insertedRevisions.push(payload);
                  return { error: null };
                }),
              };
            }
            return {};
          }),
        })),
      }));

      const { recordAttemptAction } = await import("@/features/dsa/actions");
      const formData = new FormData();
      formData.set("outcome", "unable_to_solve");
      formData.set("code_language", "Java");

      const res = await recordAttemptAction("00000000-0000-4000-8000-000000000001", formData);
      expect(res).toEqual({ success: true });
      expect(insertedAttempts[0]?.outcome).toBe("unable_to_solve");
      expect(updatedQuestions[0]).toEqual({ status: "needs_revision" });
      expect(insertedRevisions[0]?.interval_days).toBe(1);
      expect(insertedRevisions[0]?.status).toBe("pending");

      vi.doUnmock("next/cache");
      vi.doUnmock("@/lib/supabase/server");
      vi.resetModules();
    });
  });

  // ---------------------------------------------------------------------------
  // 2. P1-04: Projects search parameter alignment (?q=)
  // ---------------------------------------------------------------------------
  describe("P1-04: Projects search toolbar and URL-driven SSR filtering", () => {
    it("aligns ProjectFilterToolbar to query parameter q while preserving existing status filter", async () => {
      vi.resetModules();
      const pushMock = vi.fn();
      vi.doMock("next/navigation", () => ({
        useRouter: vi.fn(() => ({ push: pushMock })),
        useSearchParams: vi.fn(() => new URLSearchParams("status=in_progress&q=Kafka")),
      }));

      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { ProjectFilterToolbar } = await import(
        "@/app/(app)/projects/components/project-filter-toolbar"
      );

      const html = renderToStaticMarkup(React.createElement(ProjectFilterToolbar));
      expect(html).toContain('value="Kafka"');

      const toolbarSrc = fs.readFileSync(
        path.resolve(process.cwd(), "src/app/(app)/projects/components/project-filter-toolbar.tsx"),
        "utf-8"
      );
      expect(toolbarSrc).toContain('searchParams.get("q")');
      expect(toolbarSrc).toContain('updateQuery("q"');

      // Exercise the rendered Input's onKeyDown(Enter) handler directly via React element tree
      const tree = ProjectFilterToolbar();
      const inputEl = (tree.props as { children: React.ReactElement[] }).children[1]?.props as {
        children: React.ReactElement[];
      };
      const searchInput = inputEl.children[1] as React.ReactElement<{
        onKeyDown?: (e: { key: string; target: { value: string } }) => void;
      }>;
      searchInput.props.onKeyDown?.({
        key: "Enter",
        target: { value: "Spring Boot" },
      });
      expect(pushMock).toHaveBeenCalledWith("/projects?status=in_progress&q=Spring+Boot");

      vi.doUnmock("next/navigation");
      vi.resetModules();
    });

    it("filters ProjectsPage SSR results using searchParams.q", async () => {
      vi.resetModules();
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");

      const mockProjects = [
        {
          id: "10000000-0000-4000-8000-000000000001",
          user_id: "user-1",
          name: "CareerOS Platform",
          project_type: "Full Stack",
          summary: "Next.js and Supabase prep workspace",
          status: "in_progress",
          technologies: ["Next.js", "TypeScript"],
          objectives: [],
          key_achievements: [],
          last_updated_on: "2026-12-01",
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
        {
          id: "10000000-0000-4000-8000-000000000002",
          user_id: "user-1",
          name: "Event Pipeline",
          project_type: "Backend",
          summary: "Distributed Spring Boot order service",
          status: "in_progress",
          technologies: ["Java", "Spring Boot", "Kafka"],
          objectives: [],
          key_achievements: [],
          last_updated_on: "2026-12-01",
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
      ];

      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
        useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
        useSearchParams: vi.fn(() => new URLSearchParams("q=Kafka&status=in_progress")),
      }));
      vi.doMock("next/link", () => ({
        default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
          React.createElement("a", { href, ...rest }, children),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {},
          user: { id: "user-1" },
          error: null,
        })),
      }));
      vi.doMock("@/features/projects/service", () => ({
        seedLovableProjectIfEmpty: vi.fn(async () => ({ seeded: false })),
        getProjects: vi.fn(async () => mockProjects),
        getProjectsSummaryStats: vi.fn(async () => ({
          totalProjects: 2,
          inProgressProjects: 2,
          openBugsCount: 0,
          totalFeaturesCount: 0,
        })),
      }));

      const { default: ProjectsPage } = await import("@/app/(app)/projects/page");
      const html = renderToStaticMarkup(
        await ProjectsPage({
          searchParams: Promise.resolve({ status: "in_progress", q: "Kafka" }),
        })
      );

      expect(html).toContain("Event Pipeline");
      expect(html).not.toContain("CareerOS Platform");

      vi.doUnmock("@/features/projects/service");
      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/link");
      vi.doUnmock("next/navigation");
      vi.resetModules();
    });
  });

  // ---------------------------------------------------------------------------
  // 3. P1-05: Learning interview_ready parity on Today Dashboard
  // ---------------------------------------------------------------------------
  describe("P1-05: Today Dashboard selects and respects learning_topics.interview_ready", () => {
    it("selects interview_ready in getTodayDashboardData and excludes interview_ready topics from Learn focus", async () => {
      let capturedTopicsSelect = "";
      const fakeSupabase = {
        from: vi.fn((table: string) => {
          const chain: Record<string, unknown> = {};
          const self = () => chain;
          chain.select = vi.fn((cols?: string) => {
            if (table === "learning_topics" && typeof cols === "string") {
              capturedTopicsSelect = cols;
            }
            return chain;
          });
          chain.eq = vi.fn(self);
          chain.is = vi.fn(self);
          chain.not = vi.fn(self);
          chain.order = vi.fn(self);
          chain.limit = vi.fn(self);
          chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
          chain.then = (resolve: (val: unknown) => void) => {
            if (table === "learning_topics") {
              return Promise.resolve({
                data: [
                  {
                    id: "topic-ready-1",
                    name: "Spring Boot Basics",
                    category: "Spring Boot",
                    priority: "high",
                    confidence_score: 4,
                    assessment_status: "progressing",
                    interview_ready: true,
                    next_revision_at: null,
                  },
                  {
                    id: "topic-pending-2",
                    name: "Transactions & Isolation",
                    category: "Spring Boot",
                    priority: "high",
                    confidence_score: 2,
                    assessment_status: "needs_work",
                    interview_ready: false,
                    next_revision_at: null,
                  },
                ],
                error: null,
              }).then(resolve);
            }
            return Promise.resolve({ data: [], error: null }).then(resolve);
          };
          return chain;
        }),
      };

      const { selectNextLearningTarget } = await import("@/features/learning/curriculum");
      const data = await getTodayDashboardData(
        fakeSupabase as unknown as SupabaseClient,
        "user-1",
        { daily_available_minutes: 120 },
        "2026-12-05"
      );

      expect(capturedTopicsSelect).toContain("interview_ready");
      const learnCard = data.focusCards.find((c) => c.slot === "learn");
      expect(learnCard?.title).toContain("Transactions & Isolation");
      expect(learnCard?.title).not.toContain("Spring Boot Basics");

      // Also verify selectNextLearningTarget & buildTodayDashboardResult when interview_ready=true is NOT assessment-strong
      const directTarget = selectNextLearningTarget({
        modules: [],
        topics: [
          {
            id: "topic-ready-only",
            user_id: "user-1",
            name: "Spring IoC Container",
            category: "Spring Core",
            priority: "high",
            confidence_score: 4,
            assessment_status: "progressing",
            interview_ready: true,
            evidence_notes: null,
            last_revised_at: null,
            next_revision_at: null,
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
        ],
        todayStr: "2026-12-05",
      });
      expect(directTarget).toBeNull();

      const allReadyResult = buildTodayDashboardResult({
        todayStr: "2026-12-05",
        dailyAvailableMinutes: 120,
        modules: [],
        modulesError: null,
        topics: [
          {
            id: "topic-ready-only",
            user_id: "user-1",
            name: "Spring IoC Container",
            category: "Spring Core",
            priority: "high",
            confidence_score: 4,
            assessment_status: "progressing",
            interview_ready: true,
            evidence_notes: null,
            last_revised_at: null,
            next_revision_at: null,
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
        ],
        dsaQuestions: [],
        pendingDsaRevisions: [],
        questionBank: [],
        interviewSessions: [],
        activePlan: null,
        completedTaskQuestionIds: [],
        activePlanTasks: [],
        partialErrors: [],
      });
      expect(allReadyResult.focusCards.find((c) => c.slot === "learn")?.title).not.toContain(
        "Spring IoC Container"
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 4. P1-10: Resume upload binary validation before storage writes
  // ---------------------------------------------------------------------------
  describe("P1-10: ResumeService.uploadResume binary signature validation", () => {
    function buildUploadMockSupabase(insertRow?: Record<string, unknown>) {
      const storageUploadSpy = vi.fn(async () => ({ error: null }));
      const dbInsertSpy = vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(async () => ({
            data: insertRow || {
              id: "res-new-1",
              user_id: "user-1",
              file_name: "resume.pdf",
              storage_path: "user-1/resumes/x/resume.pdf",
              mime_type: "application/pdf",
              file_size_bytes: 64,
              version_label: "v1",
              extracted_text: null,
              extraction_status: "failed",
              is_primary: false,
              created_at: "2026-12-05T00:00:00Z",
              deleted_at: null,
            },
            error: null,
          })),
        })),
      }));

      const client = {
        storage: {
          from: vi.fn(() => ({
            upload: storageUploadSpy,
            remove: vi.fn(async () => ({ error: null })),
          })),
        },
        from: vi.fn(() => ({
          insert: dbInsertSpy,
          update: vi.fn(() => ({
            eq: vi.fn().mockReturnThis(),
            is: vi.fn(async () => ({ error: null })),
          })),
        })),
      };

      return { client: client as unknown as SupabaseClient, storageUploadSpy, dbInsertSpy };
    }

    it("accepts a valid PDF (%PDF-) and invokes storage upload", async () => {
      const { client, storageUploadSpy, dbInsertSpy } = buildUploadMockSupabase();
      const service = new ResumeService(client);

      const res = await service.uploadResume(
        "user-1",
        VALID_PDF_BYTES,
        "dhruv_resume.pdf",
        "application/pdf",
        VALID_PDF_BYTES.length,
        { version_label: "v1", target_role: "Backend", notes: "", is_primary: false }
      );

      expect(res.id).toBe("res-new-1");
      expect(storageUploadSpy).toHaveBeenCalledTimes(1);
      expect(dbInsertSpy).toHaveBeenCalledTimes(1);
    });

    it("accepts a valid DOCX (PK\\x03\\x04) and invokes storage upload", async () => {
      const docxMime = ALLOWED_RESUME_MIME_TYPES[1];
      const { client, storageUploadSpy, dbInsertSpy } = buildUploadMockSupabase({
        id: "res-docx-1",
        user_id: "user-1",
        file_name: "dhruv_resume.docx",
        storage_path: "user-1/resumes/x/dhruv_resume.docx",
        mime_type: docxMime,
        file_size_bytes: VALID_DOCX_BYTES.length,
        version_label: "v1",
        extracted_text: null,
        extraction_status: "failed",
        is_primary: false,
        created_at: "2026-12-05T00:00:00Z",
        deleted_at: null,
      });
      const service = new ResumeService(client);

      const res = await service.uploadResume(
        "user-1",
        VALID_DOCX_BYTES,
        "dhruv_resume.docx",
        docxMime,
        VALID_DOCX_BYTES.length,
        { version_label: "v1", target_role: "Backend", notes: "", is_primary: false }
      );

      expect(res.id).toBe("res-docx-1");
      expect(storageUploadSpy).toHaveBeenCalledTimes(1);
      expect(dbInsertSpy).toHaveBeenCalledTimes(1);
    });

    it("rejects spoofed MIME type (DOCX bytes declared as PDF, or text/plain) before Storage.upload", async () => {
      const { client, storageUploadSpy, dbInsertSpy } = buildUploadMockSupabase();
      const service = new ResumeService(client);

      await expect(
        service.uploadResume(
          "user-1",
          VALID_DOCX_BYTES,
          "spoofed.pdf",
          "application/pdf",
          VALID_DOCX_BYTES.length,
          { version_label: "v1", target_role: "", notes: "", is_primary: false }
        )
      ).rejects.toThrow(/Spoofed or mismatched/i);

      await expect(
        service.uploadResume(
          "user-1",
          VALID_PDF_BYTES,
          "resume.pdf",
          "text/plain",
          VALID_PDF_BYTES.length,
          { version_label: "v1", target_role: "", notes: "", is_primary: false }
        )
      ).rejects.toThrow(/Invalid file type/i);

      expect(storageUploadSpy).not.toHaveBeenCalled();
      expect(dbInsertSpy).not.toHaveBeenCalled();
    });

    it("rejects invalid/corrupt bytes before Storage.upload", async () => {
      const { client, storageUploadSpy, dbInsertSpy } = buildUploadMockSupabase();
      const service = new ResumeService(client);
      const fakeBytes = Buffer.from("<html><script>alert(1)</script></html>");

      await expect(
        service.uploadResume(
          "user-1",
          fakeBytes,
          "evil.pdf",
          "application/pdf",
          fakeBytes.length,
          { version_label: "v1", target_role: "", notes: "", is_primary: false }
        )
      ).rejects.toThrow(/Invalid binary file signature/i);

      expect(storageUploadSpy).not.toHaveBeenCalled();
      expect(dbInsertSpy).not.toHaveBeenCalled();
    });

    it("rejects filename extension mismatch and oversized payloads before Storage.upload", async () => {
      const { client, storageUploadSpy, dbInsertSpy } = buildUploadMockSupabase();
      const service = new ResumeService(client);

      await expect(
        service.uploadResume(
          "user-1",
          VALID_PDF_BYTES,
          "resume.docx",
          "application/pdf",
          VALID_PDF_BYTES.length,
          { version_label: "v1", target_role: "", notes: "", is_primary: false }
        )
      ).rejects.toThrow(/does not match declared type/i);

      await expect(
        service.uploadResume(
          "user-1",
          VALID_PDF_BYTES,
          "huge.pdf",
          "application/pdf",
          MAX_RESUME_FILE_SIZE_BYTES + 1,
          { version_label: "v1", target_role: "", notes: "", is_primary: false }
        )
      ).rejects.toThrow(/exceeds maximum limit/i);

      expect(storageUploadSpy).not.toHaveBeenCalled();
      expect(dbInsertSpy).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // 5. P1-11: Soft-deleted resume exclusion and primary fallback safety
  // ---------------------------------------------------------------------------
  describe("P1-11: Soft-deleted resume primary protection", () => {
    it("excludes soft-deleted resumes in getResumeById and rejects them in setPrimaryResume before any writes", async () => {
      let sawDeletedFilter = false;
      const rpcSpy = vi.fn();
      const updateSpy = vi.fn();

      const client = {
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          is: vi.fn((col: string, val: unknown) => {
            if (col === "deleted_at" && val === null) {
              sawDeletedFilter = true;
            }
            return {
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            };
          }),
          update: updateSpy,
        })),
        rpc: rpcSpy,
      } as unknown as SupabaseClient;

      const service = new ResumeService(client);
      const fetched = await service.getResumeById("user-1", "deleted-id");
      expect(fetched).toBeNull();
      expect(sawDeletedFilter).toBe(true);

      await expect(service.setPrimaryResume("user-1", "deleted-id")).rejects.toThrow(
        /Target resume not found/i
      );
      expect(rpcSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();
    });

    it("uses active-only fallback ONLY for missing-RPC errors (PGRST202 / 42883) and rethrows unrelated RPC failures", async () => {
      const updateOps: Array<{ payload: Record<string, unknown>; hasDeletedNull: boolean }> = [];

      function buildClientWithRpcError(rpcError: { code: string; message: string }) {
        return {
          rpc: vi.fn(async () => ({ data: null, error: rpcError })),
          from: vi.fn(() => ({
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            is: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: {
                  id: "res-active-1",
                  user_id: "user-1",
                  file_name: "active.pdf",
                  storage_path: "user-1/resumes/1/active.pdf",
                  mime_type: "application/pdf",
                  file_size_bytes: 100,
                  version_label: "v2",
                  is_primary: false,
                  created_at: "2026-12-05T00:00:00Z",
                  deleted_at: null,
                },
                error: null,
              })),
            })),
            update: vi.fn((payload: Record<string, unknown>) => {
              const record = { payload, hasDeletedNull: false };
              updateOps.push(record);
              const updateChain: Record<string, unknown> = {
                eq: vi.fn(() => updateChain),
                is: vi.fn((col: string, val: unknown) => {
                  if (col === "deleted_at" && val === null) {
                    record.hasDeletedNull = true;
                  }
                  return {
                    ...updateChain,
                    select: vi.fn(() => ({
                      single: vi.fn(async () => ({
                        data: {
                          id: "res-active-1",
                          user_id: "user-1",
                          file_name: "active.pdf",
                          storage_path: "user-1/resumes/1/active.pdf",
                          mime_type: "application/pdf",
                          file_size_bytes: 100,
                          version_label: "v2",
                          is_primary: true,
                          created_at: "2026-12-05T00:00:00Z",
                          deleted_at: null,
                        },
                        error: null,
                      })),
                    })),
                    then: (resolve: (val: unknown) => void) => resolve({ error: null }),
                  };
                }),
              };
              return updateChain;
            }),
          })),
        } as unknown as SupabaseClient;
      }

      // 1. Missing-RPC PGRST202 triggers active-only fallback cleanly
      const serviceMissingRpc = new ResumeService(
        buildClientWithRpcError({
          code: "PGRST202",
          message: "Could not find the function public.set_primary_resume(p_resume_id) in the schema cache",
        })
      );
      const updated = await serviceMissingRpc.setPrimaryResume("user-1", "res-active-1");
      expect(updated.is_primary).toBe(true);
      expect(updateOps).toHaveLength(2);
      expect(updateOps[0]?.payload).toEqual({ is_primary: false });
      expect(updateOps[0]?.hasDeletedNull).toBe(true);
      expect(updateOps[1]?.payload).toEqual({ is_primary: true });
      expect(updateOps[1]?.hasDeletedNull).toBe(true);

      // 2. Non-missing RPC error (e.g. RLS violation) must NOT clear primary or fall back
      updateOps.length = 0;
      const serviceAuthErr = new ResumeService(
        buildClientWithRpcError({
          code: "42501",
          message: "permission denied for table resumes",
        })
      );
      await expect(serviceAuthErr.setPrimaryResume("user-1", "res-active-1")).rejects.toThrow(
        /permission denied/i
      );
      expect(updateOps).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // 6. P1-12: Interview bank seeding on empty bank & pool merge priority
  // ---------------------------------------------------------------------------
  describe("P1-12: Interview question-bank seeding & fallback pool merging", () => {
    it("merges partial filtered pool with deduplicated fallback items preserving filtered items first", async () => {
      const insertedQuestions: Record<string, unknown>[] = [];
      const filteredMatches = [
        {
          id: "q-filtered-1",
          user_id: "user-1",
          skill_name: "Java",
          topic: "GC",
          question_title: "G1GC vs ZGC",
          question_prompt: "Compare pause times.",
          difficulty: "intermediate",
          is_active: true,
        },
        {
          id: "q-filtered-2",
          user_id: "user-1",
          skill_name: "Spring Boot",
          topic: "Web",
          question_title: "DispatcherServlet flow",
          question_prompt: "Trace a request.",
          difficulty: "intermediate",
          is_active: true,
        },
      ];
      const fallbackPool = [
        filteredMatches[0]!, // duplicate ID must be skipped
        {
          id: "q-fallback-3",
          user_id: "user-1",
          skill_name: "Docker",
          topic: "Images",
          question_title: "Multi-stage Dockerfiles",
          question_prompt: "How do they shrink images?",
          difficulty: "basic",
          is_active: true,
        },
        {
          id: "q-fallback-4",
          user_id: "user-1",
          skill_name: "SQL",
          topic: "Joins",
          question_title: "Hash Join vs Nested Loop",
          question_prompt: "When does Postgres pick each?",
          difficulty: "advanced",
          is_active: true,
        },
      ];

      let bankSelectCalls = 0;
      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "interview_question_bank") {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              in: vi.fn().mockReturnThis(),
              limit: vi.fn().mockReturnThis(),
              then: (resolve: (val: unknown) => void) => {
                bankSelectCalls++;
                const rows = bankSelectCalls === 1 ? filteredMatches : fallbackPool;
                return Promise.resolve({ data: rows, error: null }).then(resolve);
              },
            };
          }
          if (table === "interview_sessions") {
            return {
              insert: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: {
                      id: "sess-merge-1",
                      user_id: "user-1",
                      category: "Java Backend",
                      difficulty: "intermediate",
                      status: "in_progress",
                      created_at: "2026-12-05T00:00:00Z",
                    },
                    error: null,
                  })),
                })),
              })),
            };
          }
          if (table === "interview_questions") {
            return {
              insert: vi.fn((rows: Record<string, unknown>[]) => {
                insertedQuestions.push(...rows);
                return {
                  select: vi.fn(async () => ({ data: rows, error: null })),
                };
              }),
            };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      const service = new MockInterviewService(mockSupabase);
      const session = await service.createSession("user-1", {
        interviewType: "Java Backend",
        difficulty: "medium",
        questionCount: 4,
        skills: ["Java", "Spring Boot"],
      });

      expect(session.questions).toHaveLength(4);
      const pickedIds = insertedQuestions.map((q) => String(q.question_bank_id));
      expect(new Set(pickedIds).size).toBe(4);
      // Both matching filtered items occupy slots 0 and 1 before fallback questions
      expect(new Set(pickedIds.slice(0, 2))).toEqual(new Set(["q-filtered-1", "q-filtered-2"]));
      expect(new Set(pickedIds.slice(2, 4))).toEqual(new Set(["q-fallback-3", "q-fallback-4"]));
    });

    it("seeds empty question bank idempotently from createSession and creates requested questions", async () => {
      let seededRows: Record<string, unknown>[] = [];
      let bankSelectCalls = 0;

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "interview_question_bank") {
            return {
              select: vi.fn((cols?: string) => {
                const chain: Record<string, unknown> = {
                  eq: vi.fn(() => chain),
                  in: vi.fn(() => chain),
                  limit: vi.fn(() => chain),
                  then: (resolve: (val: unknown) => void) => {
                    bankSelectCalls++;
                    if (cols === "source_external_id") {
                      return Promise.resolve({
                        data: seededRows.map((r) => ({ source_external_id: r.source_external_id })),
                        error: null,
                      }).then(resolve);
                    }
                    // Empty before seed, returns first 5 seeded questions after seed
                    const rows =
                      bankSelectCalls <= 2
                        ? []
                        : seededRows.slice(0, 5).map((r, idx) => ({
                            id: `seeded-${idx + 1}`,
                            ...r,
                          }));
                    return Promise.resolve({ data: rows, error: null }).then(resolve);
                  },
                };
                return chain;
              }),
              insert: vi.fn(async (chunk: Record<string, unknown>[]) => {
                seededRows = seededRows.concat(chunk);
                return { error: null };
              }),
            };
          }
          if (table === "interview_sessions") {
            return {
              insert: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: {
                      id: "sess-seeded-1",
                      user_id: "user-1",
                      category: "Technical",
                      difficulty: "intermediate",
                      status: "in_progress",
                      created_at: "2026-12-05T00:00:00Z",
                    },
                    error: null,
                  })),
                })),
              })),
            };
          }
          if (table === "interview_questions") {
            return {
              insert: vi.fn((rows: Record<string, unknown>[]) => ({
                select: vi.fn(async () => ({ data: rows, error: null })),
              })),
            };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      const service = new MockInterviewService(mockSupabase);
      const session = await service.createSession("user-1", {
        interviewType: "Technical",
        difficulty: "mixed",
        questionCount: 3,
      });

      expect(seededRows.length).toBeGreaterThan(0);
      expect(session.questions).toHaveLength(3);
    });

    it("seeds empty question bank on direct /interview SSR page load", async () => {
      vi.resetModules();
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");
      let seededCount = 0;

      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((url: string) => {
          throw new Error(`REDIRECT:${url}`);
        }),
        useRouter: vi.fn(() => ({ push: vi.fn(), refresh: vi.fn() })),
      }));
      vi.doMock("next/link", () => ({
        default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
          React.createElement("a", { href, ...rest }, children),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {
            from: vi.fn((table: string) => {
              if (table === "interview_question_bank") {
                return {
                  select: vi.fn((cols?: string) => {
                    const chain: Record<string, unknown> = {
                      eq: vi.fn(() => chain),
                      order: vi.fn(() => chain),
                      limit: vi.fn(() => chain),
                      maybeSingle: vi.fn(async () => ({ data: null, error: null })),
                      then: (resolve: (val: unknown) => void) => {
                        if (cols === "source_external_id") {
                          return Promise.resolve({ data: [], error: null }).then(resolve);
                        }
                        if (seededCount > 0) {
                          return Promise.resolve({
                            data: [
                              {
                                id: "bank-q-1",
                                skill_category: "backend",
                                skill_name: "Java",
                                topic: "Concurrency",
                                question_title: "What is volatile?",
                                difficulty: "intermediate",
                                question_type: "conceptual",
                              },
                            ],
                            count: seededCount,
                            error: null,
                          }).then(resolve);
                        }
                        return Promise.resolve({ data: [], count: 0, error: null }).then(resolve);
                      },
                    };
                    return chain;
                  }),
                  insert: vi.fn(async (rows: unknown[]) => {
                    seededCount += rows.length;
                    return { error: null };
                  }),
                };
              }
              const emptyChain: Record<string, unknown> = {
                select: vi.fn(() => emptyChain),
                eq: vi.fn(() => emptyChain),
                order: vi.fn(() => emptyChain),
                limit: vi.fn(() => emptyChain),
                then: (resolve: (val: unknown) => void) =>
                  Promise.resolve({ data: [], error: null }).then(resolve),
              };
              return emptyChain;
            }),
          },
          user: { id: "user-empty-1" },
          error: null,
        })),
      }));

      const { default: MockInterviewPage } = await import("@/app/(app)/interview/page");
      const html = renderToStaticMarkup(await MockInterviewPage({}));
      expect(seededCount).toBeGreaterThan(0);
      expect(html).toContain(`${seededCount}-question`);

      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/link");
      vi.doUnmock("next/navigation");
      vi.resetModules();
    });

    it("preserves exact single-question focused session without querying fallback pool", async () => {
      const insertedQuestions: Record<string, unknown>[] = [];
      let inCalls = 0;

      const mockSupabase = {
        from: vi.fn((table: string) => {
          if (table === "interview_question_bank") {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              in: vi.fn(() => {
                inCalls++;
                return mockSupabase.from("interview_question_bank");
              }),
              single: vi.fn(async () => ({
                data: {
                  id: "20000000-0000-4000-8000-000000000077",
                  user_id: "user-1",
                  skill_name: "Java",
                  topic: "Concurrency",
                  question_title: "Compare ReentrantLock and synchronized",
                  question_prompt: "Discuss fairness and tryLock.",
                  difficulty: "advanced",
                  is_active: true,
                },
                error: null,
              })),
            };
          }
          if (table === "interview_sessions") {
            return {
              insert: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn(async () => ({
                    data: {
                      id: "sess-focus-1",
                      user_id: "user-1",
                      category: "Java Backend",
                      difficulty: "hard",
                      status: "in_progress",
                      created_at: "2026-12-05T00:00:00Z",
                    },
                    error: null,
                  })),
                })),
              })),
            };
          }
          if (table === "interview_questions") {
            return {
              insert: vi.fn((rows: Record<string, unknown>[]) => {
                insertedQuestions.push(...rows);
                return {
                  select: vi.fn(async () => ({ data: rows, error: null })),
                };
              }),
            };
          }
          return {};
        }),
      } as unknown as SupabaseClient;

      const service = new MockInterviewService(mockSupabase);
      const session = await service.createSession("user-1", {
        interviewType: "Java Backend",
        difficulty: "hard",
        questionCount: 1,
        focusQuestionId: "20000000-0000-4000-8000-000000000077",
      });

      expect(inCalls).toBe(0);
      expect(session.questions).toHaveLength(1);
      expect(insertedQuestions).toHaveLength(1);
      expect(insertedQuestions[0]?.question_bank_id).toBe(
        "20000000-0000-4000-8000-000000000077"
      );
    });
  });

  // ---------------------------------------------------------------------------
  // 7. P1-13: Invalid UUID guards on detail routes
  // ---------------------------------------------------------------------------
  describe("P1-13: Malformed vs valid-nonexistent UUID handling on detail routes", () => {
    it("returns clean notFound without querying DB for malformed UUIDs on /projects/[id] and /applications/[id]", async () => {
      vi.resetModules();
      const getProjectByIdSpy = vi.fn(async () => null);
      const getApplicationByIdSpy = vi.fn(async () => null);

      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((u: string) => {
          throw new Error(`REDIRECT:${u}`);
        }),
        notFound: vi.fn(() => {
          throw new Error("NOT_FOUND");
        }),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {},
          user: { id: "user-1" },
          error: null,
        })),
      }));
      vi.doMock("@/features/projects/service", () => ({
        getProjectById: getProjectByIdSpy,
        getProjectFeatures: vi.fn(async () => []),
        getProjectBugs: vi.fn(async () => []),
      }));
      vi.doMock("@/features/applications/service", () => ({
        getApplicationById: getApplicationByIdSpy,
        getApplicationActivity: vi.fn(async () => []),
        getInterviewRounds: vi.fn(async () => []),
      }));

      const { default: ProjectDetailPage } = await import("@/app/(app)/projects/[id]/page");
      const { default: ApplicationDetailPage } = await import("@/app/(app)/applications/[id]/page");

      // Malformed IDs never touch service/DB queries
      await expect(
        ProjectDetailPage({
          params: Promise.resolve({ id: "not-a-uuid" }),
          searchParams: Promise.resolve({}),
        })
      ).rejects.toThrow("NOT_FOUND");
      expect(getProjectByIdSpy).not.toHaveBeenCalled();

      await expect(
        ApplicationDetailPage({
          params: Promise.resolve({ id: "bad-id-123" }),
        })
      ).rejects.toThrow("NOT_FOUND");
      expect(getApplicationByIdSpy).not.toHaveBeenCalled();

      // Valid-but-nonexistent UUID queries DB once then calls notFound()
      const validMissingUuid = "00000000-0000-4000-8000-000000000099";
      await expect(
        ProjectDetailPage({
          params: Promise.resolve({ id: validMissingUuid }),
          searchParams: Promise.resolve({}),
        })
      ).rejects.toThrow("NOT_FOUND");
      expect(getProjectByIdSpy).toHaveBeenCalledTimes(1);

      await expect(
        ApplicationDetailPage({
          params: Promise.resolve({ id: validMissingUuid }),
        })
      ).rejects.toThrow("NOT_FOUND");
      expect(getApplicationByIdSpy).toHaveBeenCalledTimes(1);

      // Genuine database error on a valid UUID is NOT masked as 404
      getProjectByIdSpy.mockRejectedValueOnce(new Error("Connection refused"));
      await expect(
        ProjectDetailPage({
          params: Promise.resolve({ id: validMissingUuid }),
          searchParams: Promise.resolve({}),
        })
      ).rejects.toThrow("Connection refused");

      vi.doUnmock("@/features/applications/service");
      vi.doUnmock("@/features/projects/service");
      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/navigation");
      vi.resetModules();
    });

    it("renders Question Not Found without querying DB for malformed UUID on /interview-questions/[id]", async () => {
      vi.resetModules();
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");
      const getQuestionByIdSpy = vi.fn(async () => null);

      vi.doMock("next/navigation", () => ({
        redirect: vi.fn((u: string) => {
          throw new Error(`REDIRECT:${u}`);
        }),
      }));
      vi.doMock("next/link", () => ({
        default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
          React.createElement("a", { href, ...rest }, children),
      }));
      vi.doMock("@/lib/supabase/server", () => ({
        getRequestUser: vi.fn(async () => ({
          supabase: {},
          user: { id: "user-1" },
          error: null,
        })),
      }));
      vi.doMock("@/features/interview/service", () => ({
        getQuestionById: getQuestionByIdSpy,
      }));

      const { default: QuestionDetailPage } = await import(
        "@/app/(app)/interview-questions/[id]/page"
      );

      const htmlMalformed = renderToStaticMarkup(
        await QuestionDetailPage({ params: Promise.resolve({ id: "malformed-slug" }) })
      );
      expect(htmlMalformed).toContain("Question Not Found");
      expect(getQuestionByIdSpy).not.toHaveBeenCalled();

      const htmlMissing = renderToStaticMarkup(
        await QuestionDetailPage({
          params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000099" }),
        })
      );
      expect(htmlMissing).toContain("Question Not Found");
      expect(getQuestionByIdSpy).toHaveBeenCalledTimes(1);

      vi.doUnmock("@/features/interview/service");
      vi.doUnmock("@/lib/supabase/server");
      vi.doUnmock("next/link");
      vi.doUnmock("next/navigation");
      vi.resetModules();
    });
  });
});
