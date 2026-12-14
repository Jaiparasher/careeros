/**
 * Deterministic LaTeX Body Slot Extractor & Immutable-Code Reconstructor.
 *
 * Isolates ONLY natural-language prose segments (bullets, summary, skills lines)
 * into numbered slots while keeping 100% of LaTeX commands, environments,
 * TikZ diagrams, braces, comments, math spans, URLs, and dates locked inside
 * the skeleton on the server.
 */

import { escapeLatexText } from "./latex-utils";
import { extractMetricTokens } from "./ats-scorer";
import { validateNoUnresolvedPlaceholders } from "./placeholder-validator";

export interface EditableLatexSlot {
  id: number;
  originalText: string;
  wordCount: number;
}

export interface ExtractLatexSlotsResult {
  skeleton: string;
  slots: EditableLatexSlot[];
}

export interface SlotUpdateInput {
  id: number;
  updatedText: string;
}

export function slotMarker(id: number): string {
  return `<<CAREEROS_SLOT_${id}>>`;
}

// Environments whose entire inner content must stay 100% untouched code
const LOCKED_ENVIRONMENTS = new Set([
  "tikzpicture",
  "pgfpicture",
  "comment",
  "verbatim",
  "lstlisting",
]);

// Environment -> number of leading braced structural args to lock (e.g. width / colspec)
const ENVIRONMENT_LOCKED_ARG_COUNTS: Record<string, number> = {
  tabular: 1,
  "tabular*": 2,
  tabularx: 2,
  longtable: 1,
  array: 1,
  minipage: 1,
  multicols: 1,
  paracol: 1,
};

// Commands whose leading N braced arguments are code, styling, options, URLs, or fixed titles
const COMMAND_LOCKED_ARG_COUNTS: Record<string, number> = {
  section: 1,
  subsection: 1,
  subsubsection: 1,
  cvsection: 1,
  paragraph: 1,
  vspace: 1,
  hspace: 1,
  vfill: 0,
  hfill: 0,
  setlength: 2,
  addtolength: 2,
  setcounter: 2,
  renewcommand: 2,
  newcommand: 2,
  providecommand: 2,
  color: 1,
  pagecolor: 1,
  textcolor: 1, // 1st arg = color name, 2nd arg = text (handled normally)
  colorbox: 1,
  fcolorbox: 2,
  fontsize: 2,
  fontfamily: 1,
  includegraphics: 1,
  graphicspath: 1,
  usetikzlibrary: 1,
  href: 1, // 1st arg = URL locked; 2nd arg evaluated cleanly
  url: 1,
  nolinkurl: 1,
  label: 1,
  ref: 1,
  pageref: 1,
  cite: 1,
  input: 1,
  include: 1,
  pagestyle: 1,
  thispagestyle: 1,
  pagenumbering: 1,
  columnratio: 1,
  setlist: 1,
  faIcon: 1,
  orcidlink: 1,
  rule: 2,
  hdashrule: 3,
  makebox: 1,
  parbox: 1,
  raisebox: 1,
  titleformat: 5,
  titlespacing: 4,
  fancyhf: 1,
};

// Inline symbol escapes permitted inside plain-text slots
const ALLOWED_INLINE_TEXT_ESCAPES = new Set(["%", "&", "$", "#", "_", "~", ","]);

function countPrecedingBackslashes(str: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && str[i] === "\\"; i--) {
    count++;
  }
  return count;
}

function isEscapedAt(str: string, index: number): boolean {
  return countPrecedingBackslashes(str, index) % 2 === 1;
}

