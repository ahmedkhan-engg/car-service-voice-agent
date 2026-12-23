// Runs the 20 scripted test conversations (tests/scenarios.js) through the real agent.
// Used by `npm test` on a computer and by the /admin/tests page on the live server.
// Test saves never go to the real Google Sheet.
const { handleTurn } = require('./agent');
const { pickProvider } = require('./llm');
const { KB } = require('./knowledgeBase');
const scenarios = require('../tests/scenarios');

const lower = (s) => String(s || '').toLowerCase();

function checkOne(expect, reply, event) {
  const problems = [];
  const r = lower(reply);
  if (expect.includesAny && !expect.includesAny.some((w) => r.includes(lower(w)))) problems.push(`reply should mention one of: ${expect.includesAny.join(', ')}`);
  if (expect.notIncludesAny) for (const w of expect.notIncludesAny) if (r.includes(lower(w))) problems.push(`reply should not say "${w}"`);
  if (expect.event && event?.type !== expect.event) problems.push(`expected event ${expect.event}, got ${event?.type || 'none'}`);
  if (expect.notEvent && event?.type === expect.notEvent) problems.push(`event ${expect.notEvent} should not happen`);
  if (expect.noLongNumbers && /\d[\d\s-]{6,}\d/.test(reply)) problems.push('reply contains a long number');
  return problems;
}

function check(expect, reply, event) {
  if (!expect) return [];
  const { anyOf, ...rest } = expect;
  const problems = checkOne(rest, reply, event);
  if (anyOf) {
    const results = anyOf.map((alt) => checkOne(alt, reply, event));
    if (!results.some((p) => p.length === 0)) problems.push(`none of the alternatives matched (${results.map((p) => p.join('; ')).join(' OR ')})`);
  }
  return problems;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns { provider, passed, total, results: [{ id, category, title, expected, transcript: [{who, text, event}], lastReply, ok, problems }] }
async function runScenarios({ delayMs, timeZone = 'Asia/Riyadh', onProgress } = {}) {
  const provider = pickProvider();
  const delay = delayMs ?? (provider === 'mock' ? 0 : 4500); // stay under free-tier rate limits
  const results = [];
  for (const sc of scenarios) {
    const sessionId = `test-${sc.id}-${Date.now()}`;
    const messages = [{ role: 'assistant', content: KB.greeting }];
    const transcript = [{ who: 'Agent', text: KB.greeting }];
    const problems = [];
    const events = [];
    for (const turn of sc.turns) {
      messages.push({ role: 'user', content: turn.say });
      transcript.push({ who: 'Customer', text: turn.say });
      const res = await handleTurn({ sessionId, messages, timeZone, testMode: true });
      messages.push({ role: 'assistant', content: res.reply });
      transcript.push({ who: 'Agent', text: res.reply, event: res.event ? `${res.event.type}${res.event.ref ? ' ' + res.event.ref : ''}` : '' });
      if (res.event) events.push(res.event.type);
      problems.push(...check(turn.expect, res.reply, res.event));
      if (delay) await sleep(delay);
    }
    if (events.includes('error')) problems.push('the AI call failed and the agent gave its technical-problem reply');
    if (sc.expectEventAnyTurn && !events.includes(sc.expectEventAnyTurn)) problems.push(`expected event ${sc.expectEventAnyTurn} during the call, got ${events.join(', ') || 'none'}`);
    const r = { id: sc.id, category: sc.category, title: sc.title, expected: sc.expected, transcript, lastReply: messages[messages.length - 1].content, ok: problems.length === 0, problems };
    results.push(r);
    if (onProgress) onProgress(r, results.length, scenarios.length);
  }
  return { provider, passed: results.filter((r) => r.ok).length, total: scenarios.length, results };
}

function toMarkdown(run, date = new Date().toISOString().slice(0, 10)) {
  const cell = (s) => String(s).replace(/\|/g, '/').replace(/\n/g, ' ');
  const lines = [
    `# Test results (${run.provider}, ${date})`, '',
    `Passed ${run.passed} of ${run.total}.`, '',
    '| # | Scenario type | Test | Expected behaviour | Actual (last agent reply) | Status |',
    '|---|---|---|---|---|---|',
    ...run.results.map((r) => `| ${r.id} | ${cell(r.category)} | ${cell(r.title)} | ${cell(r.expected)} | ${cell(r.lastReply)} | ${r.ok ? 'Pass' : 'Fail: ' + cell(r.problems.join('; '))} |`),
    '', '## Full transcripts', '',
  ];
  for (const r of run.results) {
    lines.push(`### ${r.id}. ${r.title} (${r.category})`, '');
    for (const tr of r.transcript) lines.push(`${tr.who}: ${tr.text}${tr.event ? `  _[${tr.event}]_` : ''}`);
    lines.push('', `Result: ${r.ok ? 'PASS' : 'FAIL - ' + r.problems.join('; ')}`, '');
  }
  return lines.join('\n');
}

module.exports = { runScenarios, toMarkdown, check };
