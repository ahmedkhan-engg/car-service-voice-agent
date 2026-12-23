// AutoPro voice agent - small Node server with no external packages.
// Serves the web page (public/) and one API that talks to the AI model.
const http = require('http');
const fs = require('fs');
const path = require('path');

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env file: use real env vars (Railway) */ }

const { handleTurn } = require('./src/agent');
const { pickProvider, getLlmStatus } = require('./src/llm');
const { storageMode } = require('./src/storage');
const { KB } = require('./src/knowledgeBase');
const { runScenarios, toMarkdown } = require('./src/testRunner');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TIMEZONE = process.env.TIMEZONE || 'Asia/Riyadh';
const MAX_BODY = 50 * 1024;
const MAX_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

// Simple rate limit to protect the free API quota: 40 requests per minute per IP.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 40;
}
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  return list
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
}

// ---- Test page: runs the 20 test conversations on the live server ----
// Only works when TEST_RUN_TOKEN is set (Railway Variables). Open /admin/tests?token=YOUR_TOKEN
let testRun = { state: 'idle', done: 0, total: 0, startedAt: null, finishedAt: null, result: null, error: null };

function tokenOk(given) {
  const want = process.env.TEST_RUN_TOKEN || '';
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function startTestRun() {
  testRun = { state: 'running', done: 0, total: 20, startedAt: new Date(), finishedAt: null, result: null, error: null };
  runScenarios({ timeZone: TIMEZONE, onProgress: (r, done, total) => { testRun.done = done; testRun.total = total; } })
    .then((result) => { testRun.state = 'finished'; testRun.result = result; testRun.finishedAt = new Date(); })
    .catch((err) => { testRun.state = 'error'; testRun.error = err.message; testRun.finishedAt = new Date(); });
}

function testPage(token) {
  const q = `token=${encodeURIComponent(token)}`;
  const r = testRun.result;
  const rows = r ? r.results.map((x) => `<tr><td>${x.id}</td><td>${esc(x.category)}</td><td>${esc(x.title)}</td><td>${esc(x.expected)}</td><td>${esc(x.lastReply)}</td><td class="${x.ok ? 'ok' : 'bad'}">${x.ok ? 'Pass' : 'Fail: ' + esc(x.problems.join('; '))}</td></tr>`).join('') : '';
  const status = {
    idle: `No test run yet. AI in use: <b>${esc(pickProvider())}</b>. <a href="/admin/tests?${q}&start=1">Start the 20 test conversations</a> (takes about 4 minutes with Gemini).`,
    running: `Running… ${testRun.done} of ${testRun.total} conversations done. This page refreshes by itself.`,
    finished: r ? `Finished with <b>${esc(r.provider)}</b>: <b>${r.passed} of ${r.total} passed</b>. <a href="/admin/tests.md?${q}">Download results (Markdown)</a> · <a href="/admin/tests?${q}&start=1">Run again</a>` : '',
    error: `The run stopped with an error: ${esc(testRun.error)}. <a href="/admin/tests?${q}&start=1">Try again</a>`,
  }[testRun.state];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>AutoPro test run</title>
${testRun.state === 'running' ? '<meta http-equiv="refresh" content="10">' : ''}
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{background:#0b0f17;color:#e8edf7;font:14px/1.5 system-ui,sans-serif;margin:24px}a{color:#60a5fa}table{border-collapse:collapse;width:100%;margin-top:16px}td,th{border:1px solid #243049;padding:6px 8px;vertical-align:top;text-align:left}th{background:#182033}.ok{color:#22c55e}.bad{color:#ef4444}</style>
</head><body><h1>AutoPro voice agent · 20 test conversations</h1><p>${status}</p>
${rows ? `<table><tr><th>#</th><th>Type</th><th>Test</th><th>Expected</th><th>Actual (last reply)</th><th>Status</th></tr>${rows}</table>` : ''}
</body></html>`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, provider: pickProvider(), storage: storageMode(), ai: getLlmStatus() });
  }

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return sendJson(res, 200, {
      businessName: KB.businessName, agentName: KB.agentName, greeting: KB.greeting,
      speechLang: process.env.SPEECH_LANG || 'en-US', provider: pickProvider(),
    });
  }

  if (req.method === 'GET' && (url.pathname === '/admin/tests' || url.pathname === '/admin/tests.md')) {
    const token = url.searchParams.get('token');
    if (!tokenOk(token)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    if (url.pathname === '/admin/tests.md') {
      if (!testRun.result) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('No finished run yet'); }
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': 'attachment; filename="test-results.md"' });
      return res.end(toMarkdown(testRun.result));
    }
    if (url.searchParams.get('start') === '1' && testRun.state !== 'running') {
      startTestRun();
      res.writeHead(303, { Location: `/admin/tests?token=${encodeURIComponent(token)}` });
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
    return res.end(testPage(token));
  }

  if (req.method === 'POST' && url.pathname === '/api/chat') {
    if (rateLimited(ip)) return sendJson(res, 429, { error: 'Too many requests, please wait a minute.' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'Invalid JSON' }); }
    const sessionId = typeof body.sessionId === 'string' && /^[\w-]{8,64}$/.test(body.sessionId) ? body.sessionId : null;
    const messages = cleanMessages(body.messages);
    if (!sessionId || !messages || !messages.length || messages[messages.length - 1].role !== 'user') {
      return sendJson(res, 400, { error: 'Send sessionId and messages ending with a user message.' });
    }
    try {
      const result = await handleTurn({ sessionId, messages, timeZone: TIMEZONE });
      return sendJson(res, 200, result);
    } catch (err) {
      console.error('[chat] unexpected error', err);
      return sendJson(res, 500, { error: 'Server error' });
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
  res.writeHead(405); res.end();
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`AutoPro voice agent running on http://localhost:${PORT}`);
    console.log(`AI provider: ${pickProvider()} | storage: ${storageMode()}`);
  });
}

module.exports = { server };
