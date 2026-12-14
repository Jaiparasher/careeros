/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Build-time helper for CareerOS Tectonic Docker image.
 * Starts a temporary localhost HTTP forwarder to Tectonic's CDN so build-time
 * seeding handles range requests cleanly without hitting relay DNS failures or 429s.
 * Deleted after /opt/tectonic-cache is populated; never shipped in /app.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const UPSTREAM_BASE = 'https://data1.fullyjustified.net';
const BUNDLE_PATH = '/tlextras-2022.0r0.tar';

async function fetchWithRetry(url, init, attempts = 8) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 429 || res.status === 503 || res.status === 502) {
        if (i < attempts - 1) {
          const retryAfterSec = parseInt(res.headers.get('retry-after') || '', 10);
          const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(20_000, retryAfterSec * 1000)
            : Math.min(15_000, 1500 * (i + 1));
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1500 * (i + 1))));
      }
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

function runAsync(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      const targetUrl = `${UPSTREAM_BASE}${req.url}`;
      const headers = {};
      if (req.headers.range) {
        headers.Range = req.headers.range;
      }

      const upstream = await fetchWithRetry(targetUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers,
      });

      const outHeaders = {};
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        const val = upstream.headers.get(h);
        if (val) outHeaders[h] = val;
      }

      if (req.method === 'HEAD') {
        res.writeHead(upstream.status, outHeaders);
        res.end();
        return;
      }

      const bodyBuf = Buffer.from(await upstream.arrayBuffer());
      outHeaders['content-length'] = String(bodyBuf.length);
      res.writeHead(upstream.status, outHeaders);
      res.end(bodyBuf);
    } catch (err) {
      res.writeHead(502);
      res.end(err instanceof Error ? err.message : String(err));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const localBundleUrl = `http://127.0.0.1:${port}${BUNDLE_PATH}`;

  try {
    const baseSeed = fs.readFileSync('/tmp/seed.tex', 'utf8');
    fs.writeFileSync('/tmp/seed10.tex', baseSeed.replace('11pt', '10pt'));
    fs.writeFileSync('/tmp/seed12.tex', baseSeed.replace('11pt', '12pt'));

    const cmSeed = fs.readFileSync('/tmp/seed-cm-fonts.tex', 'utf8');
    fs.writeFileSync('/tmp/seed-cm-fonts10.tex', cmSeed.replace('11pt]{article}', '10pt]{article}'));
    fs.writeFileSync('/tmp/seed-cm-fonts12.tex', cmSeed.replace('11pt]{article}', '12pt]{article}'));
    fs.writeFileSync('/tmp/seed-cm-ext8.tex', cmSeed.replace('11pt]{article}', '8pt]{extarticle}'));
    fs.writeFileSync('/tmp/seed-cm-ext9.tex', cmSeed.replace('11pt]{article}', '9pt]{extarticle}'));
    fs.writeFileSync('/tmp/seed-cm-ext14.tex', cmSeed.replace('11pt]{article}', '14pt]{extarticle}'));

    fs.writeFileSync('/tmp/seed-sourcesans-cm.tex', [
      '\\documentclass[letterpaper,11pt]{article}',
      '\\usepackage[default]{sourcesanspro}',
      '\\usepackage{latexsym,amsmath,amssymb,fontawesome5,marvosym}',
      '\\begin{document}',
      '{\\tiny\\underline{Tiny} $|$ $\\bullet$ $x_i^2$} {\\scriptsize\\underline{Script} $|$ $\\bullet$ $x_i^2$}',
      '{\\footnotesize\\underline{Foot} $|$ $\\bullet$ $x_i^2$} {\\small\\underline{Small} $|$ $\\bullet$ $x_i^2$}',
      '{\\normalsize\\underline{Norm} $|$ $\\bullet$ $\\sum_{i=1}^n x_i$} {\\large\\underline{Large} $|$ $\\bullet$}',
      '\\end{document}',
    ].join('\n'));

    fs.writeFileSync('/tmp/seed-cm-t1.tex', [
      '\\documentclass[11pt]{article}',
      '\\usepackage[T1]{fontenc}',
      '\\usepackage{amsmath,amssymb}',
      '\\begin{document}',
      '{\\tiny T \\textbf{B} \\textit{I} \\textsf{S} \\texttt{M} \\underline{U} $a_i$} ',
      '{\\scriptsize T \\textbf{B} \\textit{I} \\underline{U} $a_i$} ',
      '{\\footnotesize T \\textbf{B} \\textit{I} \\textsl{Sl} \\textsc{Sc} \\textsf{S} \\texttt{M} \\underline{U} $a_i^2$} ',
      '{\\small T \\textbf{B} \\textit{I} \\underline{U} $a_i^2$} ',
      '{\\normalsize T \\textbf{B} \\textit{I} \\textsl{Sl} \\textsc{Sc} \\textsf{S} \\texttt{M} \\underline{U} $\\sum x_i$} ',
      '{\\large T \\textbf{B} \\textit{I} \\underline{U}} {\\Large T \\textbf{B}}',
      '\\end{document}',
    ].join('\n'));

    const seedFiles = [
      '/tmp/seed.tex',
      '/tmp/seed10.tex',
      '/tmp/seed12.tex',
      '/tmp/seed-extras.tex',
      '/tmp/seed-cm-fonts.tex',
      '/tmp/seed-cm-fonts10.tex',
      '/tmp/seed-cm-fonts12.tex',
      '/tmp/seed-cm-ext8.tex',
      '/tmp/seed-cm-ext9.tex',
      '/tmp/seed-cm-ext14.tex',
      '/tmp/seed-sourcesans-cm.tex',
      '/tmp/seed-cm-t1.tex',
    ];

    for (const texFile of seedFiles) {
      console.log(`[seed-runner] Pre-seeding ${texFile}...`);
      await runAsync('tectonic', ['-w', localBundleUrl, '--outdir', '/tmp', texFile]);
    }

    // Alias default Tectonic relay URL to the seeded bundle digest so runtime
    // `tectonic --only-cached` resolves cleanly offline without `-w` flags.
    const cacheDir = process.env.TECTONIC_CACHE_DIR || '/opt/tectonic-cache';
    const urlsDir = path.join(cacheDir, 'urls');
    const urlFiles = fs.readdirSync(urlsDir).filter((f) => f.includes('127.0.0.1'));
    if (urlFiles.length > 0) {
      const digest = fs.readFileSync(path.join(urlsDir, urlFiles[0]), 'utf8').trim();
      fs.writeFileSync(
        path.join(urlsDir, 'https,58,,47,,47,relay.fullyjustified.net,47,default_bundle_v33.tar'),
        digest,
        'utf8'
      );
      fs.unlinkSync(path.join(urlsDir, urlFiles[0]));
      console.log(`[seed-runner] Aliased default_bundle_v33.tar -> ${digest}`);
    }
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error('[seed-runner] Failed:', err);
  process.exit(1);
});
