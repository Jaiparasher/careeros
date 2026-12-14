/**
 * LaTeX Template Dependency Analyzer & Preflight Diagnostic Engine
 * 
 * Inspects imported Overleaf/LaTeX resume templates to detect:
 * 1. Image assets (\includegraphics, \graphicspath)
 * 2. Modular project inclusions (\input, \include, \subfile)
 * 3. Custom document classes (\documentclass{custom})
 * 4. Dangerous TeX primitives (\write18, \openin, path traversal)
 * 
 * Generates structured, user-actionable diagnostics without leaking internal paths.
 */

export interface DependencyDiagnostic {
  type: "image" | "input" | "include" | "package" | "class" | "unsafe";
  rawCommand: string;
  target: string;
  status: "supported" | "missing" | "unsupported" | "unsafe";
  message: string;
  resolutionHint: string;
}

export interface DependencyAnalysisResult {
  hasUnsafeDependencies: boolean;
  hasUnsupportedDependencies: boolean;
  hasMissingDependencies: boolean;
  diagnostics: DependencyDiagnostic[];
  supportedImages: string[];
  missingImages: string[];
}

const SUPPORTED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".pdf"];
const UNSUPPORTED_IMAGE_EXTENSIONS = [".svg", ".gif", ".eps", ".tiff", ".bmp", ".webp"];
const STANDARD_BUNDLED_CLASSES = new Set([
  "article",
  "report",
  "book",
  "letter",
  "extarticle",
  "standalone",
  "scrartcl",
  "minimal",
]);

/**
 * Validates binary magic bytes for supported asset MIME types.
 * Accepts Buffer or Uint8Array (works in both Node.js and browser environments).
 */
export function validateAssetSignature(
  buffer: Uint8Array | Buffer,
  mimeType: string
): { valid: boolean; error?: string } {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: "Empty asset content buffer" };
  }

  const cleanMime = mimeType.toLowerCase().trim();

  if (cleanMime === "image/png") {
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer.length < 8 ||
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47 ||
      buffer[4] !== 0x0d ||
      buffer[5] !== 0x0a ||
      buffer[6] !== 0x1a ||
      buffer[7] !== 0x0a
    ) {
      return { valid: false, error: "Invalid PNG file signature: content does not match PNG magic bytes" };
    }
    return { valid: true };
  }

  if (cleanMime === "image/jpeg" || cleanMime === "image/jpg") {
    // JPEG magic bytes: FF D8 FF
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      return { valid: false, error: "Invalid JPEG file signature: content does not match JPEG magic bytes" };
    }
    return { valid: true };
  }

  if (cleanMime === "application/pdf") {
    // PDF header: %PDF-
    if (buffer.length < 5) {
      return { valid: false, error: "Invalid PDF file signature: content is missing valid %PDF- header" };
    }
    const header = new TextDecoder().decode(buffer.subarray(0, 5));
    if (header !== "%PDF-") {
      return { valid: false, error: "Invalid PDF file signature: content is missing valid %PDF- header" };
    }
    return { valid: true };
  }

  return { valid: false, error: `Unsupported asset MIME type: '${mimeType}'. Supported: PNG, JPG, JPEG, PDF.` };
}

/**
 * Normalizes a relative asset path and strips any leading './'.
 */
export function normalizeAssetPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/");
}

/**
 * Checks whether an available asset matches the requested target (with or without extension).
 */
function isAssetAvailable(target: string, availableAssets: Set<string>): boolean {
  const normalized = normalizeAssetPath(target).toLowerCase();
  if (availableAssets.has(normalized)) return true;

  // If target has no extension, check if target.png/jpg/pdf exists
  for (const ext of SUPPORTED_IMAGE_EXTENSIONS) {
    if (availableAssets.has(`${normalized}${ext}`)) return true;
  }

  return false;
}

/**
 * Analyzes a LaTeX document to produce structured diagnostics of all external assets and dependencies.
 */
