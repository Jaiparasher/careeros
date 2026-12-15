/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * CareerOS Isolated Multi-Language DSA Execution HTTP Worker
 *
 * Security model:
 * - Constant-time shared-secret authentication (X-Runner-Secret or Authorization: Bearer)
 * - Strictly capped body size (256 KB), source size (128 KB), test count (<= 25)
 * - Isolated per-request temp workspace under /sandbox (0700) always deleted in finally
 * - Child execution receives minimal sanitized env (secret NEVER passed to user code)
 * - Per-process wall timeout + SIGKILL and output ceiling (64 KB)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MAX_BODY_BYTES = 256 * 1024;
const MAX_SOURCE_BYTES = 128 * 1024;
const MAX_TESTS = 25;
const MAX_STREAM_BYTES = 64 * 1024;
const COMPILE_TIMEOUT_MS = 15_000;
const SUPPORTED_LANGUAGES = new Set(['Java', 'C++', 'Python', 'JavaScript']);

function normalizeSecret(val) {
  if (typeof val !== 'string') return '';
  return val.trim();
}

function verifySecret(reqSecret, configuredSecret) {
  const candidate = normalizeSecret(reqSecret);
  const expected = normalizeSecret(configuredSecret);
  if (!expected || !candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    crypto.timingSafeEqual(b, b);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function sanitizeOutput(text, workDir) {
  if (!text) return '';
  let out = String(text);
  if (workDir) {
    out = out.split(workDir).join('/sandbox');
  }
  return out.length > 2000 ? out.slice(0, 2000) + '\n... [truncated]' : out;
}

function normalizeOutput(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/g, ''))
    .join('\n')
    .trim();
}

function runProcess(command, args, opts) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let outputOverflow = false;
    let settled = false;

    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: {
        PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        HOME: opts.cwd,
        LANG: 'C.UTF-8',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }, opts.timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdoutBytes < MAX_STREAM_BYTES) {
        const remaining = MAX_STREAM_BYTES - stdoutBytes;
        const slice = chunk.subarray(0, remaining);
        stdout += slice.toString('utf8');
      }
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STREAM_BYTES * 4 && !outputOverflow) {
        outputOverflow = true;
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrBytes < MAX_STREAM_BYTES) {
        const remaining = MAX_STREAM_BYTES - stderrBytes;
        const slice = chunk.subarray(0, remaining);
        stderr += slice.toString('utf8');
      }
      stderrBytes += chunk.length;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsedMs = Number((process.hrtime.bigint() - startNs) / BigInt(1_000_000));
      resolve({
        exitCode: -1,
        signal: null,
        timedOut: false,
        stdout,
        stderr: err.message,
        runtimeMs: elapsedMs,
      });
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsedMs = Number((process.hrtime.bigint() - startNs) / BigInt(1_000_000));
      resolve({
        exitCode: typeof code === 'number' ? code : -1,
        signal: signal || null,
        timedOut,
        stdout,
        stderr,
        runtimeMs: elapsedMs,
      });
    });

    if (typeof opts.stdin === 'string') {
      child.stdin.on('error', () => {
        /* ignore EPIPE if process exited early */
      });
      child.stdin.end(opts.stdin);
    } else {
      child.stdin.end();
    }
  });
}

function validateExecuteRequest(body) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Request payload must be a JSON object.' };
  }
  const { language, sourceCode, testCases } = body;
  if (!SUPPORTED_LANGUAGES.has(language)) {
    return { valid: false, error: `Unsupported language '${language}'.` };
  }
  if (typeof sourceCode !== 'string' || sourceCode.trim().length === 0) {
    return { valid: false, error: 'Empty sourceCode supplied.' };
  }
  if (Buffer.byteLength(sourceCode, 'utf8') > MAX_SOURCE_BYTES || sourceCode.includes('\0')) {
    return { valid: false, error: 'sourceCode exceeds 128 KB limit or contains null bytes.' };
  }
  if (!Array.isArray(testCases) || testCases.length === 0 || testCases.length > MAX_TESTS) {
    return { valid: false, error: `testCases must contain between 1 and ${MAX_TESTS} items.` };
  }
  for (const tc of testCases) {
    if (!tc || typeof tc.inputText !== 'string' || typeof tc.expectedOutput !== 'string') {
      return { valid: false, error: 'Each testCase requires inputText and expectedOutput strings.' };
    }
    if (Buffer.byteLength(tc.inputText, 'utf8') > 32 * 1024 || Buffer.byteLength(tc.expectedOutput, 'utf8') > 32 * 1024) {
      return { valid: false, error: 'Individual testCase input or expectedOutput exceeds 32 KB.' };
    }
  }
  return { valid: true };
}

