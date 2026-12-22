// Talks to the REAL agent (offline demo mode) and stores its real replies for the film.
const fs = require('fs'), path = require('path');
const OUT = process.env.BUILD || path.join(__dirname, 'build');
fs.mkdirSync(OUT, { recursive: true });
process.env.LLM_PROVIDER = 'mock';
process.env.LOCAL_DATA_FILE = path.join(OUT, 'requests.jsonl');
delete process.env.SHEETS_WEBHOOK_URL;
process.env.PORT = '3457';
const { server } = require('../server');
const calls = {
  booking: ['I need an AC service on Monday at 4 pm.', 'Fatima', 'My number is 0501234567', 'Yes'],
  complaint: ['I already paid, and you charged me again!'],
};
server.listen(3457, async () => {
  const cfg = await (await fetch('http://localhost:3457/api/config')).json();
  const out = { greeting: cfg.greeting };
  for (const [name, says] of Object.entries(calls)) {
    const messages = [{ role: 'assistant', content: cfg.greeting }];
    out[name] = [];
    for (const say of says) {
      messages.push({ role: 'user', content: say });
      const r = await (await fetch('http://localhost:3457/api/chat', { method: 'POST', body: JSON.stringify({ sessionId: 'film-' + name, messages }) })).json();
      messages.push({ role: 'assistant', content: r.reply });
      out[name].push({ say, reply: r.reply, event: r.event });
    }
  }
  fs.writeFileSync(path.join(OUT, 'dialog.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
});
