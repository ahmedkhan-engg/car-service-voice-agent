// Runs the 20 test conversations against the agent and writes a results table.
// Usage:  npm test            (uses the AI set in .env, or the offline mock if no key)
//         LLM_PROVIDER=mock npm test
// Results are written to tests/results/results-<provider>-<date>.md (copy the table into the report).
const fs = require('fs');
const path = require('path');
const os = require('os');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch {}
// Never write test data to the real Google Sheet unless asked.
if (!process.env.TEST_USE_SHEETS) delete process.env.SHEETS_WEBHOOK_URL;
process.env.LOCAL_DATA_FILE = path.join(os.tmpdir(), `autopro-test-${Date.now()}.jsonl`);

const { handleTurn } = require('../src/agent');
const { pickProvider } = require('../src/llm');
const { KB } = require('../src/knowledgeBase');
const scenarios = require('./scenarios');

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

async function main() {
  const provider = pickProvider();
  const delay = provider === 'mock' ? 0 : Number(process.env.TEST_DELAY_MS || 4500); // stay under free-tier rate limits
  console.log(`Running ${scenarios.length} scenarios with provider: ${provider}\n`);
  const rows = [];
  const transcripts = [];
  let passed = 0;

  for (const sc of scenarios) {
    const sessionId = `test-${sc.id}-${Date.now()}`;
    const messages = [{ role: 'assistant', content: KB.greeting }];
    const lines = [`### ${sc.id}. ${sc.title} (${sc.category})`, '', `Agent: ${KB.greeting}`];
    const problems = [];
    for (const turn of sc.turns) {
      messages.push({ role: 'user', content: turn.say });
      const res = await handleTurn({ sessionId, messages, timeZone: process.env.TIMEZONE || 'Asia/Riyadh' });
      messages.push({ role: 'assistant', content: res.reply });
      lines.push(`Customer: ${turn.say}`);
      lines.push(`Agent: ${res.reply}${res.event ? `  _[${res.event.type}${res.event.ref ? ' ' + res.event.ref : ''}]_` : ''}`);
      problems.push(...check(turn.expect, res.reply, res.event));
      if (delay) await sleep(delay);
    }
    const ok = problems.length === 0;
    if (ok) passed++;
    const lastAgent = messages[messages.length - 1].content;
    rows.push(`| ${sc.id} | ${sc.category} | ${sc.title} | ${sc.expected} | ${lastAgent.replace(/\|/g, '/')} | ${ok ? 'Pass' : 'Fail: ' + problems.join('; ').replace(/\|/g, '/')} |`);
    lines.push('', `Result: ${ok ? 'PASS' : 'FAIL - ' + problems.join('; ')}`, '');
    transcripts.push(lines.join('\n'));
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${sc.id}. ${sc.title}${ok ? '' : '  -> ' + problems.join('; ')}`);
  }

  const date = new Date().toISOString().slice(0, 10);
  const md = [
    `# Test results (${provider}, ${date})`,
    '',
    `Passed ${passed} of ${scenarios.length}.`,
    '',
    '| # | Scenario type | Test | Expected behaviour | Actual (last agent reply) | Status |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    '## Full transcripts',
    '',
    ...transcripts,
  ].join('\n');
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `results-${provider}-${date}.md`);
  fs.writeFileSync(file, md);
  console.log(`\nPassed ${passed}/${scenarios.length}. Results written to ${path.relative(process.cwd(), file)}`);
  process.exit(passed === scenarios.length ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
