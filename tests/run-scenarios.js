// Runs the 20 test conversations against the agent and writes a results table.
// Usage:  npm test            (uses the AI set in .env, or the offline mock if no key)
//         LLM_PROVIDER=mock npm test
// Results are written to tests/results/results-<provider>-<date>.md (copy the table into the report).
// On the live server, the same tests run from the /admin/tests page (see README).
const fs = require('fs');
const path = require('path');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch {}

const { runScenarios, toMarkdown } = require('../src/testRunner');

async function main() {
  const delayMs = process.env.TEST_DELAY_MS ? Number(process.env.TEST_DELAY_MS) : undefined;
  const run = await runScenarios({
    delayMs,
    timeZone: process.env.TIMEZONE || 'Asia/Riyadh',
    onProgress: (r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.id}. ${r.title}${r.ok ? '' : '  -> ' + r.problems.join('; ')}`),
  });
  const date = new Date().toISOString().slice(0, 10);
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `results-${run.provider}-${date}.md`);
  fs.writeFileSync(file, toMarkdown(run, date));
  console.log(`\nProvider: ${run.provider}. Passed ${run.passed}/${run.total}. Results written to ${path.relative(process.cwd(), file)}`);
  process.exit(run.passed === run.total ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