async function executeSubmission(payload) {
  const sandboxRoot = process.env.DSA_SANDBOX_DIR || '/sandbox';
  fs.mkdirSync(sandboxRoot, { recursive: true, mode: 0o700 });
  const workDir = fs.mkdtempSync(path.join(sandboxRoot, 'job-'), { mode: 0o700 });

  const {
    language,
    sourceCode,
    testCases,
    timeLimitMs = 2000,
    redactOutputs = true,
  } = payload;

  const baseLimit = Math.min(Math.max(Number(timeLimitMs) || 2000, 250), 5000);
  // JVM warm startup requires a modest extra wall-clock buffer compared to native/Python
  const perCaseTimeoutMs = language === 'Java' ? Math.min(6000, baseLimit + 1500) : baseLimit;

  try {
    let runCmd;
    let runArgs;

    if (language === 'Java') {
      const filePath = path.join(workDir, 'Main.java');
      fs.writeFileSync(filePath, sourceCode, 'utf8');
      const compile = await runProcess(
        'javac',
        [
          '-J-Xmx192m',
          '-J-Xms16m',
          '-J-XX:+UseSerialGC',
          '-J-XX:TieredStopAtLevel=1',
          '-encoding',
          'UTF-8',
          'Main.java',
        ],
        { cwd: workDir, timeoutMs: COMPILE_TIMEOUT_MS }
      );
      if (compile.timedOut || compile.exitCode !== 0) {
        return {
          success: true,
          verdict: 'compile_error',
          passedCount: 0,
          totalCount: testCases.length,
          runtimeMs: compile.runtimeMs,
          stderrExcerpt: sanitizeOutput(compile.stderr || compile.stdout || 'Java compilation failed.', workDir),
          failedCaseIndex: null,
          results: [],
        };
      }
      runCmd = 'java';
      runArgs = [
        '-Xmx192m',
        '-Xms16m',
        '-XX:+UseSerialGC',
        '-XX:TieredStopAtLevel=1',
        'Main',
      ];
    } else if (language === 'C++') {
      const cppPath = path.join(workDir, 'main.cpp');
      const binPath = path.join(workDir, 'sol');
      fs.writeFileSync(cppPath, sourceCode, 'utf8');
      const compile = await runProcess(
        'g++',
        ['-O2', '-std=c++17', '-pipe', cppPath, '-o', binPath],
        { cwd: workDir, timeoutMs: COMPILE_TIMEOUT_MS }
      );
      if (compile.timedOut || compile.exitCode !== 0) {
        return {
          success: true,
          verdict: 'compile_error',
          passedCount: 0,
          totalCount: testCases.length,
          runtimeMs: compile.runtimeMs,
          stderrExcerpt: sanitizeOutput(compile.stderr || compile.stdout || 'C++ compilation failed.', workDir),
          failedCaseIndex: null,
          results: [],
        };
      }
      runCmd = binPath;
      runArgs = [];
    } else if (language === 'Python') {
      const pyPath = path.join(workDir, 'main.py');
      fs.writeFileSync(pyPath, sourceCode, 'utf8');
      runCmd = 'python3';
      runArgs = ['-B', pyPath];
    } else {
      const jsPath = path.join(workDir, 'main.js');
      fs.writeFileSync(jsPath, sourceCode, 'utf8');
      runCmd = 'node';
      runArgs = ['--max-old-space-size=192', jsPath];
    }

    let passedCount = 0;
    let maxRuntimeMs = 0;
    let overallVerdict = 'accepted';
    let firstStderr = '';
    let failedCaseIndex = null;
    const results = [];

    for (let i = 0; i < testCases.length; i++) {
      const tc = testCases[i];
      const execRes = await runProcess(runCmd, runArgs, {
        cwd: workDir,
        stdin: tc.inputText,
        timeoutMs: perCaseTimeoutMs,
      });

      if (execRes.runtimeMs > maxRuntimeMs) {
        maxRuntimeMs = execRes.runtimeMs;
      }

      const normActual = normalizeOutput(execRes.stdout);
      const normExpected = normalizeOutput(tc.expectedOutput);
      let caseStatus = 'passed';

      if (execRes.timedOut) {
        caseStatus = 'time_limit_exceeded';
        if (overallVerdict === 'accepted') {
          overallVerdict = 'time_limit_exceeded';
          failedCaseIndex = i;
          firstStderr = `Time limit exceeded (${perCaseTimeoutMs}ms)`;
        }
      } else if (execRes.exitCode !== 0) {
        const errText = sanitizeOutput(execRes.stderr || '', workDir);
        const isOom = execRes.signal === 'SIGKILL' || /OutOfMemoryError|std::bad_alloc|MemoryError/i.test(errText);
        caseStatus = isOom ? 'memory_limit_exceeded' : 'runtime_error';
        if (overallVerdict === 'accepted') {
          overallVerdict = caseStatus;
          failedCaseIndex = i;
          firstStderr = errText || `Exited with status ${execRes.exitCode}`;
        }
      } else if (normActual !== normExpected) {
        caseStatus = 'wrong_answer';
        if (overallVerdict === 'accepted') {
          overallVerdict = 'wrong_answer';
          failedCaseIndex = i;
          firstStderr = redactOutputs ? '' : sanitizeOutput(execRes.stderr || '', workDir);
        }
      } else {
        passedCount++;
      }

      if (!redactOutputs) {
        results.push({
          orderIndex: typeof tc.orderIndex === 'number' ? tc.orderIndex : i,
          passed: caseStatus === 'passed',
          status: caseStatus,
          runtimeMs: execRes.runtimeMs,
          actualOutput: sanitizeOutput(execRes.stdout, workDir),
          expectedOutput: tc.expectedOutput,
          stderr: sanitizeOutput(execRes.stderr, workDir),
        });
      }
    }

    return {
      success: true,
      verdict: overallVerdict,
      passedCount,
      totalCount: testCases.length,
      runtimeMs: maxRuntimeMs,
      stderrExcerpt: firstStderr || null,
      failedCaseIndex,
      results,
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function createServer(options = {}) {
  const configuredSecret = normalizeSecret(
    options.secret ?? process.env.DSA_RUNNER_SECRET ?? ''
  );

  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          worker: 'careeros-dsa-runner-worker',
          languages: Array.from(SUPPORTED_LANGUAGES),
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/execute') {
      const rawRunnerHeader = req.headers['x-runner-secret'];
      const authHeader = req.headers['authorization'];
      const headerSecret = typeof rawRunnerHeader === 'string' ? rawRunnerHeader : '';
      const bearer =
        !headerSecret && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7)
          : '';
      const reqSecret = headerSecret || bearer;

      if (!verifySecret(reqSecret, configuredSecret)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Unauthorized runner request.' }));
        return;
      }

      let rawBody = '';
      let byteCount = 0;
      let aborted = false;

      req.on('data', (chunk) => {
        byteCount += chunk.length;
        if (byteCount > MAX_BODY_BYTES) {
          aborted = true;
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Payload too large.' }));
          req.destroy();
          return;
        }
        rawBody += chunk.toString('utf8');
      });

      req.on('end', async () => {
        if (aborted) return;
        let parsed;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Malformed JSON body.' }));
          return;
        }

        const validation = validateExecuteRequest(parsed);
        if (!validation.valid) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: validation.error }));
          return;
        }

        try {
          const execResult = await executeSubmission(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(execResult));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              verdict: 'internal_error',
              error: err instanceof Error ? err.message : 'Worker execution failure.',
            })
          );
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'Not found' }));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8090);
  const configuredSecret = normalizeSecret(process.env.DSA_RUNNER_SECRET ?? '');
  if (!configuredSecret || configuredSecret.length < 16) {
    console.error(
      `[dsa-runner-worker] DSA_RUNNER_SECRET is missing or shorter than 16 characters (len=${configuredSecret.length}); requests will fail authentication.`
    );
  }
  const server = createServer({ secret: configuredSecret });
  server.listen(port, '0.0.0.0', () => {
    console.log(
      `[dsa-runner-worker] Listening on 0.0.0.0:${port} (secret_configured=${configuredSecret.length >= 16})`
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createServer, verifySecret, normalizeOutput, validateExecuteRequest };
