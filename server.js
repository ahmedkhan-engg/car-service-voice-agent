// AutoPro voice agent - small Node server with no external packages.
// Serves the web page (public/) and one API that talks to the AI model.
const http = require('http');
const fs = require('fs');
const path = require('path');

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env file: use real env vars (Railway) */ }

const { handleTurn } = require('./src/agent');
const { pickProvider } = require('./src/llm');
const { storageMode } = require('./src/storage');
const { KB } = require('./src/knowledgeBase');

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, provider: pickProvider(), storage: storageMode() });
  }

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return sendJson(res, 200, {
      businessName: KB.businessName, agentName: KB.agentName, greeting: KB.greeting,
      speechLang: process.env.SPEECH_LANG || 'en-US', provider: pickProvider(),
    });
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
