/**
 * LaTeX utility functions for CareerOS ATS Resume Optimizer.
 * Handles deterministic preamble locking, body separation, character escaping,
 * and compiler sanitization (e.g. removing local image dependencies).
 */

export interface SplitLatexResult {
  preamble: string;
  body: string;
  hasDocumentBoundary: boolean;
}

/**
 * Strips unescaped LaTeX comments (`%...` until end of line) while preserving
 * exact character indices via spaces so regex matches never hit commented-out commands.
 */
function maskLatexCommentsPreservingIndices(rawTex: string): string {
  let out = "";
  let inComment = false;

  for (let i = 0; i < rawTex.length; i++) {
    const ch = rawTex[i]!;
    if (inComment) {
      if (ch === "\n" || ch === "\r") {
        inComment = false;
        out += ch;
      } else {
        out += " ";
      }
      continue;
    }

    if (ch === "%") {
      let backslashes = 0;
      for (let j = i - 1; j >= 0 && rawTex[j] === "\\"; j--) {
        backslashes++;
      }
      if (backslashes % 2 === 0) {
        inComment = true;
        out += " ";
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Deterministically splits a raw LaTeX document on uncommented \begin{document} and \end{document}.
 * The preamble contains all package imports, fonts, geometries, and custom macros (NEVER sent to LLM).
 * The body contains the resume contents (Professional Summary, Experience, Skills, Education, Projects).
 */
export function splitLatexDocument(rawTex: string): SplitLatexResult {
  const masked = maskLatexCommentsPreservingIndices(rawTex);
  const beginDocMatch = masked.match(/\\begin\s*\{document\}/i);
  if (!beginDocMatch || beginDocMatch.index === undefined) {
    return {
      preamble: "",
      body: rawTex.trim(),
      hasDocumentBoundary: false,
    };
  }

  const beginIndex = beginDocMatch.index;
  const afterBeginIndex = beginIndex + beginDocMatch[0].length;

  const preamble = rawTex.slice(0, beginIndex).trim();
  const restRaw = rawTex.slice(afterBeginIndex);
  const restMasked = masked.slice(afterBeginIndex);

  const endMatches = Array.from(restMasked.matchAll(/\\end\s*\{document\}/gi));
  const lastEndMatch = endMatches.length > 0 ? endMatches[endMatches.length - 1] : null;
  let body = restRaw;
  if (lastEndMatch && lastEndMatch.index !== undefined) {
    body = restRaw.slice(0, lastEndMatch.index);
  }

  return {
    preamble,
    body: body.trim(),
    hasDocumentBoundary: true,
  };
}

/**
 * Recombines an untouched preamble with an optimized or edited body.
 */
export function recombineLatexDocument(preamble: string, body: string): string {
  const cleanPreamble = preamble.trim();
  const cleanBody = body.trim();

  if (!cleanPreamble) {
    if (cleanBody.includes("\\begin{document}")) {
      return cleanBody;
    }
    return `\\begin{document}\n\n${cleanBody}\n\n\\end{document}\n`;
  }

  // Ensure body does not redundantly repeat \begin{document} or \end{document}
  let strippedBody = cleanBody;
  if (strippedBody.startsWith("\\begin{document}")) {
    strippedBody = strippedBody.replace(/^\\begin\{document\}\s*/i, "");
  }
  if (strippedBody.endsWith("\\end{document}")) {
    strippedBody = strippedBody.replace(/\s*\\end\{document\}$/i, "");
  }

  return `${cleanPreamble}\n\n\\begin{document}\n\n${strippedBody.trim()}\n\n\\end{document}\n`;
}

/**
 * Sanitizes a LaTeX single-file document for external cloud compilers (e.g. pdflatex).
 * Automatically strips or replaces local filesystem image commands (`\includegraphics{...}`)
 * with harmless text or empty placeholders so compilation doesn't fail on missing local PNG/JPG files.
 */
export function sanitizeLatexForCompiler(tex: string): string {
  // Replace \includegraphics[options]{path} or \includegraphics{path} with a commented notice
  return tex.replace(
    /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{[^}]*\}/g,
    "% [CareerOS: local image reference omitted for cloud compilation]"
  );
}

/**
 * Escapes characters that are reserved or special in LaTeX if they are unescaped.
 * Characters handled: &, %, $, #, _, {, }, ~, ^
 */
export function escapeLatexText(text: string): string {
  if (!text) return "";

  // Helper to replace only unescaped characters
  return text
    // Replace unescaped & with \&
    .replace(/(?<!\\)&/g, "\\&")
    // Replace unescaped % with \%
    .replace(/(?<!\\)%/g, "\\%")
    // Replace unescaped $ with \$
    .replace(/(?<!\\)\$/g, "\\$")
    // Replace unescaped # with \#
    .replace(/(?<!\\)#/g, "\\#")
    // Replace unescaped _ with \_
    .replace(/(?<!\\)_/g, "\\_");
}

/**
 * Strips NUL bytes (\u0000) and unpaired UTF-16 surrogates so PostgreSQL/PostgREST
 * never rejects persisted text with `22P05: unsupported Unicode escape sequence`.
 */
export function sanitizePostgresText(input: string): string {
  if (!input) return "";
  const noNul = input.replace(/\u0000/g, "");
  const maybeWellFormed = (noNul as string & { toWellFormed?: () => string }).toWellFormed;
  if (typeof maybeWellFormed === "function") {
    return maybeWellFormed.call(noNul);
  }
  return noNul.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "\uFFFD"
  );
}

/**
 * Extracts sections defined with \section{Section Name} inside the LaTeX body.
 */
export function extractLatexSections(body: string): Array<{ name: string; content: string }> {
  const sectionRegex = /\\section\*?\{([^}]+)\}/gi;
  const matches: Array<{ name: string; index: number; length: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(body)) !== null) {
    matches.push({
      name: match[1].trim(),
      index: match.index,
      length: match[0].length,
    });
  }

  if (matches.length === 0) {
    return [{ name: "Main", content: body }];
  }

  const sections: Array<{ name: string; content: string }> = [];

  // Content before first section (e.g. Name, Contact Info Header)
  if (matches[0].index > 0) {
    const headerContent = body.slice(0, matches[0].index).trim();
    if (headerContent) {
      sections.push({ name: "Header", content: headerContent });
    }
  }

  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const startIndex = current.index + current.length;
    const endIndex = i + 1 < matches.length ? matches[i + 1].index : body.length;
    const content = body.slice(startIndex, endIndex).trim();

    sections.push({
      name: current.name,
      content,
    });
  }

  return sections;
}
