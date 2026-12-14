/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * CareerOS Isolated Tectonic LaTeX Compiler Worker HTTP Service
 * 
 * Secure, isolated compilation microservice executing Tectonic in untrusted mode.
 * Features:
 * - Shared-secret authentication with constant-time comparison
 * - Request payload size limits (500KB) and LaTeX source limits (100KB)
 * - Preflight blocking of shell escape, path traversal, and dangerous TeX primitives
 * - Isolated temporary directory per compilation with guaranteed cleanup
 * - Sanitized diagnostics (zero host path disclosure)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PORT = parseInt(process.env.PORT || '8080', 10);
const MAX_BODY_SIZE = 8 * 1024 * 1024; // 8 MB (allows up to 5MB aggregate assets + source + JSON)
const MAX_SOURCE_LENGTH = 100_000; // 100 KB
const MAX_RESOURCE_COUNT = 10;
const MAX_SINGLE_ASSET_SIZE = 2 * 1024 * 1024; // 2 MB
const MAX_TOTAL_ASSETS_SIZE = 5 * 1024 * 1024; // 5 MB
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 60_000;

const SUPPORTED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'application/pdf']);
const SUPPORTED_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.pdf'];
const UNSUPPORTED_IMAGE_EXTS = ['.svg', '.gif', '.eps', '.tiff', '.bmp', '.webp'];

/**
 * Validates binary magic bytes for supported asset MIME types.
 */
function validateAssetSignature(buffer, mimeType) {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'Empty asset content buffer' };
  }

  const cleanMime = (mimeType || '').toLowerCase().trim();

  if (cleanMime === 'image/png') {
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
      return { valid: false, error: 'Invalid PNG file signature: content does not match PNG magic bytes' };
    }
    return { valid: true };
  }

  if (cleanMime === 'image/jpeg' || cleanMime === 'image/jpg') {
    // JPEG magic bytes: FF D8 FF
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      return { valid: false, error: 'Invalid JPEG file signature: content does not match JPEG magic bytes' };
    }
    return { valid: true };
  }

  if (cleanMime === 'application/pdf') {
    // PDF header: %PDF-
    if (buffer.length < 5 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return { valid: false, error: 'Invalid PDF file signature: content is missing valid %PDF- header' };
    }
    return { valid: true };
  }

  return { valid: false, error: `Unsupported asset MIME type: '${mimeType}'. Supported: PNG, JPG, JPEG, PDF.` };
}

/**
 * Normalizes relative asset paths.
 */
function normalizeAssetPath(rawPath) {
  return (rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+/g, '/');
}

/**
 * Constant-time authentication check against configured secret.
 */
