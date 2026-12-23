// Talks to the AI model. Supports OpenRouter, Gemini, Claude (fallback) and an offline mock.
const { mockRespond } = require('./mock');

const TIMEOUT_MS = 15000;
const MAX_TOTAL_MS = 30000; // give up on a turn after this, so the caller isn't left waiting
const RETRY_STATUSES = [429, 500, 502, 503, 504];

// Last success and last failure, shown (without any key) on /api/health to help find problems.
const llmStatus = { lastOkAt: null, lastError: null };

class LlmError extends Error {
  constructor(provider, status, code, message, retryAfterMs) {
    super(`${provider} error ${status}${code ? ' ' + code : ''}: ${message}`);
    this.provider = provider;
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

// Turn an API error response into an LlmError with the status, error code and any retry delay.
async function toLlmError(provider, res) {
  const raw = await res.text();
  let code = '';
  let message = raw.slice(0, 200);
  let retryAfterMs = null;
  try {
    const j = JSON.parse(raw);
    const e = j.error || j;
    code = e.status || e.code || e.type || '';
    message = String(e.message || message).slice(0, 200);
    const retry = (e.details || []).find((d) => d.retryDelay);
    if (retry) retryAfterMs = Math.round(parseFloat(retry.retryDelay) * 1000);
  } catch { /* not JSON */ }
  const ra = res.headers.get('retry-after');
  if (!retryAfterMs && ra && !isNaN(Number(ra))) retryAfterMs = Number(ra) * 1000;
  return new LlmError(provider, res.status, String(code), message, retryAfterMs);
}

// Gemini wants the conversation to start with the user and to alternate turns.
// Our conversation starts with the agent's greeting, so add a short opening user turn and merge repeats.
function toGeminiContents(messages) {
  const out = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (!out.length && role === 'model') out.push({ role: 'user', parts: [{ text: '(The customer has just called.)' }] });
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n' + m.content;
    else out.push({ role, parts: [{ text: m.content }] });
  }
  return out;
}

function pickProvider() {
  const wanted = (process.env.LLM_PROVIDER || 'auto').toLowerCase();
  if (wanted === 'mock') return 'mock';
  if (wanted === 'openrouter') return 'openrouter';
  if (wanted === 'gemini') return 'gemini';
  if (wanted === 'claude') return 'claude';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  return 'mock';
}

async function fetchWithTimeout(url, options) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function callGemini(systemPrompt, messages) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: toGeminiContents(messages),
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
    },
  };
  // Gemini 2.5 Flash "thinks" by default, which adds delay; a voice call needs fast replies.
  if (/2\.5-flash/.test(model)) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await toLlmError('gemini', res);
  const data = await res.json();
  const cand = data?.candidates?.[0];
  const text = cand?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new LlmError('gemini', 200, cand?.finishReason || data?.promptFeedback?.blockReason || 'EMPTY', 'Model returned no text', null);
  return text;
}

// OpenRouter: one key for many models, OpenAI-style API. Default model is Gemini 2.5 Flash.
async function callOpenRouter(systemPrompt, messages) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set');
  const model = process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash';
  const body = {
    model,
    temperature: 0.3,
    max_tokens: 1024,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
    ],
  };
  // Thinking adds delay; a voice call needs fast replies.
  if (/gemini-2\.5-flash/.test(model)) body.reasoning = { enabled: false };
  const send = (b) => fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      'X-Title': 'AutoPro Voice Agent',
    },
    body: JSON.stringify(b),
  });
  let res = await send(body);
  if (res.status === 400 && (body.reasoning || body.response_format)) {
    // Some models reject these options; try once more without them.
    delete body.reasoning;
    delete body.response_format;
    res = await send(body);
  }
  if (!res.ok) throw await toLlmError('openrouter', res);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

async function callClaude(systemPrompt, messages) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
  // Claude needs the conversation to start with a user turn.
  const msgs = messages.slice();
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 600,
      temperature: 0.3,
      system: systemPrompt,
      messages: msgs.map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) throw await toLlmError('claude', res);
  const data = await res.json();
  return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// Pull the JSON object out of the model's text, even if it added stray words or code fences.
