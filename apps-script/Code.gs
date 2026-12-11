/**
 * Google Apps Script web app that receives appointment requests and escalations
 * from the AutoPro voice agent and writes them into this Google Sheet.
 *
 * Setup (about 5 minutes) is described in the README, section "Connect Google Sheets".
 * 1. Open your Google Sheet > Extensions > Apps Script, paste this file, save.
 * 2. Project Settings > Script properties > add WEBHOOK_SECRET with a long random value.
 * 3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * 4. Copy the web app URL into SHEETS_WEBHOOK_URL, and the same secret into SHEETS_WEBHOOK_SECRET.
 */

const BOOKING_HEADERS = ['Reference', 'Created At', 'Customer Name', 'Phone', 'Service', 'Preferred Date', 'Preferred Time', 'Status', 'Notes'];
const ESCALATION_HEADERS = ['Reference', 'Created At', 'Customer Name', 'Phone', 'Reason', 'Summary', 'Status', 'Conversation'];

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET');
    if (!secret || data.secret !== secret) return json({ ok: false, error: 'unauthorized' });

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (data.type === 'booking') {
      const sheet = getSheet(ss, 'Bookings', BOOKING_HEADERS);
      sheet.appendRow([
        clean(data.ref), clean(data.created_at), clean(data.name), "'" + clean(data.phone), clean(data.service),
        clean(data.preferred_day), clean(data.preferred_time), clean(data.status), clean(data.notes),
      ]);
    } else if (data.type === 'escalation') {
      const sheet = getSheet(ss, 'Escalations', ESCALATION_HEADERS);
      sheet.appendRow([
        clean(data.ref), clean(data.created_at), clean(data.name), "'" + clean(data.phone), clean(data.reason),
        clean(data.summary), clean(data.status), clean(data.notes),
      ]);
    } else {
      return json({ ok: false, error: 'unknown type' });
    }
    return json({ ok: true, ref: data.ref });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doGet() {
  return json({ ok: true, message: 'AutoPro webhook is running. Use POST.' });
}

function getSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sheet;
}

// Stops spreadsheet formula injection (values starting with = + - @ are stored as plain text).
function clean(v) {
  const s = v === undefined || v === null ? '' : String(v).slice(0, 2000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
