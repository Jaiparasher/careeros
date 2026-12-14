import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PDFDocument } from "pdf-lib";
import http from "http";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractPdfPageCount,
  TectonicWorkerCompilerAdapter,
  YtotechCompilerAdapter,
  MockLatexCompilerAdapter,
  validateLatexSourceForWorker,
  compileWorkerRequestSchema,
  CompilerResource,
} from "@/features/optimizer/compiler-adapter";
import {
  analyzeLatexDependencies,
  validateAssetSignature,
} from "@/features/optimizer/dependency-analyzer";
import {
  applyPageFitPass,
  PAGE_FIT_PASSES,
  detectCurrentPageFitPass,
  stripPageFitPasses,
} from "@/features/optimizer/page-verifier";
import { recompileVersionAction } from "@/features/optimizer/actions";
import { AtsOptimizerService } from "@/features/optimizer/optimizer-service";

// Import isolated worker functions directly
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createServer, verifySecret } = require("../docker/latex-worker/server");

// Store real fetch
const realFetch = globalThis.fetch;

// Mock Supabase
let mockUser: { id: string; email: string } | null = null;
let mockSupabase: Record<string, unknown>;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => mockSupabase),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("Batch 2: Isolated Tectonic Compiler Worker, Adapter Security & Failure Handling", () => {
  const validPreamble = `\\documentclass{article}
\\usepackage{sourcesanspro}
\\pdfgentounicode=1`;
  const validBody = `\\begin{document}
\\section{Experience}
Software engineer at Tech Corp.
\\end{document}`;
  const validLatex = `${validPreamble}\n${validBody}`;

  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = realFetch;
  });

  // ─── 1. BINARY PDF PAGE-COUNT VERIFICATION ─────────────────────────────────
  describe("1. Binary PDF Page-Count Extraction via pdf-lib", () => {
    it("correctly identifies a 1-page PDF as isOnePage = true", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([600, 800]);
      const pdfBytes = await doc.save();
      const buffer = Buffer.from(pdfBytes);

      const info = await extractPdfPageCount(buffer);
      expect(info.pageCount).toBe(1);
      expect(info.isOnePage).toBe(true);
    });

    it("correctly identifies a 2-page PDF as isOnePage = false", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([600, 800]);
      doc.addPage([600, 800]);
      const pdfBytes = await doc.save();
      const buffer = Buffer.from(pdfBytes);

      const info = await extractPdfPageCount(buffer);
      expect(info.pageCount).toBe(2);
      expect(info.isOnePage).toBe(false);
    });

    it("throws an informative error if buffer is not a valid PDF", async () => {
      const invalidBuffer = Buffer.from("Not a pdf file content");
      await expect(extractPdfPageCount(invalidBuffer)).rejects.toThrow(
        "Failed to parse compiled PDF binary structure"
      );
    });

    it("throws an informative error if PDF contains zero pages", async () => {
      const zeroPagePdfBytes = Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 0 /Kids [] >>\nendobj\nxref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \ntrailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n110\n%%EOF"
      );
      await expect(extractPdfPageCount(zeroPagePdfBytes)).rejects.toThrow(
        "Invalid PDF page count: 0"
      );
    });
  });

  // ─── 2. PREFLIGHT INPUT VALIDATION & INPUT HARDENING ───────────────────────
  describe("2. Preflight Input Validation & Hardening", () => {
    it("rejects empty LaTeX source", () => {
      const result = validateLatexSourceForWorker("   ");
      expect(result.valid).toBe(false);
      expect(result.error).toContain("Empty LaTeX source");
    });

    it("rejects source exceeding 100,000 characters", () => {
      const hugeSource = "\\documentclass{article}\\begin{document}" + "x".repeat(100_001) + "\\end{document}";
      const result = validateLatexSourceForWorker(hugeSource);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("100,000 characters");
    });

    it("rejects binary null bytes", () => {
      const nullByteSource = `\\documentclass{article}\\begin{document}Hello\0World\\end{document}`;
      const result = validateLatexSourceForWorker(nullByteSource);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("null bytes");
    });

    it("rejects missing document boundaries", () => {
      const brokenDoc = "\\documentclass{article}\nHello World";
      const result = validateLatexSourceForWorker(brokenDoc);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("missing \\documentclass, \\begin{document}, or \\end{document}");
    });

    it("blocks shell escape attempts (\\write18)", () => {
      const malicious = `\\documentclass{article}
\\begin{document}
\\immediate\\write18{rm -rf /}
\\end{document}`;
      const result = validateLatexSourceForWorker(malicious);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("Dangerous shell escape");
    });

    it("blocks dangerous TeX file I/O primitives (\\openin, \\openout, including numbered streams)", () => {
      for (const snippet of [
        "\\openin\\myread=/etc/passwd",
        "\\openout1=/tmp/pwn",
        "\\openin0=/etc/shadow",
        "\\read0 to \\x",
      ]) {
        const dangerousIo = `\\documentclass{article}
\\begin{document}
${snippet}
\\end{document}`;
        const result = validateLatexSourceForWorker(dangerousIo);
        expect(result.valid).toBe(false);
        expect(result.error).toContain("Dangerous TeX file I/O primitive");
      }
    });

    it("blocks path traversal attempts (../)", () => {
      const traversal = `\\documentclass{article}
\\begin{document}
\\input{../../secret.tex}
\\end{document}`;
      const result = validateLatexSourceForWorker(traversal);
      expect(result.valid).toBe(false);
      expect(result.error).toMatch(/Path traversal|Unsupported multi-file/);
    });

    it("rejects missing local image dependencies (\\includegraphics) without silently stripping them", () => {
      const imgDoc = `\\documentclass{article}
\\begin{document}
\\includegraphics[width=2in]{photo.jpg}
\\end{document}`;
      const result = validateLatexSourceForWorker(imgDoc);
      expect(result.valid).toBe(false);
      expect(result.error).toContain("\\includegraphics");
      expect(result.error).toContain("Missing image asset");
    });

    it("accepts valid, clean single-file LaTeX source", () => {
      const result = validateLatexSourceForWorker(validLatex);
      expect(result.valid).toBe(true);
      expect(result.error).toBeUndefined();
    });
  });

  // ─── 3. TECTONIC WORKER COMPILER ADAPTER ───────────────────────────────────
  describe("3. TectonicWorkerCompilerAdapter Contract & Fail-Closed Behavior", () => {
    const mockWorkerUrl = "http://127.0.0.1:8080";
    const mockSecret = "secure-worker-secret-at-least-16-chars";

    it("fails closed when worker URL is not configured", async () => {
      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: "",
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(503);
      expect(result.error).toContain("worker is not configured");
      expect(result.logs).toContain("Public compiler fallback is disabled");
    });

    it("fails closed when worker secret is not configured", async () => {
      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: "",
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(503);
      expect(result.error).toContain("authentication is not configured");
      expect(result.logs).toContain("Fail-closed: compilation aborted");
    });

    it("rejects preflight violations before making network requests", async () => {
      const mockFetch = vi.fn();
      global.fetch = mockFetch;

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({
        texSource: "\\documentclass{article}\\begin{document}\\write18{whoami}\\end{document}",
      });

      expect(mockFetch).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(400);
      expect(result.error).toContain("Dangerous shell escape");
    });

    it("dispatches canonical JSON request with X-Compiler-Secret and parses valid response", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([600, 800]);
      const pdfBytes = await doc.save();
      const pdfBase64 = Buffer.from(pdfBytes).toString("base64");

      let sentHeaders: Headers | undefined;
      let sentBody: string | undefined;

      const mockFetch = vi.fn().mockImplementation((_url, init) => {
        sentHeaders = new Headers(init.headers);
        sentBody = init.body;
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              success: true,
              pdfBase64,
              pageCount: 1,
              isOnePage: true,
              logs: "Compiled successfully with tectonic.",
            }),
        });
      });
      global.fetch = mockFetch;

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({
        texSource: validLatex,
        compiler: "tectonic",
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sentHeaders?.get("X-Compiler-Secret")).toBe(mockSecret);
      expect(sentHeaders?.get("Content-Type")).toBe("application/json");

      // Verify canonical request structure
      const parsedBody = JSON.parse(sentBody!);
      const reqValidation = compileWorkerRequestSchema.safeParse(parsedBody);
      expect(reqValidation.success).toBe(true);
      expect(parsedBody.compiler).toBe("tectonic");

      expect(result.success).toBe(true);
      expect(result.pageCount).toBe(1);
      expect(result.isOnePage).toBe(true);
      expect(result.pdfBuffer).toBeDefined();
      expect(result.statusCode).toBe(200);
    });

    it("rejects malformed worker response (non-JSON)", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => "<html>502 Bad Gateway from Proxy</html>",
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.error).toContain("Malformed worker response");
    });

    it("rejects worker response missing canonical schema fields", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ unexpectedKey: 123 }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.error).toContain("Malformed worker response");
    });

    it("rejects worker response with invalid or missing %PDF- magic bytes", async () => {
      const invalidBase64 = Buffer.from("NOT-A-PDF-FILE-BYTES").toString("base64");
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64: invalidBase64,
            logs: "Fake compile",
          }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.error).toContain("Invalid PDF artifact returned by compiler worker");
    });

    it("fails closed when %PDF- payload has corrupted binary structure (never falls back to pageCount = 1)", async () => {
      const corruptedPdfBytes = Buffer.from("%PDF-1.5\n%corrupted-truncated-xref-body", "utf8");
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64: corruptedPdfBytes.toString("base64"),
            pageCount: 1,
            isOnePage: true,
            logs: "Tectonic output truncated",
          }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.pdfBuffer).toBeUndefined();
      expect(result.pageCount).toBeUndefined();
      expect(result.error).toContain("Corrupted or unreadable PDF artifact");
      expect(result.logs).toContain("PDF structural validation failed");
    });

    it("rejects zero-page PDF payload from compiler worker", async () => {
      const zeroPageBytes = Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 0 /Kids [] >>\nendobj\nxref\n0 3\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \ntrailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n110\n%%EOF"
      );
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64: zeroPageBytes.toString("base64"),
            pageCount: 1,
            logs: "Empty doc",
          }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.pdfBuffer).toBeUndefined();
      expect(result.logs).toContain("Invalid PDF page count: 0");
    });

    it("rejects invalid pageCount metadata types and non-positive values in worker response", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([600, 800]);
      const pdfBase64 = Buffer.from(await doc.save()).toString("base64");

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      for (const badMeta of [0, -1, 1.5, "1"]) {
        global.fetch = vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              success: true,
              pdfBase64,
              pageCount: badMeta,
              logs: "Compiled",
            }),
        });

        const res = await adapter.compile({ texSource: validLatex });
        expect(res.success).toBe(false);
        expect(res.statusCode).toBe(502);
        expect(res.error).toContain("Malformed worker response");
      }
    });

    it("trusts binary pdf-lib page count over inaccurate worker metadata", async () => {
      const doc = await PDFDocument.create();
      doc.addPage([600, 800]);
      doc.addPage([600, 800]);
      const pdfBase64 = Buffer.from(await doc.save()).toString("base64");

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64,
            pageCount: 1,
            isOnePage: true,
            logs: "Inaccurate worker metadata",
          }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(true);
      expect(result.pageCount).toBe(2);
      expect(result.isOnePage).toBe(false);
    });

    it("handles worker 403 authentication failure cleanly", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ success: false, error: "Unauthorized" }),
      });

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: "wrong-secret",
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(403);
      expect(result.error).toContain("Compiler worker authentication failed");
    });

    it("handles connection refused without triggering external fallback", async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED 127.0.0.1:8080"));

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(502);
      expect(result.error).toContain("Compiler worker unavailable");
      expect(result.logs).toContain("Fail-closed: external compiler fallback is disabled");
    });

    it("handles request timeout with status 504", async () => {
      const abortError = new Error("The operation was aborted");
      abortError.name = "AbortError";
      global.fetch = vi.fn().mockRejectedValue(abortError);

      const adapter = new TectonicWorkerCompilerAdapter({
        workerUrl: mockWorkerUrl,
        workerSecret: mockSecret,
      });

      const result = await adapter.compile({ texSource: validLatex, timeoutMs: 1000 });
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(504);
      expect(result.error).toBe("Compilation timeout");
    });

    it("rejects unsupported compiler at schema validation level", () => {
      const invalid = { texSource: validLatex, compiler: "pdflatex" };
      const parsed = compileWorkerRequestSchema.safeParse(invalid);
      expect(parsed.success).toBe(false);
    });

    it("rejects command injection in compiler field at schema validation level", () => {
      const injection = { texSource: validLatex, compiler: "; cat /etc/passwd" };
      const parsed = compileWorkerRequestSchema.safeParse(injection);
      expect(parsed.success).toBe(false);
    });

    it("provides YtotechCompilerAdapter backward compatibility alias pointing to TectonicWorkerCompilerAdapter", () => {
      expect(YtotechCompilerAdapter).toBe(TectonicWorkerCompilerAdapter);
    });
  });

  // ─── 4. ISOLATED WORKER HTTP SERVER INTEGRATION ────────────────────────────
  describe("4. Isolated Worker HTTP Server Implementation & Security", () => {
    let server: http.Server;
    let serverUrl: string;
    const workerSecret = "test-worker-secret-minimum-16-bytes";

    beforeEach(async () => {
      global.fetch = realFetch;
      // Start real in-process worker server on ephemeral port
      server = createServer({ secret: workerSecret });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as { port: number; address: string };
      serverUrl = `http://127.0.0.1:${addr.port}`;
    });

    afterEach(async () => {
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("responds to /health endpoint without authentication", async () => {
      const res = await fetch(`${serverUrl}/health`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.status).toBe("ok");
      expect(data.worker).toBe("careeros-tectonic-worker");
    });

    it("rejects /compile request missing secret with 403", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texSource: validLatex }),
      });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toBe("Unauthorized");
    });

    it("rejects /compile request with invalid secret with 403", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": "invalid-secret-value",
        },
        body: JSON.stringify({ texSource: validLatex }),
      });
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.error).toBe("Unauthorized");
    });

    it("accepts valid secret via X-Compiler-Secret header", async () => {
      // Send malformed LaTeX to test that authentication succeeds and enters compiler pipeline
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": workerSecret,
        },
        body: JSON.stringify({ texSource: "\\broken" }),
      });
      // Authentication passed, preflight rejected invalid LaTeX
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Incomplete LaTeX document");
    });

    it("accepts valid secret via Authorization: Bearer header", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${workerSecret}`,
        },
        body: JSON.stringify({ texSource: "\\broken" }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Incomplete LaTeX document");
    });

    it("blocks shell escape attempts on the worker side", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": workerSecret,
        },
        body: JSON.stringify({
          texSource: "\\documentclass{article}\\begin{document}\\write18{whoami}\\end{document}",
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Dangerous shell escape");
    });

    it("blocks path traversal attempts on the worker side", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": workerSecret,
        },
        body: JSON.stringify({
          texSource: "\\documentclass{article}\\begin{document}\\input{../../etc/passwd}\\end{document}",
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toMatch(/Path traversal|Unsupported multi-file/);
    });

    it("worker HTTP service rejects unsupported compiler with 400", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": workerSecret,
        },
        body: JSON.stringify({
          texSource: validLatex,
          compiler: "pdflatex",
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Unsupported compiler");
    });

    it("worker HTTP service rejects command injection in compiler field with 400", async () => {
      const res = await fetch(`${serverUrl}/compile`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Compiler-Secret": workerSecret,
        },
        body: JSON.stringify({
          texSource: validLatex,
          compiler: "; rm -rf /",
        }),
      });
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("Unsupported compiler");
    });

    it("constant-time secret verification does not leak length information", () => {
      const fakeReq = { headers: { "x-compiler-secret": "short" } };
      expect(verifySecret(fakeReq, "a-very-long-secret-key-123456")).toBe(false);
    });
  });

  // ─── 5. SERVER ACTIONS AUTHORIZATION & PDF STORAGE FAILURE HANDLING ────────
  describe("5. Application Boundary: Ownership & PDF Storage Failure Protection", () => {
    const ownerId = "00000000-0000-4000-a000-000000000001";
    const foreignUserId = "00000000-0000-4000-a000-999999999999";
    const optId = "33333333-3333-4000-a000-333333333333";

    beforeEach(() => {
      mockUser = { id: ownerId, email: "owner@careeros.dev" };
    });

    it("rejects recompilation when caller does not own the optimization", async () => {
      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: { id: foreignUserId } }, error: null })),
        },
        from: vi.fn().mockImplementation(() => ({
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: null, error: new Error("Not found") }),
              }),
            }),
          }),
        })),
      };

      const recompileResult = await recompileVersionAction({
        optimizationId: optId,
        latexSource: validLatex,
      });

      expect(recompileResult.success).toBe(false);
      expect(recompileResult.error).toContain("access denied");
    });

    it("fails closed when PDF storage upload fails (preserves source, marks failed)", async () => {
      // Mock genuine PDF
      const doc = await PDFDocument.create();
      doc.addPage();
      const mockPdfBuffer = Buffer.from(await doc.save());

      const testState: {
        insertedVersion: Record<string, unknown> | null;
        updatedStatus: string | null;
      } = {
        insertedVersion: null,
        updatedStatus: null,
      };

      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "resume_optimizations") {
            const query: Record<string, unknown> = {};
            query.select = vi.fn().mockReturnValue(query);
            query.eq = vi.fn().mockReturnValue(query);
            query.single = vi.fn().mockResolvedValue({
              data: { id: optId, user_id: ownerId },
              error: null,
            });
            query.update = vi.fn().mockImplementation((payload: { status: string }) => {
              testState.updatedStatus = payload.status;
              return query;
            });
            return query;
          }

          if (table === "resume_optimization_versions") {
            const query: Record<string, unknown> = {};
            query.select = vi.fn().mockReturnValue(query);
            query.eq = vi.fn().mockReturnValue(query);
            query.order = vi.fn().mockReturnValue(query);
            query.limit = vi.fn().mockResolvedValue({
              data: [{ version_number: 1 }],
              error: null,
            });
            query.insert = vi.fn().mockImplementation((payload: Record<string, unknown>) => {
              testState.insertedVersion = payload;
              return {
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { ...payload, id: "v-2" },
                    error: null,
                  }),
                }),
              };
            });
            return query;
          }

          return {};
        }),
        storage: {
          from: vi.fn().mockReturnValue({
            // Storage upload fails!
            upload: vi.fn().mockResolvedValue({
              data: null,
              error: new Error("Storage quota exceeded or S3 connection timeout"),
            }),
          }),
        },
      };

      // Mock compiler returning valid PDF
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64: mockPdfBuffer.toString("base64"),
            pageCount: 1,
            isOnePage: true,
            logs: "Tectonic compiled OK",
          }),
      });

      // Pass worker config via env
      process.env.LATEX_COMPILER_WORKER_URL = "http://127.0.0.1:8080";
      process.env.LATEX_COMPILER_SECRET = "secure-worker-secret-123456";

      const recompileResult = await recompileVersionAction({
        optimizationId: optId,
        latexSource: validLatex,
      });

      expect(recompileResult.success).toBe(false);

      // Assert that storage failure prevented marking compilation successful
      expect(testState.insertedVersion).toBeDefined();
      expect(testState.insertedVersion?.storage_path).toBeNull();
      expect(testState.insertedVersion?.compiler_status).toBe("failed");
      expect(testState.insertedVersion?.latex_source).toBe(validLatex); // Preserved!
      expect(testState.insertedVersion?.compiler_logs).toContain("PDF storage upload failed");
      expect(testState.updatedStatus).toBe("failed");
    });

    it("fails closed on malformed %PDF- response during recompileVersionAction without overwriting prior PDF", async () => {
      const corruptedPdf = Buffer.from("%PDF-1.4\n%broken-truncated", "utf8");
      const uploadSpy = vi.fn();
      const testState: {
        insertedVersion: Record<string, unknown> | null;
        updatedStatus: string | null;
      } = {
        insertedVersion: null,
        updatedStatus: null,
      };

      mockSupabase = {
        auth: {
          getUser: vi.fn(async () => ({ data: { user: mockUser }, error: null })),
        },
        from: vi.fn().mockImplementation((table: string) => {
          if (table === "resume_optimizations") {
            const query: Record<string, unknown> = {};
            query.select = vi.fn().mockReturnValue(query);
            query.eq = vi.fn().mockReturnValue(query);
            query.single = vi.fn().mockResolvedValue({
              data: { id: optId, user_id: ownerId },
              error: null,
            });
            query.update = vi.fn().mockImplementation((payload: { status: string }) => {
              testState.updatedStatus = payload.status;
              return query;
            });
            return query;
          }

          if (table === "resume_optimization_versions") {
            const query: Record<string, unknown> = {};
            query.select = vi.fn().mockReturnValue(query);
            query.eq = vi.fn().mockReturnValue(query);
            query.order = vi.fn().mockReturnValue(query);
            query.limit = vi.fn().mockResolvedValue({
              data: [{ version_number: 1 }],
              error: null,
            });
            query.insert = vi.fn().mockImplementation((payload: Record<string, unknown>) => {
              testState.insertedVersion = payload;
              return {
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: { ...payload, id: "v-2" },
                    error: null,
                  }),
                }),
              };
            });
            return query;
          }

          return {};
        }),
        storage: {
          from: vi.fn().mockReturnValue({
            upload: uploadSpy,
          }),
        },
      };

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            pdfBase64: corruptedPdf.toString("base64"),
            pageCount: 1,
            isOnePage: true,
            logs: "Corrupt output",
          }),
      });

      process.env.LATEX_COMPILER_WORKER_URL = "http://127.0.0.1:8080";
      process.env.LATEX_COMPILER_SECRET = "secure-worker-secret-123456";

      const recompileResult = await recompileVersionAction({
        optimizationId: optId,
        latexSource: validLatex,
      });

      expect(recompileResult.success).toBe(false);
      expect(uploadSpy).not.toHaveBeenCalled();
      expect(testState.insertedVersion?.version_number).toBe(2);
      expect(testState.insertedVersion?.storage_path).toBeNull();
      expect(testState.insertedVersion?.page_count).toBeNull();
      expect(testState.insertedVersion?.compiler_status).toBe("failed");
      expect(testState.insertedVersion?.latex_source).toBe(validLatex);
      expect(testState.insertedVersion?.compiler_logs).toContain("PDF structural validation failed");
      expect(testState.updatedStatus).toBe("failed");
    });
  });

  // ─── 6. BOUNDED PAGE-FITTING PASSES ────────────────────────────────────────
  describe("6. Bounded Page-Fitting Adjustments & Formatting Protection", () => {
    it("defines 2 bounded page-fit tuning passes", () => {
      expect(PAGE_FIT_PASSES.length).toBe(2);
      expect(PAGE_FIT_PASSES[0].passNumber).toBe(1);
      expect(PAGE_FIT_PASSES[1].passNumber).toBe(2);
    });

    it("injects Pass 1 safe whitespace compaction into preamble without mutating margins or baseline", () => {
      const preamble = "\\documentclass{article}\n\\usepackage{enumitem}";
      const adjusted = applyPageFitPass(preamble, 1);

      expect(adjusted).toContain("[CareerOS Page-Fit Pass 1: Safe Whitespace Compaction]");
      expect(adjusted).toContain("\\setlength{\\parskip}{0pt}");
      expect(adjusted).toContain("\\@ifpackageloaded{enumitem}");
      // Strict formatting preservation assertions:
      expect(adjusted).not.toContain("\\topmargin");
      expect(adjusted).not.toContain("\\textheight");
      expect(adjusted).not.toContain("\\baselinestretch");
    });

    it("is idempotent: does not duplicate pass 1 if already present", () => {
      const preamble = "\\documentclass{article}\n% [CareerOS Page-Fit Pass 1: Safe Whitespace Compaction]\n\\setlength{\\parskip}{0pt}";
      const adjusted = applyPageFitPass(preamble, 1);

      expect(adjusted).toBe(preamble);
    });

    it("injects Pass 2 high-density whitespace compaction without mutating margins or baseline", () => {
      const preamble = "\\documentclass{article}";
      const adjusted = applyPageFitPass(preamble, 2);

      expect(adjusted).toContain("[CareerOS Page-Fit Pass 2: High-Density Whitespace Tuning]");
      expect(adjusted).toContain("\\setlength{\\parskip}{-0.5pt}");
      expect(adjusted).toContain("\\@ifpackageloaded{enumitem}");
      expect(adjusted).toContain("\\@ifpackageloaded{titlesec}");
      // Strict formatting preservation assertions:
      expect(adjusted).not.toContain("\\topmargin");
      expect(adjusted).not.toContain("\\textheight");
      expect(adjusted).not.toContain("\\baselinestretch");
    });

    it("replaces Pass 1 cleanly when Pass 2 is applied", () => {
      const preamble = "\\documentclass{article}";
      const pass1 = applyPageFitPass(preamble, 1);
      expect(pass1).toContain("[CareerOS Page-Fit Pass 1");

      const pass2 = applyPageFitPass(pass1, 2);
      expect(pass2).toContain("[CareerOS Page-Fit Pass 2");
      expect(pass2).not.toContain("[CareerOS Page-Fit Pass 1");
    });

    it("detects current page-fit pass correctly", () => {
      const cleanDoc = "\\documentclass{article}";
      expect(detectCurrentPageFitPass(cleanDoc)).toBe(0);

      const pass1Doc = applyPageFitPass(cleanDoc, 1);
      expect(detectCurrentPageFitPass(pass1Doc)).toBe(1);

      const pass2Doc = applyPageFitPass(cleanDoc, 2);
      expect(detectCurrentPageFitPass(pass2Doc)).toBe(2);
    });

    it("strips page fit passes cleanly", () => {
      const cleanDoc = "\\documentclass{article}";
      const pass1Doc = applyPageFitPass(cleanDoc, 1);
      const stripped = stripPageFitPasses(pass1Doc);
      expect(stripped).toBe(cleanDoc);
      expect(detectCurrentPageFitPass(stripped)).toBe(0);
    });

    it("safely guards enumitem commands so templates lacking enumitem compile cleanly", () => {
      const templateWithoutEnumitem = "\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}";
      const adjusted = applyPageFitPass(templateWithoutEnumitem, 1);

      // Must be safely enclosed in \@ifpackageloaded{enumitem}
      expect(adjusted).toContain("\\@ifpackageloaded{enumitem}");
      expect(adjusted).toContain("\\let\\orig@itemize\\itemize");
    });
  });

  // ─── 7. MOCK COMPILER ADAPTER ──────────────────────────────────────────────
  describe("7. MockLatexCompilerAdapter", () => {
    it("returns deterministic mock result and executes callback", async () => {
      let called = false;
      const adapter = new MockLatexCompilerAdapter(
        { pageCount: 1, logs: "Mock compile OK" },
        () => {
          called = true;
        }
      );

      const result = await adapter.compile({ texSource: "mock" });
      expect(called).toBe(true);
      expect(result.success).toBe(true);
      expect(result.pageCount).toBe(1);
      expect(result.isOnePage).toBe(true);
      expect(result.logs).toBe("Mock compile OK");
    });
  });

  // ─── 8. BATCH 3: LATEX TEMPLATE COMPATIBILITY & ASSET HANDLING ─────────────
  describe("8. Batch 3: LaTeX Template Compatibility & Asset Handling", () => {
    // Valid magic byte buffers
    const validPngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const validJpegBuffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validPdfBuffer = Buffer.from("%PDF-1.5 mock pdf stream");
    const corruptedBuffer = Buffer.from("Plain text disguised as an image");

    // 8.1 Asset Signature & Magic Bytes Verification
    describe("8.1 Binary Magic Bytes & Asset Signature Verification", () => {
      it("validates authentic PNG magic bytes", () => {
        const res = validateAssetSignature(validPngBuffer, "image/png");
        expect(res.valid).toBe(true);
      });

      it("rejects corrupted PNG files missing magic bytes", () => {
        const res = validateAssetSignature(corruptedBuffer, "image/png");
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Invalid PNG file signature");
      });

      it("validates authentic JPEG magic bytes", () => {
        const res = validateAssetSignature(validJpegBuffer, "image/jpeg");
        expect(res.valid).toBe(true);
      });

      it("rejects corrupted JPEG files missing magic bytes", () => {
        const res = validateAssetSignature(corruptedBuffer, "image/jpeg");
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Invalid JPEG file signature");
      });

      it("validates authentic PDF %PDF- header", () => {
        const res = validateAssetSignature(validPdfBuffer, "application/pdf");
        expect(res.valid).toBe(true);
      });

      it("rejects invalid PDF files missing header", () => {
        const res = validateAssetSignature(corruptedBuffer, "application/pdf");
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Invalid PDF file signature");
      });

      it("rejects empty buffer", () => {
        const res = validateAssetSignature(Buffer.alloc(0), "image/png");
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Empty asset");
      });

      it("rejects unsupported MIME types", () => {
        const res = validateAssetSignature(validPngBuffer, "image/svg+xml");
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Unsupported asset MIME type");
      });
    });

    // 8.2 Preflight Dependency & Template Diagnostics
    describe("8.2 Preflight Dependency Analyzer", () => {
      it("reports clean analysis for standard single-file template", () => {
        const res = analyzeLatexDependencies(validLatex);
        expect(res.hasUnsafeDependencies).toBe(false);
        expect(res.hasUnsupportedDependencies).toBe(false);
        expect(res.hasMissingDependencies).toBe(false);
        expect(res.diagnostics.length).toBe(0);
      });

      it("identifies supported image when provided in available assets", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics[width=1in]{images/headshot.png}
\\end{document}`;
        const res = analyzeLatexDependencies(tex, ["images/headshot.png"]);
        expect(res.hasMissingDependencies).toBe(false);
        expect(res.supportedImages).toContain("images/headshot.png");
      });

      it("diagnoses missing image asset with actionable upload hint", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics{assets/photo.jpg}
\\end{document}`;
        const res = analyzeLatexDependencies(tex, []);
        expect(res.hasMissingDependencies).toBe(true);
        expect(res.missingImages).toContain("assets/photo.jpg");
        const diag = res.diagnostics.find((d) => d.target === "assets/photo.jpg");
        expect(diag?.status).toBe("missing");
        expect(diag?.resolutionHint).toContain("Upload 'assets/photo.jpg' as a template asset");
      });

      it("diagnoses unsupported image format (.svg) with conversion hint", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics{diagram.svg}
\\end{document}`;
        const res = analyzeLatexDependencies(tex, ["diagram.svg"]);
        expect(res.hasUnsupportedDependencies).toBe(true);
        const diag = res.diagnostics.find((d) => d.target === "diagram.svg");
        expect(diag?.status).toBe("unsupported");
        expect(diag?.resolutionHint).toContain("Convert image to PNG, JPG, or PDF");
      });

      it("diagnoses modular multi-file inclusions (\\input) with combining hint", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\input{sections/experience.tex}
\\end{document}`;
        const res = analyzeLatexDependencies(tex);
        expect(res.hasUnsupportedDependencies).toBe(true);
        const diag = res.diagnostics.find((d) => d.type === "input");
        expect(diag?.message).toContain("Modular multi-file LaTeX dependency");
        expect(diag?.resolutionHint).toContain("Combine the content of 'sections/experience.tex' directly");
      });

      it("diagnoses custom document class (altacv) with standard class fallback hint", () => {
        const tex = `\\documentclass{altacv}
\\begin{document}
\\end{document}`;
        const res = analyzeLatexDependencies(tex);
        expect(res.hasUnsupportedDependencies).toBe(true);
        const diag = res.diagnostics.find((d) => d.type === "class");
        expect(diag?.message).toContain("Custom document class 'altacv.cls'");
        expect(diag?.resolutionHint).toContain("Use a standard document class such as 'article'");
      });

      it("detects unsafe path traversal in image paths", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics{../../secret/photo.png}
\\end{document}`;
        const res = analyzeLatexDependencies(tex);
        expect(res.hasUnsafeDependencies).toBe(true);
        const diag = res.diagnostics.find((d) => d.status === "unsafe");
        expect(diag?.message).toContain("Unsafe image path detected");
      });

      it("detects dangerous TeX shell escape (\\write18)", () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\write18{whoami}
\\end{document}`;
        const res = analyzeLatexDependencies(tex);
        expect(res.hasUnsafeDependencies).toBe(true);
        expect(res.diagnostics.some((d) => d.message.includes("\\write18"))).toBe(true);
      });
    });

    // 8.3 Adapter Preflight Validation with Resources
    describe("8.3 Compiler Adapter Preflight Validation with Resources", () => {
      const validDocWithImage = `\\documentclass{article}
\\begin{document}
\\includegraphics{photo.png}
\\end{document}`;

      it("accepts valid LaTeX document when required asset is provided", () => {
        const resources: CompilerResource[] = [
          {
            path: "photo.png",
            contentBase64: validPngBuffer.toString("base64"),
            mimeType: "image/png",
          },
        ];
        const res = validateLatexSourceForWorker(validDocWithImage, resources);
        expect(res.valid).toBe(true);
      });

      it("rejects resource with invalid binary signature", () => {
        const resources: CompilerResource[] = [
          {
            path: "photo.png",
            contentBase64: corruptedBuffer.toString("base64"),
            mimeType: "image/png",
          },
        ];
        const res = validateLatexSourceForWorker(validDocWithImage, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Invalid asset signature for 'photo.png'");
      });

      it("rejects resource exceeding 2MB limit", () => {
        const oversizedBuf = Buffer.alloc(2 * 1024 * 1024 + 10);
        // Put PNG header so magic bytes pass
        validPngBuffer.copy(oversizedBuf);

        const resources: CompilerResource[] = [
          {
            path: "photo.png",
            contentBase64: oversizedBuf.toString("base64"),
            mimeType: "image/png",
          },
        ];
        const res = validateLatexSourceForWorker(validDocWithImage, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("exceeds maximum size limit of 2MB");
      });

      it("rejects aggregate assets exceeding 5MB limit", () => {
        const buf1 = Buffer.alloc(1.8 * 1024 * 1024);
        validPngBuffer.copy(buf1);
        const buf2 = Buffer.alloc(1.8 * 1024 * 1024);
        validPngBuffer.copy(buf2);
        const buf3 = Buffer.alloc(1.8 * 1024 * 1024);
        validPngBuffer.copy(buf3);

        const resources: CompilerResource[] = [
          { path: "img1.png", contentBase64: buf1.toString("base64"), mimeType: "image/png" },
          { path: "img2.png", contentBase64: buf2.toString("base64"), mimeType: "image/png" },
          { path: "img3.png", contentBase64: buf3.toString("base64"), mimeType: "image/png" },
        ];
        const tex = `\\documentclass{article}\\begin{document}\\includegraphics{img1.png}\\includegraphics{img2.png}\\includegraphics{img3.png}\\end{document}`;
        const res = validateLatexSourceForWorker(tex, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Total template assets size exceeds maximum limit of 5MB");
      });

      it("rejects asset list exceeding 10 items", () => {
        const resources: CompilerResource[] = Array.from({ length: 11 }, (_, i) => ({
          path: `img${i}.png`,
          contentBase64: validPngBuffer.toString("base64"),
          mimeType: "image/png" as const,
        }));
        const res = validateLatexSourceForWorker(validLatex, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Too many template assets (11)");
      });

      it("rejects duplicate resource paths", () => {
        const resources: CompilerResource[] = [
          { path: "icons/logo.png", contentBase64: validPngBuffer.toString("base64"), mimeType: "image/png" },
          { path: "icons/logo.png", contentBase64: validPngBuffer.toString("base64"), mimeType: "image/png" },
        ];
        const res = validateLatexSourceForWorker(validLatex, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Duplicate asset path detected");
      });

      it("prohibits asset named document.tex or document.pdf", () => {
        const resources: CompilerResource[] = [
          { path: "document.tex", contentBase64: validPngBuffer.toString("base64"), mimeType: "image/png" },
        ];
        const res = validateLatexSourceForWorker(validLatex, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("conflicts with document build artifacts");
      });

      it("rejects asset path with traversal (../)", () => {
        const resources: CompilerResource[] = [
          { path: "../escape.png", contentBase64: validPngBuffer.toString("base64"), mimeType: "image/png" },
        ];
        const res = validateLatexSourceForWorker(validLatex, resources);
        expect(res.valid).toBe(false);
        expect(res.error).toContain("Unsafe asset path traversal");
      });
    });

    // 8.4 Worker HTTP Server Asset Compilation & Lifecycle Integration
    describe("8.4 Worker HTTP Server Asset Processing Integration", () => {
      let server: http.Server;
      let serverPort: number;
      const testSecret = "test-worker-auth-secret-123456";

      beforeEach(async () => {
        server = createServer({
          secret: testSecret,
          customRunner: "echo", // Fast mock runner for testing asset writing & process spawning
        });

        await new Promise<void>((resolve) => {
          server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            if (addr && typeof addr === "object") {
              serverPort = addr.port;
            }
            resolve();
          });
        });
      });

      afterEach(async () => {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
      });

      it("processes compile request with valid assets and executes tectonic runner", async () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics{profile.png}
\\end{document}`;
        const adapter = new TectonicWorkerCompilerAdapter({
          workerUrl: `http://127.0.0.1:${serverPort}`,
          workerSecret: testSecret,
        });

        // Adapter will post to server with resources
        const res = await adapter.compile({
          texSource: tex,
          compiler: "tectonic",
          resources: [
            {
              path: "profile.png",
              contentBase64: validPngBuffer.toString("base64"),
              mimeType: "image/png",
            },
          ],
        });

        // echo runner doesn't produce PDF, so 422 is the expected compiler outcome from server
        expect(res.statusCode).toBe(422);
        expect(res.logs).toBeDefined();
      });

      it("rejects compile request when referenced image is missing from resources", async () => {
        const tex = `\\documentclass{article}
\\begin{document}
\\includegraphics{missing.png}
\\end{document}`;
        const adapter = new TectonicWorkerCompilerAdapter({
          workerUrl: `http://127.0.0.1:${serverPort}`,
          workerSecret: testSecret,
        });

        const res = await adapter.compile({
          texSource: tex,
          compiler: "tectonic",
          resources: [],
        });

        expect(res.success).toBe(false);
        expect(res.statusCode).toBe(400);
        expect(res.error).toContain("Missing image asset: 'missing.png'");
      });

      it("rejects payload exceeding 8MB size limit with 413", async () => {
        const hugePayload = JSON.stringify({
          texSource: validLatex,
          compiler: "tectonic",
          garbage: "a".repeat(8 * 1024 * 1024 + 100),
        });

        const resp = await fetch(`http://127.0.0.1:${serverPort}/compile`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Compiler-Secret": testSecret,
          },
          body: hugePayload,
        });

        expect(resp.status).toBe(413);
      });
    });

    // 8.5 AI Optimizer Template & Asset Preservation Guardrail
    describe("8.5 AI Optimizer Asset Preservation Guardrail", () => {
      it("throws provider error if Gemini removes required template image asset", async () => {
        const templateWithImage = `\\documentclass{article}
\\begin{document}
\\includegraphics[width=1in]{headshot.png}
\\section{Experience}
Worked at Company A.
\\end{document}`;

        const mockSupabaseClient = {
          from: vi.fn(() => ({
            insert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn(async () => ({ data: { id: "opt-123" }, error: null })),
              })),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(async () => ({ error: null })),
            })),
          })),
          storage: {
            from: vi.fn(() => ({
              upload: vi.fn(async () => ({ error: null })),
            })),
          },
        } as unknown as SupabaseClient;

        const service = new AtsOptimizerService(
          mockSupabaseClient,
          new MockLatexCompilerAdapter()
        );

        // Mock geminiService returning body that omitted \includegraphics
        const geminiServiceModule = await import("@/features/ai");
        vi.spyOn(geminiServiceModule.geminiService, "generateContent").mockResolvedValueOnce({
          text: JSON.stringify({
            optimizedBody: "\\section{Experience}\nOptimized text without image.",
            bulletDiff: [],
            atsObservations: ["Removed image"],
          }),
        } as unknown as Awaited<ReturnType<typeof geminiServiceModule.geminiService.generateContent>>);

        await expect(
          service.runOptimization("user-1", {
            companyName: "Acme",
            targetRole: "Backend Engineer",
            rawJdText: "Java Spring Boot Postgres",
            rawTexSource: templateWithImage,
          })
        ).rejects.toThrow("AI optimizer removed required template image asset: '\\includegraphics{headshot.png}'");
      });
    });
  });
});
