import "server-only";

import { z } from "zod";
import { geminiService, AiServiceError } from "@/features/ai/gemini-service";
import { extractMetricTokens } from "./ats-scorer";
import { validateNoUnresolvedPlaceholders } from "./placeholder-validator";
import { splitLatexDocument, recombineLatexDocument } from "./latex-utils";

export const MAX_COMPACTION_ATTEMPTS = 2;

/**
 * Zod validation schema for content compactor response
 */
export const compactedBodyResponseSchema = z.object({
  compactedBody: z
    .string()
    .min(20, "Compacted LaTeX body is too short or truncated")
    .max(50_000, "Compacted LaTeX body exceeds maximum allowed size"),
});

export interface ContentCompactionParams {
  originalTex: string;
  attemptNumber: 1 | 2;
  targetRole?: string;
  companyName?: string;
  criticalKeywords?: string[];
  linesToSave?: number;
}

export interface ContentCompactionResult {
  success: boolean;
  compactedTex?: string;
  compactedBody?: string;
  attemptNumber: number;
  linesSavedEstimate?: number;
  validationErrors?: string[];
}

/**
 * Extracts date expressions commonly present in resumes
 * (e.g. "Aug 2018 -- May 2022", "July 2022 -- Present", "2021 -- 2023")
 */
export function extractResumeDates(text: string): string[] {
  if (!text) return [];
  const monthPattern = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  const endpointPattern = `(?:${monthPattern}\\.?\\s+\\d{4}|\\d{4}|${monthPattern}\\.?)`;
  const rightEndpointPattern = `(?:${endpointPattern}|Present|Current)`;
  const dateRegex = new RegExp(
    `\\b${endpointPattern}\\s*(?:--|[-–—]|to)\\s*${rightEndpointPattern}\\b`,
    "gi"
  );
  const matches = text.match(dateRegex) || [];
  return Array.from(new Set(matches.map((d) => d.trim())));
}

/**
 * Extracts organization and heading entities from LaTeX macros
 * (e.g. \resumeSubheading{Company Name}{Location}{Title}{Date})
 */
export function extractResumeEntities(text: string): string[] {
  if (!text) return [];
  const entities: string[] = [];

  // Match first argument of \resumeSubheading{Employer}{...}
  const subheadingRegex = /\\resumeSubheading\s*\{([^}]+)\}/gi;
  let match: RegExpExecArray | null;
  while ((match = subheadingRegex.exec(text)) !== null) {
    if (match[1].trim()) entities.push(match[1].trim());
  }

  // Match first argument of \resumeProjectHeading{\textbf{Project Name}...}
  const projectRegex = /\\resumeProjectHeading\s*\{([^}]+)\}/gi;
  while ((match = projectRegex.exec(text)) !== null) {
    const raw = match[1].replace(/\\textbf\{([^}]+)\}/g, "$1").trim();
    if (raw) entities.push(raw.split("|")[0].trim());
  }

  return Array.from(new Set(entities));
}

/**
 * Extracts image targets from \includegraphics commands
 */
export function extractImageTargets(text: string): string[] {
  if (!text) return [];
  const imgRegex = /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/gi;
  const targets: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(text)) !== null) {
    if (match[1].trim()) targets.push(match[1].trim());
  }
  return Array.from(new Set(targets));
}

/**
 * Validates compacted LaTeX body against strict authenticity, keyword,
 * metric, image, entity, and formatting preservation rules.
 */
