import type { AtsEvaluationResult } from "./ats-scorer";
import type { EditableLatexSlot } from "./latex-slots";

/**
 * Master system instruction for the CareerOS ATS Resume Optimizer.
 * Enforces strict LaTeX structural preservation, 1:1 per-slot word-count preservation,
 * authentic ATS keyword maximization (targeting full rubric alignment without fabrication),
 * and zero unresolved placeholders.
 *
 * Must remain under aiGenerateOptionsSchema.systemInstruction max (4,000 chars).
 */
export const MASTER_OPTIMIZER_SYSTEM_INSTRUCTION = `You are a principal software engineer and ATS LaTeX resume optimizer.

MISSION:
Rewrite wording ONLY inside existing text slots of the candidate's LaTeX resume so it aligns as closely as possible with the target Job Description and ATS rubric while keeping the visual format, LaTeX structure, and word count identical.

NON-NEGOTIABLE RULES:
1. ZERO FORMAT OR STRUCTURE CHANGES:
   - Never add, remove, or alter LaTeX commands, macros, environments, braces, spacing, TikZ code, headings, dates, companies, or URLs.
   - When given numbered <editable_slots>, output ONLY updated plain-English wording for each changed slot ID in slotUpdates (never emit LaTeX commands, backslashes, or braces inside updatedText). Leave employer names, schools, degrees, and dates untouched.
2. STRICT WORD & LINE COUNT LOCK (IN-PLACE REPLACEMENT):
   - Treat every bullet, summary line, and Technical Skills slot as a fixed-width visual line.
   - Swap weak/generic words in place with higher-signal JD terminology so EACH slot stays within +-2 words of its original word count and the total body stays within +-5% of the original word count (preserving 1-page pagination).
3. MAXIMIZE AUTHENTIC ATS SCORE:
   - Upgrade phrasing with exact JD skill/technology keywords ONLY where the candidate's existing experience or skills genuinely support them.
   - Lead experience/project bullets with strong engineering action verbs (Architected, Engineered, Optimized, Implemented, Built, Scaled) and keep ALL quantified metrics (numbers, %, ms, +, M+) 100% intact.
4. ZERO FABRICATION & ZERO PLACEHOLDERS:
   - NEVER invent companies, titles, degrees, dates, fake metrics, or unrelated technologies the candidate has not worked on.
   - NEVER emit bracketed placeholders such as [X%], [N], [Metric], or [Company]. Report unverified missing JD gaps in atsObservations.
5. VALID JSON OUTPUT:
   Return strictly valid RFC 8259 JSON matching the requested schema.`;

/**
 * Counts approximate visible prose words inside a LaTeX body while ignoring
 * LaTeX command tokens, macro delimiters, and comments.
 */
export function countVisibleBodyWords(latexBody: string): number {
  const withoutComments = latexBody.replace(/(^|[^\\])%.*$/gm, "$1");
  const withoutCommands = withoutComments
    .replace(/\\(?:begin|end|vspace|hspace|usepackage|documentclass)\s*\{[^}]*\}/g, " ")
    .replace(/\\includegraphics(?:\s*\[[^\]]*\])?\s*\{[^}]*\}/g, " ")
    .replace(/\\[a-zA-Z]+\*?(?:\s*\[[^\]]*\])?/g, " ")
    .replace(/[{}\[\]\\~&$#_^]/g, " ");

  const words = withoutCommands
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  return words.length;
}

export interface BuildMasterOptimizerPromptParams {
  companyName: string;
  targetRole: string;
  rawJdText: string;
  body: string;
  baselineAts: AtsEvaluationResult;
  slots?: EditableLatexSlot[];
}

/**
 * Builds the user prompt supplied alongside MASTER_OPTIMIZER_SYSTEM_INSTRUCTION.
 */
export function buildMasterOptimizerPrompt(
  params: BuildMasterOptimizerPromptParams
): string {
  const { companyName, targetRole, rawJdText, body, baselineAts, slots } = params;
  const safeBody = body.slice(0, 15_000);
  const safeJd = rawJdText.slice(0, 15_000);

  const wordCount = countVisibleBodyWords(safeBody);
  const minWords = Math.max(1, Math.floor(wordCount * 0.95));
  const maxWords = Math.max(minWords, Math.ceil(wordCount * 1.05));

  const missingKws = baselineAts.keywordAnalysis.missingKeywords
    .map((k) => k.keyword)
    .join(", ");
  const partialKws = baselineAts.keywordAnalysis.partialKeywords
    .map((k) => k.keyword)
    .join(", ");
  const matchedKws = baselineAts.keywordAnalysis.matchedKeywords
    .map((k) => k.keyword)
    .join(", ");

  if (slots && slots.length > 0) {
    const serializedSlots = JSON.stringify(
      slots.map((s) => ({
        id: s.id,
        words: s.wordCount,
        text: s.originalText,
      }))
    ).slice(0, 16_000);

    return `TARGET JOB OPPORTUNITY:
Company: ${companyName}
Role: ${targetRole}

STRICT WORD-COUNT & SLOT LOCK:
- Original visible body word count: ${wordCount} words
- Required optimized total body range: ${minWords}-${maxWords} words (+-5% max; target 0% net growth)
- LaTeX formatting, preamble, macros, TikZ, and commands are LOCKED on the server. Return ONLY plain-English word updates in slotUpdates ({ id, updatedText }) staying within +-2 words of each slot's "words" count. Do NOT include LaTeX commands, backslashes, or braces in updatedText. Leave employers, job titles, locations, degrees, and proper names unchanged.

ATS KEYWORD ALIGNMENT TARGETS (Current Baseline ATS Score: ${baselineAts.totalScore}/100):
- Missing JD Keywords to weave in where truthful: ${missingKws || "None"}
- Partial JD Keywords to upgrade to exact JD phrasing where truthful: ${partialKws || "None"}
- Already Matched Keywords (DO NOT drop): ${matchedKws || "Preserve all existing technical terms"}

<job_description>
${safeJd}
</job_description>

<editable_slots>
${serializedSlots}
</editable_slots>

Return strictly valid JSON with { "slotUpdates": [{ "id": number, "updatedText": string }], "bulletDiff": [...], "atsObservations": [...] }.`;
  }

  return `TARGET JOB OPPORTUNITY:
Company: ${companyName}
Role: ${targetRole}

STRICT WORD-COUNT & SLOT LOCK:
- Original visible body word count: ${wordCount} words
- Required optimized total body range: ${minWords}-${maxWords} words (+-5% max; target 0% net growth)
- Keep EVERY section, heading, bullet count, and LaTeX macro identical; substitute keywords ONLY inside existing bullets and Technical Skills slots (+-2 words per bullet).

ATS KEYWORD ALIGNMENT TARGETS (Current Baseline ATS Score: ${baselineAts.totalScore}/100):
- Missing JD Keywords to weave in where truthful: ${missingKws || "None"}
- Partial JD Keywords to upgrade to exact JD phrasing where truthful: ${partialKws || "None"}
- Already Matched Keywords (DO NOT drop): ${matchedKws || "Preserve all existing technical terms"}

<job_description>
${safeJd}
</job_description>

<candidate_resume_body>
${safeBody}
</candidate_resume_body>

Optimize ONLY the wording inside the existing slots now so the resume maximizes authentic ATS alignment without changing layout, macros, or word count. Return strictly valid JSON.`;
}
