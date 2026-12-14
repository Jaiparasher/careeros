/**
 * Page verification and bounded auto-fitting helpers for CareerOS ATS Resume Optimizer.
 * 
 * Strict formatting preservation rules:
 * - Prohibits mutating \documentclass, page margins (\topmargin, \textheight, geometry), font sizes, and baseline stretch.
 * - Safely guards all enumitem commands (\@ifpackageloaded{enumitem}) to prevent fatal crashes on templates that do not load enumitem.
 * - Confines compaction to whitespace between items, paragraphs, and sections.
 */

export interface PageFitAdjustment {
  passNumber: number;
  description: string;
  adjustmentSnippet: string;
}

export const PAGE_FIT_PASSES: PageFitAdjustment[] = [
  {
    passNumber: 1,
    description: "Safe whitespace compaction: tightens list item separation and paragraph spacing without altering margins or font metrics",
    adjustmentSnippet: `
% [CareerOS Page-Fit Pass 1: Safe Whitespace Compaction]
\\setlength{\\parskip}{0pt}
\\setlength{\\parsep}{0pt}
\\makeatletter
\\@ifpackageloaded{enumitem}{%
  \\setlist[itemize]{itemsep=0pt, parsep=0pt, topsep=0pt, partopsep=0pt}%
}{%
  \\let\\orig@itemize\\itemize
  \\def\\itemize{\\orig@itemize\\setlength{\\itemsep}{0pt}\\setlength{\\parsep}{0pt}}%
}
\\makeatother
`,
  },
  {
    passNumber: 2,
    description: "High-density whitespace tuning: compacts paragraph, list, and section spacing safely",
    adjustmentSnippet: `
% [CareerOS Page-Fit Pass 2: High-Density Whitespace Tuning]
\\setlength{\\parskip}{-0.5pt}
\\setlength{\\parsep}{-0.5pt}
\\makeatletter
\\@ifpackageloaded{enumitem}{%
  \\setlist[itemize]{itemsep=-1pt, parsep=0pt, topsep=-1pt, partopsep=0pt}%
}{%
  \\let\\orig@itemize\\itemize
  \\def\\itemize{\\orig@itemize\\setlength{\\itemsep}{-1pt}\\setlength{\\parsep}{0pt}}%
}
\\@ifpackageloaded{titlesec}{%
  \\titlespacing*{\\section}{0pt}{4pt plus 1pt minus 1pt}{2pt plus 1pt minus 1pt}%
}{}
\\makeatother
`,
  },
];

/**
 * Detects whether any Page-Fit pass has been applied to the preamble.
 */
export function detectCurrentPageFitPass(preamble: string): number {
  if (preamble.includes("[CareerOS Page-Fit Pass 2")) return 2;
  if (preamble.includes("[CareerOS Page-Fit Pass 1")) return 1;
  return 0;
}

/**
 * Strips existing Page-Fit passes from the preamble.
 */
export function stripPageFitPasses(preamble: string): string {
  let cleaned = preamble;
  for (const pass of PAGE_FIT_PASSES) {
    cleaned = cleaned.replace(pass.adjustmentSnippet.trim(), "").trim();
  }
  // Also strip any legacy tags if present
  cleaned = cleaned.replace(/%\s*\[CareerOS Page-Fit Pass \d+:[^\]]+\][\s\S]*?\\makeatother\s*/g, "").trim();
  return cleaned;
}

/**
 * Applies a page-fit adjustment pass to the preamble.
 * Preserves template geometry, margins, and font baseline while replacing any prior compaction pass cleanly.
 */
export function applyPageFitPass(
  preamble: string,
  passNumber: number
): string {
  const adjustment = PAGE_FIT_PASSES.find((p) => p.passNumber === passNumber);
  if (!adjustment) {
    return preamble;
  }

  // If already applied, return preamble unmodified (idempotent)
  if (preamble.includes(`[CareerOS Page-Fit Pass ${passNumber}`)) {
    return preamble;
  }

  // Strip prior pass if present to prevent stacking incompatible snippets
  const cleanPreamble = stripPageFitPasses(preamble);

  return `${cleanPreamble.trim()}\n${adjustment.adjustmentSnippet.trim()}\n`;
}
