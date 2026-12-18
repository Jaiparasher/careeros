import { describe, it, expect, afterAll } from "vitest";
import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { deleteOwnAccount } from "@/features/profile/service";
import { saveInitialProfile, getSeedProfileDefaults } from "@/features/profile/service";
import { ResumeService } from "@/features/resumes/service";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

describe("Live Supabase Integration - Self-Service Account Deletion (Migration 0022)", () => {
  let userClient: SupabaseClient | null = null;
  let userId: string | null = null;
  let email = "";
  const password = `DelTest!${Date.now()}Aa`;
  let deletedCleanly = false;

  afterAll(async () => {
    // Safety cleanup if an intermediate assertion failed before deleteOwnAccount ran
    if (!deletedCleanly && userClient && userId) {
      await deleteOwnAccount(userClient, userId).catch(() => {});
    }
  });

  it("creates a disposable user with profile, study planner RESTRICT/NO ACTION rows, and private storage files, then deletes the entire account", async () => {
    if (!supabaseUrl || !supabaseAnonKey) {
      console.warn("Skipping live delete-account test: Supabase URL or anon key missing.");
      return;
    }

    const rawClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false },
    });

    email = `delete_qa_${Date.now()}_${Math.floor(Math.random() * 10000)}@careeros-audit.com`;

    const signUpRes = await rawClient.auth.signUp({ email, password });
    expect(signUpRes.error).toBeNull();

    if (!signUpRes.data.session || !signUpRes.data.user) {
      console.warn(
        "Skipping live delete-account assertion: Supabase email confirmation required on signUp."
      );
      return;
    }

    userId = signUpRes.data.user.id;
    userClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false },
      global: {
        headers: {
          Authorization: `Bearer ${signUpRes.data.session.access_token}`,
        },
      },
    });

    // 1. Create profile (which also seeds learning modules)
    const profileRes = await saveInitialProfile(userClient, userId, getSeedProfileDefaults());
    expect(profileRes.created).toBe(true);

    // 2. Insert study_plans -> study_tasks (ON DELETE RESTRICT) -> study_sessions (ON DELETE NO ACTION)
    const startDate = "2026-12-16";
    const endDate = "2027-01-14";
    const { data: plan, error: planErr } = await userClient
      .from("study_plans")
      .insert({
        user_id: userId,
        name: "QA Delete Account Plan",
        plan_type: "30_day_sprint",
        starts_on: startDate,
        target_ends_on: endDate,
        daily_available_minutes: 120,
        status: "active",
      })
      .select("id")
      .single();
    expect(planErr).toBeNull();
    expect(plan?.id).toBeDefined();

    const { data: task, error: taskErr } = await userClient
      .from("study_tasks")
      .insert({
        user_id: userId,
        study_plan_id: plan!.id,
        title: "QA Delete Verification Task",
        category: "java",
        planned_for: startDate,
        estimated_minutes: 30,
        priority: "normal",
        status: "pending",
      })
      .select("id")
      .single();
    expect(taskErr).toBeNull();
    expect(task?.id).toBeDefined();

    const { error: sessionErr } = await userClient.from("study_sessions").insert({
      user_id: userId,
      task_id: task!.id,
      category: "java",
      started_at: new Date().toISOString(),
      duration_minutes: 30,
    });
    expect(sessionErr).toBeNull();

    // 3. Upload a valid PDF into 'career-files' via ResumeService
    const resumeService = new ResumeService(userClient);
    const pdfBytes = Buffer.from(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R>>endobj\nxref\n0 4\ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n0\n%%EOF"
    );
    const uploadedResume = await resumeService.uploadResume(
      userId,
      pdfBytes,
      "qa-delete-account.pdf",
      "application/pdf",
      pdfBytes.length,
      {
        version_label: "Delete QA v1",
        is_primary: true,
      }
    );
    expect(uploadedResume.storage_path).toContain(userId);

    // 4. Create optimization + ready asset in 'optimizer-assets' (tests Migration 0018 cascade cleanup trigger)
    const { data: opt, error: optErr } = await userClient
      .from("resume_optimizations")
      .insert({
        user_id: userId,
        target_role: "Java Backend Engineer",
        company_name: "Delete Test Corp",
        raw_jd_text: "Java and Spring Boot role for account deletion cascade test.",
      })
      .select("id")
      .single();
    expect(optErr).toBeNull();

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const assetId = crypto.randomUUID();
    const assetPath = `${userId}/${opt!.id}/${assetId}/avatar.png`;
    const { error: uploadAssetErr } = await userClient.storage
      .from("optimizer-assets")
      .upload(assetPath, pngBytes, { contentType: "image/png" });
    expect(uploadAssetErr).toBeNull();

    const { error: insertAssetErr } = await userClient.from("resume_optimization_assets").insert({
      id: assetId,
      user_id: userId,
      optimization_id: opt!.id,
      original_filename: "avatar.png",
      sanitized_reference: "avatar.png",
      mime_type: "image/png",
      file_size_bytes: pngBytes.length,
      storage_bucket: "optimizer-assets",
      storage_path: assetPath,
      sha256_checksum: "0".repeat(64),
      status: "ready",
    });
    expect(insertAssetErr).toBeNull();

    // 5. Execute self-service account deletion
    const deleteResult = await deleteOwnAccount(userClient, userId);
    expect(deleteResult).toEqual({ success: true });
    deletedCleanly = true;

    // 6. Verify user credentials no longer authenticate
    const verifyLogin = await rawClient.auth.signInWithPassword({ email, password });
    expect(verifyLogin.data.user).toBeNull();
    expect(verifyLogin.error).not.toBeNull();
  }, 45000);
});
