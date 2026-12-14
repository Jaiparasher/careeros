/**
 * CareerOS ATS Resume Optimizer — Placeholder Hard Validation Gate
 * 
 * Detects unresolved LLM and template placeholders in LaTeX documents
 * (such as [X%], [insert number], [Company Name], [Your Name], [Add metric])
 * while strictly preserving legitimate LaTeX square-bracket syntax
 * (e.g. \documentclass[11pt]{article}, \usepackage[empty]{fullpage},
 * \begin{itemize}[leftmargin=0.15in, label={}], \newcommand{\foo}[2]{...}).
 */

export interface PlaceholderMatch {
  placeholder: string;
  line: number;
  column: number;
  context: string;
  category: "metric" | "entity" | "instruction" | "generic";
  suggestion: string;
}

export interface PlaceholderValidationResult {
  valid: boolean;
  matches: PlaceholderMatch[];
  errorSummary?: string;
}

/**
 * Known placeholder keyword tokens that indicate unconfirmed candidate content
 */
const INSTRUCTION_VERBS = [
  "insert",
  "add",
  "fill",
  "replace",
  "enter",
  "provide",
  "todo",
  "tbd",
  "fixme",
  "update",
];

const TEMPLATE_NOUNS = [
  "company name",
  "company",
  "your name",
  "candidate name",
  "client name",
  "school name",
  "university name",
  "job title",
  "role title",
  "target role",
  "project name",
  "metric",
  "number",
  "percentage",
  "quantified metric",
  "impact metric",
  "city,\\s*state",
  "location",
  "phone",
  "email",
  "url",
  "link",
  "date",
  "month",
  "year",
];

/**
 * Matches common variable placeholder patterns like [X%], [N%], [X], [Y], [Z], [N], [Yms], [XX], [NN], [X-Y%], [N+], [30%?], [...]
 * Avoids flagging plain numeric references/citations like [1] or [200] unless paired with placeholder %/? markers.
 */
const VARIABLE_PATTERN =
  /^\[\s*(?:[XYZNxyz]{1,3}(?:ms|s|k|m|x|\+|%|\?)?|[XYZNxyz]+\s*[-–]\s*[XYZNxyz]+%?(?:\?)?|\d+(?:\.\d+)?%\?|\.{2,3})\s*\]$/;

/**
 * Distinguishes document content from LaTeX syntax.
 * Checks whether a given bracket pair `[...]` is an unresolved placeholder.
 */
export function isContentPlaceholder(bracketText: string): {
  isPlaceholder: boolean;
  category?: PlaceholderMatch["category"];
  suggestion?: string;
} {
  const trimmed = bracketText.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return { isPlaceholder: false };
  }

  const inner = trimmed.slice(1, -1).trim();
  const innerLower = inner.toLowerCase();

  // 1. Check for single/double variable patterns like [X], [X%], [N], [Y], [Z], [30%?], [...]
  if (VARIABLE_PATTERN.test(trimmed)) {
    return {
      isPlaceholder: true,
      category: "metric",
      suggestion: `Replace '${trimmed}' with your verified quantifiable metric (e.g. '15%', '99.98%').`,
    };
  }

  // 2. Check for instruction verbs: [insert ...], [add ...], [TODO: ...]
  for (const verb of INSTRUCTION_VERBS) {
    const verbRegex = new RegExp(`^${verb}\\b`, "i");
    if (verbRegex.test(innerLower)) {
      return {
        isPlaceholder: true,
        category: "instruction",
        suggestion: `Resolve action item '${trimmed}' with your real experience details before compiling.`,
      };
    }
  }

  // 3. Check for template nouns: [Company Name], [Your Name], [Job Title], etc.
  for (const noun of TEMPLATE_NOUNS) {
    const nounRegex = new RegExp(`^${noun}$`, "i");
    if (nounRegex.test(innerLower)) {
      return {
        isPlaceholder: true,
        category: "entity",
        suggestion: `Fill in '${trimmed}' with your authentic information.`,
      };
    }
  }

  // 4. Check for explicit question marks indicating unconfirmed placeholder e.g. [50%?], [latency?]
  if (inner.includes("?") && inner.length < 40) {
    return {
      isPlaceholder: true,
      category: "generic",
      suggestion: `Verify and remove the question mark from unconfirmed placeholder '${trimmed}'.`,
    };
  }

  return { isPlaceholder: false };
}

