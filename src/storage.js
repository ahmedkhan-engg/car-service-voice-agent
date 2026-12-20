// Saves appointment requests and escalations.
// If SHEETS_WEBHOOK_URL is set, rows go to Google Sheets through an Apps Script web app.
// Otherwise they go to data/requests.jsonl on this server (fine for local testing).
const fs = require('fs');
const path = require('path');
const os = require('os');

const LOCAL_FILE = process.env.LOCAL_DATA_FILE || path.join(__dirname, '..', 'data', 'requests.jsonl');

function makeRef(prefix) {
  const n = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${n}`;
}

function maskPhone(phone = '') {
  const d = String(phone);
  return d.length > 4 ? `${'*'.repeat(d.length - 4)}${d.slice(-4)}` : d;
}

async function postToSheets(record) {
  const url = process.env.SHEETS_WEBHOOK_URL;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // Apps Script reads the raw body
    body: JSON.stringify({ secret: process.env.SHEETS_WEBHOOK_SECRET || '', ...record }),
    redirect: 'follow',
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Sheets webhook did not return JSON (status ${res.status})`);
  }
  if (!data.ok) throw new Error(`Sheets webhook refused: ${data.error || 'unknown error'}`);
  return data;
}

function appendLocal(record) {
  fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
  fs.appendFileSync(LOCAL_FILE, JSON.stringify(record) + '\n');
}

// Returns { ok: true, ref, where } or { ok: false, error }. Never throws.
async function saveRecord(type, fields, { testMode = false } = {}) {
  const ref = makeRef(type === 'booking' ? 'AP' : 'ES');
  const record = { type, ref, created_at: new Date().toISOString(), status: type === 'booking' ? 'New request' : 'Needs human follow-up', ...fields };
  try {
    if (testMode) {
      // Test conversations never touch the real Google Sheet.
      fs.appendFileSync(path.join(os.tmpdir(), 'autopro-test-runs.jsonl'), JSON.stringify(record) + '\n');
      return { ok: true, ref, where: 'test' };
    }
    if (process.env.SHEETS_WEBHOOK_URL) {
      await postToSheets(record);
      console.log(`[storage] ${type} ${ref} saved to Google Sheets (phone ${maskPhone(fields.phone)})`);
      return { ok: true, ref, where: 'sheets' };
    }
    appendLocal(record);
    console.log(`[storage] ${type} ${ref} saved locally (phone ${maskPhone(fields.phone)})`);
    return { ok: true, ref, where: 'local' };
  } catch (err) {
    console.error(`[storage] failed to save ${type}: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

function storageMode() {
  return process.env.SHEETS_WEBHOOK_URL ? 'google-sheets' : 'local-file';
}

module.exports = { saveRecord, storageMode, maskPhone };