export function analyzeLatexDependencies(
  latexSource: string,
  availableAssets: string[] = []
): DependencyAnalysisResult {
  const diagnostics: DependencyDiagnostic[] = [];
  const supportedImages: string[] = [];
  const missingImages: string[] = [];

  const availableSet = new Set(
    availableAssets.map((a) => normalizeAssetPath(a).toLowerCase())
  );

  // 1. Check for dangerous shell escape and TeX system primitives
  if (/\\write18\b|\\immediate\s*\\write18\b|\\sys_shell_escape\b/i.test(latexSource)) {
    diagnostics.push({
      type: "unsafe",
      rawCommand: "\\write18",
      target: "shell_escape",
      status: "unsafe",
      message: "Dangerous shell escape command (\\write18) detected.",
      resolutionHint: "Remove shell execution commands from your LaTeX template.",
    });
  }

  if (/\\(?:openin|openout|read)(?![a-zA-Z])/i.test(latexSource)) {
    diagnostics.push({
      type: "unsafe",
      rawCommand: "\\openin/\\openout",
      target: "file_io",
      status: "unsafe",
      message: "Dangerous TeX file I/O primitives detected.",
      resolutionHint: "Remove raw file I/O commands from your LaTeX template.",
    });
  }

  // 2. Check \documentclass
  const classMatch = latexSource.match(/\\documentclass(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/i);
  if (classMatch) {
    const className = classMatch[1].trim().toLowerCase();
    if (!STANDARD_BUNDLED_CLASSES.has(className)) {
      diagnostics.push({
        type: "class",
        rawCommand: classMatch[0],
        target: className,
        status: "unsupported",
        message: `Custom document class '${className}.cls' is not bundled with the compiler worker.`,
        resolutionHint: "Use a standard document class such as 'article' and define formatting macros in your preamble.",
      });
    }
  }

  // 3. Check \graphicspath
  const graphicspathRegex = /\\graphicspath\s*\{((?:\{[^}]*\}\s*)+)\}/gi;
  let gpMatch: RegExpExecArray | null;
  while ((gpMatch = graphicspathRegex.exec(latexSource)) !== null) {
    const fullBlock = gpMatch[1];
    const subDirs = fullBlock.match(/\{([^}]+)\}/g) || [];
    for (const dir of subDirs) {
      const cleanDir = dir.slice(1, -1).trim();
      if (/\.\.[/\\]/.test(cleanDir) || cleanDir.startsWith("/") || cleanDir.startsWith("\\")) {
        diagnostics.push({
          type: "unsafe",
          rawCommand: gpMatch[0],
          target: cleanDir,
          status: "unsafe",
          message: `Unsafe path in \\graphicspath: '${cleanDir}'. Traversal and absolute paths are forbidden.`,
          resolutionHint: "Use relative subdirectories such as '{images/}' without '..' sequences.",
        });
      } else {
        diagnostics.push({
          type: "image",
          rawCommand: gpMatch[0],
          target: cleanDir,
          status: "supported",
          message: `Local asset directory configured: '${cleanDir}'.`,
          resolutionHint: "Ensure referenced images are located within this directory.",
        });
      }
    }
  }

  // 4. Check \includegraphics
  const imgRegex = /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgRegex.exec(latexSource)) !== null) {
    const rawTarget = imgMatch[1].trim();
    const normalized = normalizeAssetPath(rawTarget);

    // Path traversal check
    if (/\.\.[/\\]/.test(normalized) || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
      diagnostics.push({
        type: "unsafe",
        rawCommand: imgMatch[0],
        target: rawTarget,
        status: "unsafe",
        message: `Unsafe image path detected: '${rawTarget}'. Absolute paths and path traversal are rejected.`,
        resolutionHint: "Use clean relative paths like 'icons/photo.png' without '..' sequences.",
      });
      continue;
    }

    // Check extension
    const dotIndex = normalized.lastIndexOf(".");
    const ext = dotIndex !== -1 ? normalized.slice(dotIndex).toLowerCase() : "";

    if (ext && UNSUPPORTED_IMAGE_EXTENSIONS.includes(ext)) {
      diagnostics.push({
        type: "image",
        rawCommand: imgMatch[0],
        target: rawTarget,
        status: "unsupported",
        message: `Unsupported image format '${ext}' in '\\includegraphics{${rawTarget}}'.`,
        resolutionHint: "Convert image to PNG, JPG, or PDF for LaTeX compilation.",
      });
      continue;
    }

    // Check availability
    if (isAssetAvailable(normalized, availableSet)) {
      supportedImages.push(normalized);
      diagnostics.push({
        type: "image",
        rawCommand: imgMatch[0],
        target: rawTarget,
        status: "supported",
        message: `Image asset ready: '${rawTarget}'.`,
        resolutionHint: "Asset is validated and ready for compilation.",
      });
    } else {
      missingImages.push(rawTarget);
      diagnostics.push({
        type: "image",
        rawCommand: imgMatch[0],
        target: rawTarget,
        status: "missing",
        message: `Missing image asset: '${rawTarget}' (referenced in '\\includegraphics{${rawTarget}}').`,
        resolutionHint: `Upload '${rawTarget}' as a template asset before compiling.`,
      });
    }
  }

const STANDARD_BUNDLED_INPUTS = new Set([
  "glyphtounicode",
  "glyphtounicode.tex",
]);

  // 5. Check \input, \include, \subfile
  const inputRegex = /\\(?:input|include|subfile)\s*\{([^}]+)\}/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputRegex.exec(latexSource)) !== null) {
    const rawTarget = inputMatch[1].trim();
    const normalized = normalizeAssetPath(rawTarget);

    if (/\.\.[/\\]/.test(normalized) || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
      diagnostics.push({
        type: "unsafe",
        rawCommand: inputMatch[0],
        target: rawTarget,
        status: "unsafe",
        message: `Path traversal or absolute path in inclusion: '${rawTarget}'.`,
        resolutionHint: "Keep all file references strictly within the template directory.",
      });
    } else if (/^\\input\b/i.test(inputMatch[0]) && STANDARD_BUNDLED_INPUTS.has(normalized.toLowerCase())) {
      // Built-in standard pdfTeX ATS Unicode mapping helper (handled safely for Tectonic/XeTeX compatibility)
      diagnostics.push({
        type: "input",
        rawCommand: inputMatch[0],
        target: rawTarget,
        status: "supported",
        message: `Built-in TeX helper '${rawTarget}' detected (compatible with isolated Tectonic worker).`,
        resolutionHint: "Standard Overleaf Unicode mapping directive.",
      });
    } else {
      diagnostics.push({
        type: "input",
        rawCommand: inputMatch[0],
        target: rawTarget,
        status: "unsupported",
        message: `Modular multi-file LaTeX dependency ('\\input{${rawTarget}}') is not supported in single-file compilation.`,
        resolutionHint: `Combine the content of '${rawTarget}' directly into your single .tex template file.`,
      });
    }
  }

  const hasUnsafeDependencies = diagnostics.some((d) => d.status === "unsafe");
  const hasUnsupportedDependencies = diagnostics.some((d) => d.status === "unsupported");
  const hasMissingDependencies = diagnostics.some((d) => d.status === "missing");

  return {
    hasUnsafeDependencies,
    hasUnsupportedDependencies,
    hasMissingDependencies,
    diagnostics,
    supportedImages,
    missingImages,
  };
}