function parseModelJson(text) {
  if (!text) throw new Error('Empty model response');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON in model response');
  const obj = JSON.parse(text.slice(start, end + 1));
  return normalize(obj);
}

function normalize(obj) {
  const out = {
    reply: String(obj.reply || '').trim(),
    intent: obj.intent || 'smalltalk',
    understood: obj.understood !== false,
    action: ['none', 'save_booking', 'escalate', 'end_call'].includes(obj.action) ? obj.action : 'none',
    booking: {},
    escalation: obj.escalation && typeof obj.escalation === 'object' ? obj.escalation : null,
  };
  const b = obj.booking && typeof obj.booking === 'object' ? obj.booking : {};
  for (const k of ['name', 'phone', 'service', 'preferred_day', 'preferred_time']) {
    if (b[k] !== undefined && b[k] !== null) out.booking[k] = String(b[k]).trim();
  }
  return out;
}

async function getAgentDecision({ systemPrompt, messages, session }) {
  const provider = pickProvider();
  if (provider === 'mock') return { ...mockRespond(messages, session), provider: 'mock' };

  const order = provider === 'openrouter' ? ['openrouter', 'claude']
    : provider === 'gemini' ? ['gemini', 'claude'] : ['claude'];
  const deadline = Date.now() + MAX_TOTAL_MS;
  let lastErr;
  let lastPlainText = '';
  for (const p of order) {
    if (p === 'claude' && !process.env.ANTHROPIC_API_KEY) continue;
    // Up to 3 tries per provider: busy or rate-limited APIs and garbled replies usually work a moment later.
    let prompt = systemPrompt;
    for (let attempt = 1; attempt <= 3; attempt++) {
      let text = '';
      try {
        text = p === 'openrouter' ? await callOpenRouter(prompt, messages)
          : p === 'gemini' ? await callGemini(prompt, messages)
          : await callClaude(prompt, messages);
        let parsed;
        try {
          parsed = parseModelJson(text);
        } catch (parseErr) {
          lastPlainText = text;
          // Remind the model of the format on the next try.
          prompt = systemPrompt + '\n\nIMPORTANT: your previous answer was not valid JSON. Answer with ONLY the JSON object described in OUTPUT FORMAT, nothing else.';
          throw parseErr;
        }
        const decision = { ...parsed, provider: p };
        llmStatus.lastOkAt = new Date().toISOString();
        return decision;
      } catch (err) {
        lastErr = err;
        console.error(`[llm] ${p} attempt ${attempt} failed: ${err.message}`);
        llmStatus.lastError = {
          provider: p, at: new Date().toISOString(), attempt,
          status: err.status || (err.name === 'AbortError' ? 'timeout' : 'error'),
          code: err.code || err.name || '', message: String(err.message).slice(0, 160),
        };
        const retryable = err.name === 'AbortError' || err instanceof SyntaxError || /JSON|Empty|EMPTY|MAX_TOKENS/.test(String(err.message)) || RETRY_STATUSES.includes(err.status);
        const wait = Math.min(err.retryAfterMs || 1200 * attempt, 8000);
        if (!retryable || attempt === 3 || Date.now() + wait + 3000 > deadline) break;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
  // Last resort: the model answered in plain words instead of JSON. Use its words as the spoken
  // reply, but take no action, so nothing is saved or escalated on a reply we couldn't read.
  const plain = plainTextReply(lastPlainText);
  if (plain) {
    llmStatus.lastOkAt = new Date().toISOString();
    return { reply: plain, intent: 'unclear', understood: true, action: 'none', booking: {}, escalation: null, provider: order[0], plainTextFallback: true };
  }
  throw lastErr || new Error('No AI provider available');
}

// Clean a plain-text model answer into at most two short spoken sentences.
function plainTextReply(text) {
  if (!text || /[{}]/.test(text)) return '';
  const clean = text.replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const sentences = clean.match(/[^.!?]+[.!?]+/g) || [clean];
  return sentences.slice(0, 2).map((x) => x.trim()).join(' ').slice(0, 300);
}

function getLlmStatus() {
  return { ...llmStatus };
}

module.exports = { getAgentDecision, pickProvider, parseModelJson, getLlmStatus, toGeminiContents };
