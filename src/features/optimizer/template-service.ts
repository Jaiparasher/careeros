import { SupabaseClient } from "@supabase/supabase-js";
import {
  SaveLatexTemplateInput,
  ResumeLatexTemplateRow,
} from "./schema";
import { splitLatexDocument } from "./latex-utils";

export class LatexTemplateService {
  constructor(private supabase: SupabaseClient) {}

  /**
   * Saves or creates a user's master Overleaf LaTeX resume template.
   * Deterministically splits the raw .tex into locked preamble and editable body.
   */
  async saveTemplate(
    userId: string,
    input: SaveLatexTemplateInput
  ): Promise<ResumeLatexTemplateRow> {
    const split = splitLatexDocument(input.raw_tex);

    // If marked as default, clear existing default templates for this user
    if (input.is_default) {
      await this.supabase
        .from("resume_latex_templates")
        .update({ is_default: false })
        .eq("user_id", userId);
    }

    const payload = {
      user_id: userId,
      name: input.name,
      description: input.description || null,
      category: input.category,
      raw_tex: input.raw_tex,
      preamble: split.preamble,
      body_skeleton: split.body,
      is_default: Boolean(input.is_default),
      is_system: false,
    };

    const { data, error } = await this.supabase
      .from("resume_latex_templates")
      .insert(payload)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to save LaTeX template: ${error?.message || "Unknown error"}`);
    }

    return this.mapTemplateRow(data);
  }

  /**
   * Updates an existing user-owned custom LaTeX template.
   */
  async updateTemplate(
    userId: string,
    templateId: string,
    input: Partial<SaveLatexTemplateInput>
  ): Promise<ResumeLatexTemplateRow> {
    const existing = await this.getTemplateById(userId, templateId);
    if (!existing || existing.is_system) {
      throw new Error("Template not found or access denied.");
    }

    const payload: Record<string, unknown> = {};
    if (input.name !== undefined) payload.name = input.name;
    if (input.description !== undefined) payload.description = input.description;
    if (input.category !== undefined) payload.category = input.category;
    if (input.raw_tex !== undefined) {
      const split = splitLatexDocument(input.raw_tex);
      payload.raw_tex = input.raw_tex;
      payload.preamble = split.preamble;
      payload.body_skeleton = split.body;
    }
    if (input.is_default !== undefined) {
      if (input.is_default) {
        await this.supabase
          .from("resume_latex_templates")
          .update({ is_default: false })
          .eq("user_id", userId);
      }
      payload.is_default = Boolean(input.is_default);
    }

    const { data, error } = await this.supabase
      .from("resume_latex_templates")
      .update(payload)
      .eq("id", templateId)
      .eq("user_id", userId)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to update LaTeX template: ${error?.message || "Unknown error"}`);
    }

    return this.mapTemplateRow(data);
  }

  /**
   * Fetches all accessible templates: the user's custom templates plus system defaults.
   */
  async getTemplates(userId: string): Promise<ResumeLatexTemplateRow[]> {
    const { data, error } = await this.supabase
      .from("resume_latex_templates")
      .select("*")
      .or(`user_id.eq.${userId},is_system.eq.true`)
      .order("created_at", { ascending: false });

    if (error) {
      throw new Error(`Failed to fetch LaTeX templates: ${error.message}`);
    }

    const templates = (data || []).map((row) => this.mapTemplateRow(row));

    // Sort: user default first, then user templates, then system templates
    return templates.sort((a, b) => {
      if (a.is_default && !b.is_default) return -1;
      if (!a.is_default && b.is_default) return 1;
      if (!a.is_system && b.is_system) return -1;
      if (a.is_system && !b.is_system) return 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }

  /**
   * Fetches a single template by ID.
   */
  async getTemplateById(
    userId: string,
    templateId: string
  ): Promise<ResumeLatexTemplateRow | null> {
    const { data, error } = await this.supabase
      .from("resume_latex_templates")
      .select("*")
      .eq("id", templateId)
      .or(`user_id.eq.${userId},is_system.eq.true`)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return this.mapTemplateRow(data);
  }

  /**
   * Retrieves the user's designated default template, or falls back to system starter.
   */
  async getDefaultTemplate(userId: string): Promise<ResumeLatexTemplateRow | null> {
    // 1. Try user's custom default template first
    const { data: userDefault } = await this.supabase
      .from("resume_latex_templates")
      .select("*")
      .eq("user_id", userId)
      .eq("is_default", true)
      .maybeSingle();

    if (userDefault) {
      return this.mapTemplateRow(userDefault);
    }

    // 2. Fall back to system default template
    const { data: systemDefault } = await this.supabase
      .from("resume_latex_templates")
      .select("*")
      .eq("is_system", true)
      .limit(1)
      .maybeSingle();

    if (systemDefault) {
      return this.mapTemplateRow(systemDefault);
    }

    return null;
  }

  /**
   * Designates a template as the user's primary default.
   */
  async setDefaultTemplate(userId: string, templateId: string): Promise<boolean> {
    // Verify template exists and belongs to user
    const template = await this.getTemplateById(userId, templateId);
    if (!template) {
      throw new Error("Template not found or access denied.");
    }

    // Clear previous defaults for this user
    await this.supabase
      .from("resume_latex_templates")
      .update({ is_default: false })
      .eq("user_id", userId);

    // System templates belong to no user (user_id is NULL); clearing user custom defaults reverts to system starter cleanly.
    if (template.is_system) {
      return true;
    }

    // Set new default on user-owned custom template
    const { error } = await this.supabase
      .from("resume_latex_templates")
      .update({ is_default: true })
      .eq("id", templateId)
      .eq("user_id", userId);

    if (error) {
      throw new Error(`Failed to set default template: ${error.message}`);
    }

    return true;
  }

  /**
   * Deletes a user's custom template. System templates cannot be deleted.
   */
  async deleteTemplate(userId: string, templateId: string): Promise<boolean> {
    const template = await this.getTemplateById(userId, templateId);
    if (!template) {
      throw new Error("Template not found or access denied.");
    }

    if (template.is_system) {
      throw new Error("System default templates cannot be deleted.");
    }

    const { error } = await this.supabase
      .from("resume_latex_templates")
      .delete()
      .eq("id", templateId)
      .eq("user_id", userId);

    if (error) {
      throw new Error(`Failed to delete template: ${error.message}`);
    }

    return true;
  }

  private mapTemplateRow(row: Record<string, unknown>): ResumeLatexTemplateRow {
    return {
      id: String(row.id),
      user_id: row.user_id ? String(row.user_id) : null,
      name: String(row.name),
      description: row.description ? String(row.description) : null,
      category: String(row.category || "software_engineering"),
      raw_tex: String(row.raw_tex),
      preamble: String(row.preamble),
      body_skeleton: String(row.body_skeleton),
      is_default: Boolean(row.is_default),
      is_system: Boolean(row.is_system),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }
}