function findMatchingDelimiter(str: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i]!;
    if (ch === "%" && !isEscapedAt(str, i)) {
      while (i < str.length && str[i] !== "\n") i++;
      continue;
    }
    if ((ch === openChar || ch === closeChar) && isEscapedAt(str, i)) {
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipWsAndOptionalBrackets(str: string, startIdx: number, includeWhitespace = true): number {
  let i = startIdx;
  while (i < str.length) {
    if (includeWhitespace && /\s/.test(str[i]!)) {
      i++;
      continue;
    }
    if (str[i] === "[") {
      const closeBracket = findMatchingDelimiter(str, i, "[", "]");
      if (closeBracket !== -1) {
        i = closeBracket + 1;
        continue;
      }
    }
    break;
  }
  return i;
}

function consumeBalancedBracedArgs(str: string, startIdx: number, count: number): number {
  let i = startIdx;
  for (let k = 0; k < count; k++) {
    const afterOpt = skipWsAndOptionalBrackets(str, i, true);
    if (afterOpt < str.length && str[afterOpt] === "{") {
      const closeIdx = findMatchingDelimiter(str, afterOpt, "{", "}");
      if (closeIdx !== -1) {
        i = closeIdx + 1;
        continue;
      }
    }
    break;
  }
  return i;
}

function countWords(text: string): number {
  return text
    .replace(/\\[%&$#_~]/g, (m) => m.slice(1))
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-zA-Z0-9]/.test(w)).length;
}

const PURE_DATE_PATTERN =
  /^(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{4}|\d{4}|Present|Current)(?:\s*(?:--|[-–—]|to)\s*(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{4}|\d{4}|Present|Current))?$/i;

/**
 * Determines whether a natural-language text run is eligible for ATS content optimization.
 * Locks dates, URLs, emails, phone numbers, punctuation, and short label headings.
 */
export function isEditableProseText(trimmedText: string): boolean {
  if (!trimmedText || trimmedText.length < 4) return false;
  if (!/[a-zA-Z]{2,}/.test(trimmedText)) return false;

  // Lock emails, URLs, and phone numbers verbatim
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedText)) return false;
  if (/^(?:https?:\/\/|www\.|github\.com|linkedin\.com)/i.test(trimmedText)) return false;
  if (/^[+\d\s().\-/]{7,}$/.test(trimmedText)) return false;

  // Lock pure date spans
  if (PURE_DATE_PATTERN.test(trimmedText)) return false;

  const words = countWords(trimmedText);
  if (words >= 3) return true;

  // Allow 2-word skill/tech runs if comma-delimited or substantive (e.g. "Spring Boot", "Java, SQL")
  if (words >= 2 && (trimmedText.includes(",") || trimmedText.length >= 10)) {
    return true;
  }

  return false;
}

/**
 * Extracts immutable LaTeX skeleton + numbered editable plain-text slots from a LaTeX body.
 */