/**
 * Scans a LaTeX source string and locates all unresolved text placeholders.
 * Skips LaTeX comments and legitimate LaTeX bracket arguments.
 */
export function findUnresolvedPlaceholders(latexSource: string): PlaceholderMatch[] {
  if (!latexSource || typeof latexSource !== "string") {
    return [];
  }

  const matches: PlaceholderMatch[] = [];
  const lines = latexSource.split(/\r?\n/);

  // Commands whose optional bracket arguments should be skipped
  const LATEX_COMMANDS_WITH_BRACKETS = [
    "documentclass",
    "usepackage",
    "RequirePackage",
    "begin",
    "end",
    "titleformat",
    "titlespacing",
    "newcommand",
    "renewcommand",
    "DeclareRobustCommand",
    "item",
    "rule",
    "parbox",
    "makebox",
    "framebox",
    "scalebox",
    "resizebox",
    "raisebox",
    "rotatebox",
    "includegraphics",
    "section",
    "subsection",
    "subsubsection",
    "paragraph",
    "textbf",
    "textit",
    "color",
    "textcolor",
    "pagecolor",
    "vspace",
    "hspace",
    "tabular",
    "tabularx",
    "cite",
    "href",
    "url",
  ];

  // Regex matching `\commandName[optionalArgs]` and line breaks `\\[4pt]`
  const latexCommandBracketRegex = new RegExp(
    `\\\\(?:(?:${LATEX_COMMANDS_WITH_BRACKETS.join("|")})\\*?(?:\\{[^}]*\\})*|\\\\\\*?)\\s*\\[[^\\]]*\\]`,
    "g"
  );

  let inDisplayMath = false;

  lines.forEach((lineText, lineIdx) => {
    // 1. Strip LaTeX comment if present (% preceded by non-backslash, NOT inside square brackets)
    let textToScan = lineText;
    let inBracket = false;
    for (let i = 0; i < lineText.length; i++) {
      const char = lineText[i];
      const prevChar = i > 0 ? lineText[i - 1] : "";
      if (char === "[" && prevChar !== "\\") {
        inBracket = true;
      } else if (char === "]" && prevChar !== "\\") {
        inBracket = false;
      } else if (char === "%" && prevChar !== "\\" && !inBracket) {
        textToScan = lineText.substring(0, i);
        break;
      }
    }

    // Skip scanning lines strictly inside multi-line display math blocks \[ ... \]
    if (inDisplayMath) {
      const endMathIdx = textToScan.indexOf("\\]");
      if (endMathIdx === -1) {
        return;
      }
      textToScan = " ".repeat(endMathIdx + 2) + textToScan.slice(endMathIdx + 2);
      inDisplayMath = false;
    }

    // 2. Identify spans occupied by legitimate LaTeX command bracket arguments
    const ignoredSpans: Array<{ start: number; end: number }> = [];
    latexCommandBracketRegex.lastIndex = 0;
    let cmdMatch: RegExpExecArray | null;
    while ((cmdMatch = latexCommandBracketRegex.exec(textToScan)) !== null) {
      // Find the bracket portion within this command match
      const bracketOpenIdx = cmdMatch[0].lastIndexOf("[");
      if (bracketOpenIdx !== -1) {
        const absStart = cmdMatch.index + bracketOpenIdx;
        const absEnd = cmdMatch.index + cmdMatch[0].length;
        ignoredSpans.push({ start: absStart, end: absEnd });
      }
    }

    // Also check for inline math brackets \[ ... \]
    const mathDisplayRegex = /\\\[[\s\S]*?\\\]/g;
    let mathMatch: RegExpExecArray | null;
    while ((mathMatch = mathDisplayRegex.exec(textToScan)) !== null) {
      ignoredSpans.push({ start: mathMatch.index, end: mathMatch.index + mathMatch[0].length });
    }

    // Track unclosed multi-line \[
    const lastOpenMath = textToScan.lastIndexOf("\\[");
    const lastCloseMath = textToScan.lastIndexOf("\\]");
    if (lastOpenMath > lastCloseMath) {
      inDisplayMath = true;
      ignoredSpans.push({ start: lastOpenMath, end: textToScan.length });
    }

    // Also check for standard environment opening brackets like \begin{tabular*}{0.97\textwidth}[t]
    const envOptRegex = /\\begin\{[^}]+\}(?:\{[^}]*\})*\s*\[[^\]]*\]/g;
    let envMatch: RegExpExecArray | null;
    while ((envMatch = envOptRegex.exec(textToScan)) !== null) {
      const bracketOpenIdx = envMatch[0].lastIndexOf("[");
      if (bracketOpenIdx !== -1) {
        ignoredSpans.push({
          start: envMatch.index + bracketOpenIdx,
          end: envMatch.index + envMatch[0].length,
        });
      }
    }

    // 3. Scan for any remaining square brackets `[...]`
    const bracketRegex = /\[([^\]\r\n]{1,80})\]/g;
    let bMatch: RegExpExecArray | null;
    while ((bMatch = bracketRegex.exec(textToScan)) !== null) {
      const bStart = bMatch.index;
      const bEnd = bStart + bMatch[0].length;

      // Check if this bracket is inside an ignored LaTeX command span
      const isInsideIgnored = ignoredSpans.some(
        (span) => bStart >= span.start && bEnd <= span.end
      );
      if (isInsideIgnored) {
        continue;
      }

      // Check if preceded directly by a backslash (LaTeX math \[) or attached to an identifier like dp[0], arr[x]
      if (bStart > 0) {
        const prev = textToScan[bStart - 1];
        if (prev === "\\" || /[a-zA-Z0-9_.)\]]/.test(prev)) {
          continue;
        }
      }

      // Evaluate whether the bracketed text is an unresolved placeholder
      const evalResult = isContentPlaceholder(bMatch[0]);
      if (evalResult.isPlaceholder) {
        // Build context snippet
        const contextStart = Math.max(0, bStart - 20);
        const contextEnd = Math.min(lineText.length, bEnd + 20);
        const context = lineText.substring(contextStart, contextEnd).trim();

        matches.push({
          placeholder: bMatch[0],
          line: lineIdx + 1,
          column: bStart + 1,
          context,
          category: evalResult.category || "generic",
          suggestion: evalResult.suggestion || `Replace '${bMatch[0]}' with verified candidate content.`,
        });
      }
    }
  });

  return matches;
}

/**
 * Validates that a LaTeX document contains NO unresolved placeholders.
 * Returns actionable error diagnostics if any placeholders remain.
 */
export function validateNoUnresolvedPlaceholders(
  latexSource: string
): PlaceholderValidationResult {
  const matches = findUnresolvedPlaceholders(latexSource);
  if (matches.length === 0) {
    return { valid: true, matches: [] };
  }

  const count = matches.length;
  const errorLines = matches
    .slice(0, 5)
    .map(
      (m) =>
        `Line ${m.line}: '${m.placeholder}' in "...${m.context}..." -> ${m.suggestion}`
    );

  const errorSummary =
    `Detected ${count} unresolved placeholder${count > 1 ? "s" : ""} in resume content. ` +
    `All bracketed template placeholders must be replaced with verified candidate details before compilation.\n` +
    errorLines.join("\n") +
    (count > 5 ? `\n...and ${count - 5} more.` : "");

  return {
    valid: false,
    matches,
    errorSummary,
  };
}