function verifySecret(req, expectedSecret) {
  if (!expectedSecret || expectedSecret.length === 0) {
    return false;
  }

  const rawHeader = req.headers['x-compiler-secret'];
  const authHeader = req.headers['authorization'];
  let providedSecret = '';

  if (typeof rawHeader === 'string') {
    providedSecret = rawHeader.trim();
  } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    providedSecret = authHeader.slice(7).trim();
  }

  if (!providedSecret) {
    return false;
  }

  const providedBuf = Buffer.from(providedSecret, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');

  if (providedBuf.length !== expectedBuf.length) {
    // Constant-time dummy comparison to prevent length-based timing oracle
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Preflight security check to block dangerous LaTeX primitives, shell escape,
 * path traversal, missing image assets, and unsupported multi-file dependencies.
 */
function validateLatexSource(tex, resources = []) {
  if (typeof tex !== 'string' || tex.trim().length === 0) {
    return { valid: false, error: 'Empty LaTeX source supplied' };
  }

  if (tex.length > MAX_SOURCE_LENGTH) {
    return { valid: false, error: `LaTeX source exceeds limit of ${MAX_SOURCE_LENGTH} characters` };
  }

  // Reject null bytes and binary control characters
  if (/\0/.test(tex)) {
    return { valid: false, error: 'Binary characters (null bytes) detected in LaTeX source' };
  }

  // Require standard document structure
  if (!tex.includes('\\documentclass') || !tex.includes('\\begin{document}') || !tex.includes('\\end{document}')) {
    return { valid: false, error: 'Incomplete LaTeX document: missing \\documentclass, \\begin{document}, or \\end{document}' };
  }

  // Reject dangerous shell escape / execution primitives
  if (/\\write18\b|\\immediate\s*\\write18\b|\\sys_shell_escape\b|\\csname\s*\\string\s*@@input\\endcsname/i.test(tex)) {
    return { valid: false, error: 'Dangerous shell escape command detected in LaTeX source (blocked for security)' };
  }

  // Reject dangerous file I/O primitives (handles stream numbers e.g. \openout1, \openin0, \read0)
  if (/\\(?:openin|openout|read)(?![a-zA-Z])/i.test(tex)) {
    return { valid: false, error: 'Dangerous TeX file I/O primitive detected in LaTeX source (blocked for security)' };
  }

  // Reject path traversal attempts
  if (/\.\.[/\\]/.test(tex)) {
    return { valid: false, error: 'Path traversal attempt detected in LaTeX source' };
  }

  // Reject unsupported multi-file inclusions (allow built-in glyphtounicode Unicode helper only)
  const incRegex = /\\(?:input|include|subfile|bibliography)\s*\{([^}]*)\}/gi;
  let incMatch;
  while ((incMatch = incRegex.exec(tex)) !== null) {
    const target = normalizeAssetPath(incMatch[1] || '').toLowerCase();
    const isBuiltInGlyph = /^\\input\b/i.test(incMatch[0]) && (target === 'glyphtounicode' || target === 'glyphtounicode.tex');
    if (!isBuiltInGlyph) {
      return {
        valid: false,
        error: `Unsupported multi-file dependency detected (${incMatch[0]}). Multi-file projects are not supported in single-file compilation.`,
      };
    }
  }

  // Validate resources if provided
  if (!Array.isArray(resources)) {
    return { valid: false, error: 'Resources payload must be an array' };
  }

  if (resources.length > MAX_RESOURCE_COUNT) {
    return { valid: false, error: `Too many template assets (${resources.length}). Maximum allowed is ${MAX_RESOURCE_COUNT}.` };
  }

  const availablePaths = new Set();
  let totalAssetBytes = 0;

  for (const res of resources) {
    if (!res || typeof res !== 'object') {
      return { valid: false, error: 'Invalid resource object in resources payload' };
    }

    if (!res.path || typeof res.path !== 'string') {
      return { valid: false, error: 'Resource path must be a non-empty string' };
    }

    const normPath = normalizeAssetPath(res.path).toLowerCase();

    // Traversal or absolute paths check
    if (/\.\.[/\\]/.test(res.path) || res.path.startsWith('/') || res.path.startsWith('\\') || /^[a-zA-Z]:/.test(res.path)) {
      return { valid: false, error: `Unsafe asset path traversal detected: '${res.path}'. Only relative paths within workspace are allowed.` };
    }

    if (normPath === 'document.tex' || normPath === 'document.pdf') {
      return { valid: false, error: `Forbidden asset path: '${res.path}' conflicts with document build artifacts.` };
    }

    if (availablePaths.has(normPath)) {
      return { valid: false, error: `Duplicate asset path detected: '${res.path}'. Asset paths must be unique.` };
    }
    availablePaths.add(normPath);

    if (!SUPPORTED_MIME_TYPES.has((res.mimeType || '').toLowerCase().trim())) {
      return { valid: false, error: `Unsupported asset MIME type: '${res.mimeType}' for '${res.path}'. Supported: PNG, JPG, JPEG, PDF.` };
    }

    if (!res.contentBase64 || typeof res.contentBase64 !== 'string') {
      return { valid: false, error: `Empty or invalid base64 content for asset '${res.path}'` };
    }

    let buf;
    try {
      buf = Buffer.from(res.contentBase64, 'base64');
    } catch {
      return { valid: false, error: `Failed to decode base64 content for asset '${res.path}'` };
    }

    if (buf.length === 0) {
      return { valid: false, error: `Asset '${res.path}' is empty (0 bytes).` };
    }

    if (buf.length > MAX_SINGLE_ASSET_SIZE) {
      return {
        valid: false,
        error: `Asset '${res.path}' exceeds maximum size limit of 2MB (actual: ${(buf.length / (1024 * 1024)).toFixed(2)}MB).`,
      };
    }

    totalAssetBytes += buf.length;
    if (totalAssetBytes > MAX_TOTAL_ASSETS_SIZE) {
      return {
        valid: false,
        error: `Total template assets size exceeds maximum limit of 5MB (actual: ${(totalAssetBytes / (1024 * 1024)).toFixed(2)}MB).`,
      };
    }

    const sigCheck = validateAssetSignature(buf, res.mimeType);
    if (!sigCheck.valid) {
      return {
        valid: false,
        error: `Invalid asset signature for '${res.path}': ${sigCheck.error}`,
      };
    }
  }

  // Check \includegraphics
  const imgRegex = /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/gi;
  let imgMatch;
  while ((imgMatch = imgRegex.exec(tex)) !== null) {
    const rawTarget = imgMatch[1].trim();
    const normalized = normalizeAssetPath(rawTarget).toLowerCase();

    // Check path traversal
    if (/\.\.[/\\]/.test(normalized) || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
      return { valid: false, error: `Unsafe image path detected: '${rawTarget}'. Absolute paths and path traversal are rejected.` };
    }

    // Check extension
    const dotIndex = normalized.lastIndexOf('.');
    const ext = dotIndex !== -1 ? normalized.slice(dotIndex).toLowerCase() : '';
    if (ext && UNSUPPORTED_IMAGE_EXTS.includes(ext)) {
      return { valid: false, error: `Unsupported image format '${ext}' in '\\includegraphics{${rawTarget}}'.` };
    }

    // Check availability
    let isAvailable = availablePaths.has(normalized);
    if (!isAvailable) {
      for (const sExt of SUPPORTED_IMAGE_EXTS) {
        if (availablePaths.has(`${normalized}${sExt}`)) {
          isAvailable = true;
          break;
        }
      }
    }

    if (!isAvailable) {
      return {
        valid: false,
        error: `Missing image asset: '${rawTarget}' (referenced in '\\includegraphics{${rawTarget}}'). Upload '${rawTarget}' as a template asset before compiling.`,
      };
    }
  }

  return { valid: true };
}

/**
 * Strips filesystem paths and sensitive server details from compiler logs.
 */
function sanitizeDiagnostics(logs, tempDir) {
  if (!logs) return '';
  let sanitized = String(logs);

  if (tempDir) {
    // Escape tempDir for regex replacement
    const escaped = tempDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    sanitized = sanitized.replace(new RegExp(escaped, 'g'), '[workspace]');
  }

  // Strip generic host paths (/tmp/..., C:\..., /app/...)
  sanitized = sanitized.replace(/(?:\/[a-zA-Z0-9._-]+)+\/document\.tex/g, 'document.tex');
  sanitized = sanitized.replace(/(?:[a-zA-Z]:\\[^\\/:*?"<>|\r\n]+\\)*document\.tex/g, 'document.tex');

  return sanitized.trim();
}

/**
 * Creates the HTTP compilation server instance.
 */
function createServer(options = {}) {
  const secret = options.secret || process.env.LATEX_COMPILER_SECRET || process.env.COMPILER_SECRET || '';

  return http.createServer((req, res) => {
    // Health check endpoint (unauthenticated)
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', worker: 'careeros-tectonic-worker' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/compile') {
      // 1. Authenticate with constant-time check
      if (!secret || !verifySecret(req, secret)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: false,
          error: 'Unauthorized',
          logs: 'Compiler worker authentication failed: invalid or missing secret.',
          statusCode: 403,
        }));
        return;
      }

      // 2. Read request body with size protection
      let body = '';
      let bodyLength = 0;
      let isTooLarge = false;

      req.on('data', (chunk) => {
        bodyLength += chunk.length;
        if (bodyLength > MAX_BODY_SIZE) {
          isTooLarge = true;
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: 'Payload Too Large',
            logs: `Request payload exceeds maximum size limit of ${MAX_BODY_SIZE} bytes.`,
            statusCode: 413,
          }));
          req.destroy();
          return;
        }
        body += chunk;
      });

      req.on('end', () => {
        if (isTooLarge) return;

        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: 'Malformed JSON payload',
            logs: 'Request body must be valid JSON.',
            statusCode: 400,
          }));
          return;
        }

        const { texSource, compiler = 'tectonic', timeoutMs = DEFAULT_TIMEOUT_MS, resources = [] } = parsed;

        // 3. Strict compiler restriction: reject any engine other than tectonic
        if (compiler && compiler !== 'tectonic') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: `Unsupported compiler: '${compiler}'. Only 'tectonic' is supported by the isolated worker.`,
            logs: `Preflight validation rejected compiler: '${compiler}'. Only 'tectonic' is supported.`,
            statusCode: 400,
          }));
          return;
        }

        // 4. Preflight source and asset validation
        const preflight = validateLatexSource(texSource, resources);
        if (!preflight.valid) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: preflight.error,
            logs: `Preflight validation rejected source: ${preflight.error}`,
            statusCode: 400,
          }));
          return;
        }

        // 5. Isolated compilation execution in restricted temporary workspace
        const cacheDir = process.env.TECTONIC_CACHE_DIR || path.join(os.tmpdir(), 'cache');
        try { fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 }); } catch { /* ignore */ }

        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tectonic-worker-'), { mode: 0o700 });
        const texPath = path.join(tempDir, 'document.tex');
        const pdfPath = path.join(tempDir, 'document.pdf');
        const effectiveTimeout = Math.min(Math.max(timeoutMs, 1000), MAX_TIMEOUT_MS);

        try {
          // Write template assets if provided
          if (Array.isArray(resources) && resources.length > 0) {
            for (const resItem of resources) {
              const normRelPath = normalizeAssetPath(resItem.path);
              const targetPath = path.resolve(tempDir, normRelPath);
              if (!targetPath.startsWith(tempDir + path.sep)) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  success: false,
                  error: `Path traversal blocked for asset: ${resItem.path}`,
                  logs: 'Path traversal attempt rejected.',
                  statusCode: 400,
                }));
                return;
              }
              if (targetPath === texPath || targetPath === pdfPath) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  success: false,
                  error: `Asset path conflicts with document artifacts: ${resItem.path}`,
                  logs: 'Asset cannot overwrite document.tex or document.pdf.',
                  statusCode: 400,
                }));
                return;
              }
              const dir = path.dirname(targetPath);
              if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
              }
              const assetBuf = Buffer.from(resItem.contentBase64, 'base64');
              fs.writeFileSync(targetPath, assetBuf, { mode: 0o600 });
            }
          }

          // Tectonic uses XeTeX (which embeds Unicode natively) and does not define pdfTeX's \pdfgentounicode primitive.
          // Neutralize glyphtounicode commands using TeX no-op \relax ONLY in the temporary compilation file, leaving saved .tex intact.
          const compileReadySource = texSource
            .replace(/\\input\{glyphtounicode(?:\.tex)?\}/g, '\\relax')
            .replace(/\\pdfgentounicode\s*=\s*\d+/g, '\\relax');

          fs.writeFileSync(texPath, compileReadySource, 'utf8');

          // Build isolated process arguments: strictly offline cached untrusted tectonic with no shell
          const command = options.customRunner || 'tectonic';
          const args = ['--chatter', 'minimal', '--only-cached', '--untrusted', '--outdir', tempDir, texPath];

          const child = execFile(
            command,
            args,
            {
              cwd: tempDir,
              shell: false,
              timeout: effectiveTimeout,
              killSignal: 'SIGKILL',
              maxBuffer: 5 * 1024 * 1024,
            },
            (err, stdout, stderr) => {
              try {
                const rawLogs = (stdout || '') + '\n' + (stderr || '');
                const logs = sanitizeDiagnostics(rawLogs, tempDir);

                if (err && (err.killed || err.signal === 'SIGKILL' || err.code === 'ETIMEDOUT')) {
                  if (child && !child.killed) {
                    try { child.kill('SIGKILL'); } catch { /* ignore */ }
                  }
                  res.writeHead(504, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({
                    success: false,
                    error: 'Compilation timeout',
                    logs: `Compilation timed out after ${effectiveTimeout / 1000}s.`,
                    statusCode: 504,
                  }));
                  return;
                }

                if (fs.existsSync(pdfPath)) {
                  const pdfBuffer = fs.readFileSync(pdfPath);

                  // Enforce maximum generated PDF output limit (10MB)
                  if (pdfBuffer.length > 10 * 1024 * 1024) {
                    res.writeHead(413, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({
                      success: false,
                      error: 'Output size limit exceeded',
                      logs: 'Generated PDF exceeds maximum size limit of 10MB.',
                      statusCode: 413,
                    }));
                    return;
                  }

                  if (pdfBuffer.length > 0 && pdfBuffer.subarray(0, 5).toString('ascii') === '%PDF-') {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({
                      success: true,
                      pdfBase64: pdfBuffer.toString('base64'),
                      logs: logs || 'Compiled successfully.',
                      statusCode: 200,
                    }));
                    return;
                  }
                }

                // If PDF was not produced or invalid
                res.writeHead(422, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  success: false,
                  error: 'LaTeX compilation failed',
                  logs: logs || 'Compiler produced no PDF output.',
                  statusCode: 422,
                }));
              } finally {
                // Guaranteed temp directory cleanup
                try {
                  fs.rmSync(tempDir, { recursive: true, force: true });
                } catch {
                  // Ignore cleanup errors
                }
              }
            }
          );
        } catch (execErr) {
          try {
            fs.rmSync(tempDir, { recursive: true, force: true });
          } catch {
            // Ignore cleanup errors
          }
          const msg = execErr instanceof Error ? execErr.message : String(execErr);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            error: 'Internal execution error',
            logs: sanitizeDiagnostics(msg, tempDir),
            statusCode: 500,
          }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });
}

// Start standalone server when executed directly
if (require.main === module) {
  const server = createServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[CareerOS Tectonic Worker] Listening on port ${PORT}`);
  });
}

module.exports = {
  createServer,
  verifySecret,
  validateLatexSource,
  validateAssetSignature,
  normalizeAssetPath,
  sanitizeDiagnostics,
  MAX_BODY_SIZE,
  MAX_SOURCE_LENGTH,
  MAX_RESOURCE_COUNT,
  MAX_SINGLE_ASSET_SIZE,
  MAX_TOTAL_ASSETS_SIZE,
};