export function extractEditableLatexSlots(body: string): ExtractLatexSlotsResult {
  let skeleton = "";
  const slots: EditableLatexSlot[] = [];
  let textBuffer = "";
  let i = 0;

  const flushTextBuffer = () => {
    if (!textBuffer) return;

    const leadingWsMatch = textBuffer.match(/^[\s:|\-–—•]+/);
    const trailingWsMatch = textBuffer.match(/\s*$/);
    const leadingWs = leadingWsMatch ? leadingWsMatch[0] : "";
    const trailingWs = trailingWsMatch ? trailingWsMatch[0] : "";

    const core =
      leadingWs.length + trailingWs.length >= textBuffer.length
        ? ""
        : textBuffer.slice(leadingWs.length, textBuffer.length - trailingWs.length);

    if (core && isEditableProseText(core)) {
      const id = slots.length;
      slots.push({
        id,
        originalText: core,
        wordCount: countWords(core),
      });
      skeleton += `${leadingWs}${slotMarker(id)}${trailingWs}`;
    } else {
      skeleton += textBuffer;
    }
    textBuffer = "";
  };

  while (i < body.length) {
    const ch = body[i]!;

    // 1. Comments: always locked verbatim through end of line
    if (ch === "%") {
      flushTextBuffer();
      const nlIdx = body.indexOf("\n", i);
      const endComment = nlIdx === -1 ? body.length : nlIdx + 1;
      skeleton += body.slice(i, endComment);
      i = endComment;
      continue;
    }

    // 2. Display / inline math ($...$, $$...$$): always locked verbatim
    if (ch === "$") {
      flushTextBuffer();
      const isDouble = body[i + 1] === "$";
      const delimLen = isDouble ? 2 : 1;
      let j = i + delimLen;
      while (j < body.length) {
        if (body[j] === "$" && !isEscapedAt(body, j)) {
          if (!isDouble || body[j + 1] === "$") {
            j += delimLen;
            break;
          }
        }
        j++;
      }
      skeleton += body.slice(i, j);
      i = j;
      continue;
    }

    // 3. Structural delimiters: braces, brackets, table col/row separators, newlines -> lock in skeleton
    if (ch === "{" || ch === "}" || ch === "[" || ch === "]" || ch === "&" || ch === "\n" || ch === "\r") {
      flushTextBuffer();
      skeleton += ch;
      i++;
      continue;
    }

    // 4. Backslash commands
    if (ch === "\\") {
      const next = body[i + 1];

      // Linebreak \\ -> lock in skeleton
      if (next === "\\") {
        flushTextBuffer();
        const afterBreak = skipWsAndOptionalBrackets(body, i + 2, false);
        skeleton += body.slice(i, afterBreak);
        i = afterBreak;
        continue;
      }

      // Inline escaped symbols like \%, \&, \$, \#, \_ -> keep inside prose text run
      if (next && ALLOWED_INLINE_TEXT_ESCAPES.has(next)) {
        textBuffer += `\\${next}`;
        i += 2;
        continue;
      }

      // Inline math \( ... \) or \[ ... \]
      if (next === "(" || next === "[") {
        flushTextBuffer();
        const closeSeq = next === "(" ? "\\)" : "\\]";
        const closeIdx = body.indexOf(closeSeq, i + 2);
        const endMath = closeIdx === -1 ? body.length : closeIdx + 2;
        skeleton += body.slice(i, endMath);
        i = endMath;
        continue;
      }

      // Named control word \commandName*
      const cmdMatch = body.slice(i).match(/^\\([a-zA-Z]+)(\*?)/);
      if (cmdMatch) {
        flushTextBuffer();
        const cmdName = cmdMatch[1]!;
        let cursor = i + cmdMatch[0].length;

        // Handle \begin{env} and \end{env}
        if (cmdName === "begin" || cmdName === "end") {
          const afterOpt = skipWsAndOptionalBrackets(body, cursor, true);
          if (body[afterOpt] === "{") {
            const closeEnv = findMatchingDelimiter(body, afterOpt, "{", "}");
            if (closeEnv !== -1) {
              const envName = body.slice(afterOpt + 1, closeEnv).trim();
              cursor = closeEnv + 1;

              // Lock whole body of graphical/verbatim environments (e.g. tikzpicture)
              if (cmdName === "begin" && LOCKED_ENVIRONMENTS.has(envName)) {
                const endRegex = new RegExp(`\\\\end\\s*\\{\\s*${envName}\\s*\\}`, "g");
                endRegex.lastIndex = cursor;
                const endEnvMatch = endRegex.exec(body);
                if (endEnvMatch) {
                  const endPos = endEnvMatch.index + endEnvMatch[0].length;
                  skeleton += body.slice(i, endPos);
                  i = endPos;
                  continue;
                }
              }

              // Skip optional [...] right after \begin{env} + structural {width}/{colspec} args
              cursor = skipWsAndOptionalBrackets(body, cursor, false);
              if (cmdName === "begin" && ENVIRONMENT_LOCKED_ARG_COUNTS[envName]) {
                cursor = consumeBalancedBracedArgs(body, cursor, ENVIRONMENT_LOCKED_ARG_COUNTS[envName]);
              }

              skeleton += body.slice(i, cursor);
              i = cursor;
              continue;
            }
          }
        }

        // Handle normal commands: skip immediate [options] and lock structural arguments if configured
        cursor = skipWsAndOptionalBrackets(body, cursor, false);
        const lockedArgCount = COMMAND_LOCKED_ARG_COUNTS[cmdName] ?? 0;
        if (lockedArgCount > 0) {
          cursor = consumeBalancedBracedArgs(body, cursor, lockedArgCount);
        }

        skeleton += body.slice(i, cursor);
        i = cursor;
        continue;
      }

      // Single non-letter escape (e.g. \{, \}, \ , \-) -> lock in skeleton
      flushTextBuffer();
      skeleton += body.slice(i, Math.min(body.length, i + 2));
      i += Math.min(2, body.length - i);
      continue;
    }

    // 5. Normal prose character
    textBuffer += ch;
    i++;
  }

  flushTextBuffer();

  return { skeleton, slots };
}