export function validateCompactedBody(
  originalBody: string,
  compactedBody: string,
  criticalKeywords: string[] = []
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  // 1. Minimum reasonable content length check (must be at least 65% of original for realistic bodies)
  if (originalBody.length >= 50 && compactedBody.length < originalBody.length * 0.65) {
    errors.push(
      `Compacted body is excessively shortened (${compactedBody.length} chars vs original ${originalBody.length} chars, < 65%). Risk of deleted sections.`
    );
  }

  // 2. Reject preamble injection or environment wrappers
  if (compactedBody.includes("\\documentclass") || compactedBody.includes("\\usepackage")) {
    errors.push("Compacted body contains preamble commands (\\documentclass, \\usepackage). Preamble must remain isolated.");
  }
  if (compactedBody.includes("\\begin{document}") || compactedBody.includes("\\end{document}")) {
    errors.push("Compacted body contains document boundary wrappers.");
  }

  // 3. Reject forbidden formatting adjustments (cannot alter spacing or geometry to force 1 page)
  const forbiddenFormatting = [
    "\\topmargin",
    "\\textheight",
    "\\parskip",
    "\\parsep",
    "\\itemsep",
    "\\baselinestretch",
    "\\titlespacing",
    "\\geometry",
  ];
  for (const cmd of forbiddenFormatting) {
    if (compactedBody.includes(cmd) && !originalBody.includes(cmd)) {
      errors.push(`Compacted body introduced forbidden layout override: '${cmd}'. Layout must be preserved.`);
    }
  }

  // 4. Metric Preservation: all quantified numbers from original must remain present
  const originalMetrics = extractMetricTokens(originalBody);
  const compactedNormalizedMetrics = compactedBody.replace(/\\%/g, "%").toLowerCase();
  const compactedLower = compactedBody.toLowerCase();
  const missingMetrics: string[] = [];
  for (const metric of originalMetrics) {
    if (!compactedNormalizedMetrics.includes(metric)) {
      missingMetrics.push(metric);
    }
  }
  if (missingMetrics.length > 0) {
    errors.push(
      `Compacted content dropped ${missingMetrics.length} quantified metric(s): ${missingMetrics.slice(0, 4).join(", ")}. Metrics must be preserved exactly.`
    );
  }

  // 5. Date Preservation: all date ranges from original must remain present
  const originalDates = extractResumeDates(originalBody);
  const missingDates: string[] = [];
  for (const date of originalDates) {
    if (!compactedBody.includes(date)) {
      missingDates.push(date);
    }
  }
  if (missingDates.length > 0) {
    errors.push(
      `Compacted content dropped ${missingDates.length} employment/education date(s): ${missingDates.join(", ")}.`
    );
  }

  // 6. Entity Preservation: employers and degree institutions must remain present
  const originalEntities = extractResumeEntities(originalBody);
  const missingEntities: string[] = [];
  for (const entity of originalEntities) {
    // If original entity is not in compacted body
    if (!compactedBody.includes(entity)) {
      missingEntities.push(entity);
    }
  }
  if (missingEntities.length > 0) {
    errors.push(
      `Compacted content removed ${missingEntities.length} employer/institution heading(s): ${missingEntities.join(", ")}.`
    );
  }

  // 7. Image Asset Preservation: all \includegraphics targets must remain present
  const originalImages = extractImageTargets(originalBody);
  const compactedImages = new Set(extractImageTargets(compactedBody));
  for (const img of originalImages) {
    if (!compactedImages.has(img)) {
      errors.push(`Compacted content removed template image asset: '\\includegraphics{${img}}'.`);
    }
  }

  // 8. Core ATS Keywords Preservation
  if (criticalKeywords.length > 0) {
    const originalLower = originalBody.toLowerCase();
    const missingKeywords: string[] = [];
    for (const kw of criticalKeywords) {
      const kwLower = kw.toLowerCase();
      // Only enforce keywords that were actually present in the original body
      if (originalLower.includes(kwLower) && !compactedLower.includes(kwLower)) {
        missingKeywords.push(kw);
      }
    }
    if (missingKeywords.length > 0) {
      errors.push(
        `Compacted content dropped ${missingKeywords.length} critical ATS keyword(s): ${missingKeywords.join(", ")}.`
      );
    }
  }

  // 9. Placeholder Hard Gate: no unresolved bracketed placeholders allowed
  const placeholderCheck = validateNoUnresolvedPlaceholders(compactedBody);
  if (!placeholderCheck.valid) {
    errors.push(
      `Compacted content introduced unresolved placeholders: ${placeholderCheck.matches.map((m) => m.placeholder).join(", ")}.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Executes a single safe content-compaction pass using Gemini.
 * Strictly adheres to 2-attempt bound, preamble immutability,
 * and zero formatting modifications.
 */
export async function compactContentForPageFit(
  params: ContentCompactionParams
): Promise<ContentCompactionResult> {
  const {
    originalTex,
    attemptNumber,
    targetRole = "Software Engineer",
    companyName = "Target Company",
    criticalKeywords = [],
    linesToSave = attemptNumber === 1 ? 5 : 3,
  } = params;

  if (attemptNumber > MAX_COMPACTION_ATTEMPTS) {
    return {
      success: false,
      attemptNumber,
      validationErrors: [
        `Maximum compaction attempts (${MAX_COMPACTION_ATTEMPTS}) exceeded. Preserving latest successfully compiled artifact.`,
      ],
    };
  }

  // 1. Split document cleanly
  const { preamble, body, hasDocumentBoundary } = splitLatexDocument(originalTex);
  if (!hasDocumentBoundary || !body.trim()) {
    return {
      success: false,
      attemptNumber,
      validationErrors: [
        "Cannot compact document: explicit \\begin{document} and \\end{document} boundaries required.",
      ],
    };
  }

  // 2. Build precision content compaction prompt
  const prompt = `You are a precision LaTeX resume content compactor for senior engineering candidates.
The current resume is slightly longer than 1 page and spilled onto page 2.

YOUR OBJECTIVE:
Shorten the document body by approximately ${linesToSave} lines so that the compiled PDF fits on EXACTLY ONE PAGE.

NON-NEGOTIABLE SAFETY CONSTRAINTS:
1. OUTPUT ONLY THE COMPACTED LaTeX BODY (between \\begin{document} and \\end{document}).
2. DO NOT INCLUDE PREAMBLE, \\documentclass, \\usepackage, OR \\begin{document}/\\end{document}.
3. PRESERVE EVERY employer, job title, date, degree, school, certification, and project heading.
4. PRESERVE ALL QUANTIFIED NUMBERS AND METRICS EXACTLY (e.g. '15+', '99.98%', '450ms to 95ms', '2M+ accounts', '500K+ requests'). NEVER DROP OR ALTER ANY NUMERICAL METRIC!
5. PRESERVE ALL CORE TECHNICAL KEYWORDS (e.g. ${criticalKeywords.slice(0, 8).join(", ") || "Java, Spring Boot, Microservices, PostgreSQL"}).
6. PRESERVE ALL \\includegraphics COMMANDS, paths, and options exactly.
7. DO NOT MODIFY FORMATTING SETTINGS: Never change margins, \\parskip, \\parsep, \\itemsep, \\baselinestretch, or font sizes.
8. HOW TO SHORTEN:
   - Make bullet points more concise by removing wordy phrasing and passive filler words.
   - Tighten verbose descriptions into punchy impact statements.
   - Combine two short related bullet points into one where natural.
   - Trim minor low-signal bullet points while keeping all high-impact achievements.

Target Role: ${targetRole}
Target Company: ${companyName}

CURRENT BODY TO COMPACT:
<editable_body>
${body}
</editable_body>

Output ONLY the raw LaTeX body.`;

  try {
    const aiResponse = await geminiService.generateContent({
      prompt,
      systemInstruction:
        "You are an expert technical resume editor. Condense LaTeX resume bodies to fit 1 page by tightening phrasing and eliminating redundancy while preserving 100% of factual achievements, metrics, dates, and keywords. Output ONLY the raw LaTeX body.",
      temperature: 0.15,
      maxOutputTokens: 8192,
      maxPromptLength: 35_000,
    });

    let rawCompacted = aiResponse.text.trim();

    // Strip markdown code fences if wrapped
    const fenceMatch = rawCompacted.match(/```(?:latex|tex)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch) {
      rawCompacted = fenceMatch[1].trim();
    }

    // Strip accidental \begin{document} / \end{document}
    rawCompacted = rawCompacted.replace(/^\\begin\{document\}\s*/i, "");
    rawCompacted = rawCompacted.replace(/\s*\\end\{document\}$/i, "").trim();

    // Validate with Zod
    const schemaValidation = compactedBodyResponseSchema.safeParse({
      compactedBody: rawCompacted,
    });
    if (!schemaValidation.success) {
      return {
        success: false,
        attemptNumber,
        validationErrors: schemaValidation.error.issues.map((i) => i.message),
      };
    }

    const validatedBody = schemaValidation.data.compactedBody;

    // Structured domain validation (metrics, dates, entities, images, keywords, placeholders)
    const domainCheck = validateCompactedBody(body, validatedBody, criticalKeywords);
    if (!domainCheck.valid) {
      return {
        success: false,
        attemptNumber,
        validationErrors: domainCheck.errors,
      };
    }

    // Recombine with original pristine preamble
    const recombined = recombineLatexDocument(preamble, validatedBody);

    // Byte-for-byte preamble immutability check
    const verifySplit = splitLatexDocument(recombined);
    if (verifySplit.preamble !== preamble) {
      return {
        success: false,
        attemptNumber,
        validationErrors: [
          "Preamble integrity violation: original preamble was mutated during content compaction. Compaction rejected.",
        ],
      };
    }

    return {
      success: true,
      compactedTex: recombined,
      compactedBody: validatedBody,
      attemptNumber,
      linesSavedEstimate: linesToSave,
    };
  } catch (err: unknown) {
    const msg = err instanceof AiServiceError ? err.message : err instanceof Error ? err.message : String(err);
    return {
      success: false,
      attemptNumber,
      validationErrors: [`AI content compaction failed: ${msg}`],
    };
  }
}
