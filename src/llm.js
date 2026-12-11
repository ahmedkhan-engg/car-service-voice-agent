// Talks to the AI model. Supports Gemini (default), Claude (fallback) and an offline mock.
const { mockRespond } = require('./mock');

const TIMEOUT_MS = 20000;

function pickProvider() {
  const wanted = (process.env.LLM_PROVIDER || 'auto').toLowerCase();
  if (wanted === 'mock') return 'mock';
  if (wanted === 'gemini') return 'gemini';
  if (wanted === 'claude') return 'claude';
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
    contents: messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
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
  if (!res.ok) throw new Error(`Gemini error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return text;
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
  if (!res.ok) throw new Error(`Claude error ${res.status}: ${(await res.text()).slice(0, 300)}`);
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

  const order = provider === 'gemini' ? ['gemini', 'claude'] : ['claude'];
  let lastErr;
  for (const p of order) {
    if (p === 'claude' && !process.env.ANTHROPIC_API_KEY) continue;
    try {
      const text = p === 'gemini' ? await callGemini(systemPrompt, messages) : await callClaude(systemPrompt, messages);
      return { ...parseModelJson(text), provider: p };
    } catch (err) {
      lastErr = err;
      console.error(`[llm] ${p} failed: ${err.message}`);
    }
  }
  throw lastErr || new Error('No AI provider available');
}

module.exports = { getAgentDecision, pickProvider, parseModelJson };