/**
 * Sanitizes an AI-updated plain-text slot so it cannot inject LaTeX commands,
 * unescaped symbols, braces, comments, or newlines into the template.
 */
export function sanitizeSlotTextForLatex(
  rawText: string,
  originalText: string
): string {
  // Collapse newlines/tabs/control chars into single spaces so comments or macros cannot break lines
  let cleaned = rawText
    .replace(/[\x00-\x1F\x7F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return originalText;

  // Reject any attempt by the LLM to insert LaTeX commands, braces, or environments inside text slots
  if (
    /\\[a-zA-Z]+/.test(cleaned) ||
    cleaned.includes("{") ||
    cleaned.includes("}")
  ) {
    return originalText;
  }

  // Escape unescaped &, %, $, #, _ without introducing temporary NUL markers
  cleaned = escapeLatexText(cleaned);

  // Guard against unresolved placeholders like [X%]
  if (!validateNoUnresolvedPlaceholders(cleaned).valid) {
    return originalText;
  }

  // Guard against dropping original quantified metrics inside the slot
  const origMetrics = extractMetricTokens(originalText);
  const cleanedLower = cleaned.replace(/\\%/g, "%").toLowerCase();
  for (const metric of origMetrics) {
    if (!cleanedLower.includes(metric)) {
      return originalText;
    }
  }

  // Enforce bounded word-count lock per slot (+-3 words; +4 allowed on comma-delimited skill lists)
  const origWords = countWords(originalText);
  const newWords = countWords(cleaned);
  const maxGrowth = originalText.includes(",") ? 4 : 3;
  if (origWords >= 4) {
    const maxWords = origWords + maxGrowth;
    const minWords = Math.max(2, Math.floor(origWords * 0.65));
    if (newWords > maxWords || newWords < minWords) {
      return originalText;
    }
  } else if (newWords > origWords + maxGrowth || newWords === 0) {
    return originalText;
  }

  return cleaned;
}

/**
 * Reconstructs the immutable LaTeX body by replacing <<CAREEROS_SLOT_N>> markers
 * with sanitized content updates (falling back to original slot text for omitted/invalid slots).
 */
export function applySlotUpdatesToSkeleton(
  skeleton: string,
  slots: EditableLatexSlot[],
  updates: SlotUpdateInput[]
): string {
  const updateMap = new Map<number, string>();
  for (const item of updates) {
    if (Number.isInteger(item.id) && typeof item.updatedText === "string") {
      updateMap.set(item.id, item.updatedText);
    }
  }

  let reconstructed = skeleton;
  for (const slot of slots) {
    const proposed = updateMap.get(slot.id);
    const safeText =
      proposed !== undefined
        ? sanitizeSlotTextForLatex(proposed, slot.originalText)
        : slot.originalText;
    reconstructed = reconstructed.replace(slotMarker(slot.id), () => safeText);
  }

  return reconstructed;
}
