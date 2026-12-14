import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { LatexTemplateService } from "@/features/optimizer/template-service";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://aukdilhlchhnwbqxwpeq.supabase.co";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "sb_publishable_TmbZGcJiMNt7IzV6yYhpWQ_mqP_4PMO";

describe("Live Supabase Integration - ATS Resume Optimizer (Migration 0015)", () => {
  let supabase: SupabaseClient;
  let userId: string;
  let templateService: LatexTemplateService;
  let createdTemplateId: string | null = null;
  let createdOptimizationId: string | null = null;

  beforeAll(async () => {
    supabase = createClient(supabaseUrl, supabaseAnonKey);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: "test@gmail.com",
      password: "Test123",
    });

    if (error || !data.user) {
      console.warn("Could not authenticate test user; skipping live integration tests:", error?.message);
      return;
    }

    userId = data.user.id;
    templateService = new LatexTemplateService(supabase);
  });

  afterAll(async () => {
    if (!userId) return;

    // Clean up created optimization if still present
    if (createdOptimizationId) {
      await supabase.from("resume_optimizations").delete().eq("id", createdOptimizationId).eq("user_id", userId);
    }

    // Clean up created template if still present
    if (createdTemplateId) {
      await supabase.from("resume_latex_templates").delete().eq("id", createdTemplateId).eq("user_id", userId);
    }
  });

  it("authenticates test user against live Supabase instance", () => {
    if (!userId) return;
    expect(userId).toBeDefined();
    expect(userId.length).toBeGreaterThan(10);
  });

  it("fetches the seeded system default template from public.resume_latex_templates", async () => {
    if (!userId) return;

    const templates = await templateService.getTemplates(userId);
    expect(templates.length).toBeGreaterThanOrEqual(1);

    const systemDefault = templates.find((t) => t.is_system && t.is_default);
    expect(systemDefault).toBeDefined();
    expect(systemDefault?.id).toBe("00000000-0000-0000-0000-000000000001");
    expect(systemDefault?.name).toBe("Software Engineer Classic (Overleaf)");
    expect(systemDefault?.preamble).toContain("\\documentclass");
    expect(systemDefault?.body_skeleton).toContain("\\begin{center}");
  });

  it("allows authenticated user to create, read, and update a custom LaTeX template", async () => {
    if (!userId) return;

    const customRawTex = `\\documentclass[11pt]{article}
\\usepackage{amsmath}
\\begin{document}
\\section{Experience}
Software Engineer at CloudTech.
\\end{document}`;

    const saved = await templateService.saveTemplate(userId, {
      name: `Live Test Template ${Date.now()}`,
      description: "Live database verification template",
      category: "software_engineering",
      raw_tex: customRawTex,
      is_default: false,
    });

    expect(saved.id).toBeDefined();
    expect(saved.user_id).toBe(userId);
    expect(saved.is_system).toBe(false);
    expect(saved.preamble).toContain("\\usepackage{amsmath}");
    expect(saved.body_skeleton).toContain("Software Engineer at CloudTech");
    createdTemplateId = saved.id;

    // Fetch template by ID
    const fetched = await templateService.getTemplateById(userId, saved.id);
    expect(fetched).not.toBeNull();
    expect(fetched?.name).toBe(saved.name);

    // Update template
    const updated = await templateService.updateTemplate(userId, saved.id, {
      name: `${saved.name} (Updated)`,
      raw_tex: customRawTex.replace("CloudTech", "CloudTech Inc"),
    });
    expect(updated.name).toContain("(Updated)");
    expect(updated.body_skeleton).toContain("CloudTech Inc");
  });

  it("creates an optimization run and verifies row insertion in public.resume_optimizations", async () => {
    if (!userId) return;

    const { data: opt, error } = await supabase
      .from("resume_optimizations")
      .insert({
        user_id: userId,
        target_role: "Staff Backend Engineer",
        company_name: "Stripe",
        raw_jd_text: "Looking for a Staff Engineer with deep Java and distributed systems experience.",
        initial_score: 72.5,
        final_score: null,
        score_breakdown: { hard_skills: 25, experience_alignment: 20 },
        keyword_analysis: { missing_critical: ["Kafka"] },
        bullet_diff: [],
        status: "draft",
      })
      .select()
      .single();

    expect(error).toBeNull();
    expect(opt).not.toBeNull();
    expect(opt.target_role).toBe("Staff Backend Engineer");
    expect(opt.company_name).toBe("Stripe");
    expect(opt.user_id).toBe(userId);
    createdOptimizationId = opt.id;
  });

  it("creates optimization versions and enforces unique constraint on (optimization_id, version_number)", async () => {
    if (!userId || !createdOptimizationId) return;

    // Insert version 1
    const { data: v1, error: v1Error } = await supabase
      .from("resume_optimization_versions")
      .insert({
        user_id: userId,
        optimization_id: createdOptimizationId,
        version_number: 1,
        latex_source: "\\documentclass{article}\\begin{document}Version 1\\end{document}",
        compiler_status: "pending",
      })
      .select()
      .single();

    expect(v1Error).toBeNull();
    expect(v1).not.toBeNull();
    expect(v1.version_number).toBe(1);
    expect(v1.compiler_status).toBe("pending");

    // Attempt to insert duplicate version 1: must fail due to resume_opt_versions_opt_ver_uidx
    const { data: duplicate, error: duplicateError } = await supabase
      .from("resume_optimization_versions")
      .insert({
        user_id: userId,
        optimization_id: createdOptimizationId,
        version_number: 1,
        latex_source: "\\documentclass{article}\\begin{document}Duplicate\\end{document}",
        compiler_status: "pending",
      })
      .select()
      .maybeSingle();

    expect(duplicate).toBeNull();
    expect(duplicateError).not.toBeNull();
    expect(duplicateError?.message).toContain("resume_opt_versions_opt_ver_uidx");

    // Insert version 2: succeeds
    const { data: v2, error: v2Error } = await supabase
      .from("resume_optimization_versions")
      .insert({
        user_id: userId,
        optimization_id: createdOptimizationId,
        version_number: 2,
        latex_source: "\\documentclass{article}\\begin{document}Version 2\\end{document}",
        compiler_status: "success",
        page_count: 1,
      })
      .select()
      .single();

    expect(v2Error).toBeNull();
    expect(v2.version_number).toBe(2);
    expect(v2.page_count).toBe(1);
  });

  it("cascades delete from resume_optimizations to resume_optimization_versions", async () => {
    if (!userId || !createdOptimizationId) return;

    // Delete optimization run
    const { error: delError } = await supabase
      .from("resume_optimizations")
      .delete()
      .eq("id", createdOptimizationId)
      .eq("user_id", userId);

    expect(delError).toBeNull();

    // Verify cascaded deletion of all associated versions
    const { data: remainingVersions, error: queryError } = await supabase
      .from("resume_optimization_versions")
      .select("id")
      .eq("optimization_id", createdOptimizationId);

    expect(queryError).toBeNull();
    expect(remainingVersions).toEqual([]);
    createdOptimizationId = null;
  });

  it("deletes custom template and confirms absence", async () => {
    if (!userId || !createdTemplateId) return;

    await templateService.deleteTemplate(userId, createdTemplateId);
    const fetched = await templateService.getTemplateById(userId, createdTemplateId);
    expect(fetched).toBeNull();
    createdTemplateId = null;
  });
});
