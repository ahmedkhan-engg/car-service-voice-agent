// One conversation turn: ask the model, then enforce the workflow rules in code.
// Key idea: the model decides WHAT to do, but the code decides what is actually DONE,
// so the agent can never claim a booking was saved when it wasn't.
const { buildSystemPrompt } = require('./prompt');
const { getAgentDecision } = require('./llm');
const { saveRecord } = require('./storage');

const sessions = new Map(); // sessionId -> state (kept in memory, cleared after 1 hour idle)
const SESSION_TTL_MS = 60 * 60 * 1000;
const MAX_MISUNDERSTANDINGS = 2;
const REQUIRED = ['name', 'phone', 'service', 'preferred_day', 'preferred_time'];
const FIELD_LABEL = { name: 'name', phone: 'phone number', service: 'service', preferred_day: 'preferred day', preferred_time: 'preferred time' };

function getSession(id) {
  let s = sessions.get(id);
  if (!s) {
    s = { booking: {}, misunderstandings: 0, bookingRef: null, escalationRef: null, updated: Date.now() };
    sessions.set(id, s);
  }
  s.updated = Date.now();
  return s;
}

setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, s] of sessions) if (s.updated < cutoff) sessions.delete(id);
}, 10 * 60 * 1000).unref();

function mergeBooking(current, incoming) {
  const merged = { ...current };
  for (const [k, v] of Object.entries(incoming || {})) if (v) merged[k] = v;
  return merged;
}

// "AP-5743" -> "A P 5 7 4 3" so the voice reads it clearly.
function spell(ref) {
  return String(ref).replace(/-/g, '').split('').join(' ');
}

function digitsOnly(s = '') {
  return String(s).replace(/[^\d]/g, '');
}

function transcriptSummary(messages, n = 6) {
  return messages.slice(-n).map((m) => `${m.role === 'user' ? 'Customer' : 'Agent'}: ${m.content}`).join(' | ').slice(0, 900);
}

async function handleTurn({ sessionId, messages, timeZone, testMode = false }) {
  const session = getSession(sessionId);
  const systemPrompt = buildSystemPrompt({ booking: session.booking, timeZone });

  let decision;
  try {
    decision = await getAgentDecision({ systemPrompt, messages, session });
  } catch (err) {
    return {
      reply: "Sorry, I'm having a technical problem right now. Please try again in a moment.",
      action: 'none', event: { type: 'error' }, provider: 'none',
    };
  }

  session.booking = mergeBooking(session.booking, decision.booking);
  let reply = decision.reply || "Sorry, could you say that again?";
  let action = decision.action;
  let event = null;
  let escalationReason = decision.escalation?.reason || 'other';
  let escalationSummary = decision.escalation?.summary || '';

  // Rule: repeated misunderstanding -> escalate to a human.
  if (decision.understood === false) session.misunderstandings += 1;
  else session.misunderstandings = 0;
  if (session.misunderstandings >= MAX_MISUNDERSTANDINGS && action !== 'save_booking') {
    action = 'escalate';
    escalationReason = 'repeated_misunderstanding';
    escalationSummary = 'Agent could not understand the caller twice in a row.';
    reply = "I'm sorry, I'm having trouble understanding you, so I'm passing your call to a team member. You can also type your question in the box below.";
    session.misunderstandings = 0;
  }

  // Safety net: if the model is handling an escalation and now has a phone number, make sure the
  // request is really logged for the team, even if the model forgot to set action "escalate".
  if (action === 'none' && decision.intent === 'escalation' && !session.escalationRef && digitsOnly(session.booking.phone).length >= 7) {
    action = 'escalate';
  }

  if (action === 'save_booking') {
    const b = session.booking;
    const missing = REQUIRED.filter((f) => !b[f]);
    const phoneDigits = digitsOnly(b.phone);
    if (session.bookingRef) {
      reply = `Your request is already recorded with reference ${spell(session.bookingRef)}. Is there anything else I can help with?`;
      event = { type: 'booking_exists', ref: session.bookingRef };
    } else if (missing.length) {
      reply = `Before I save this, could you tell me your ${FIELD_LABEL[missing[0]]}?`;
      action = 'none';
    } else if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      reply = 'That phone number seems incomplete. Could you please say it again, digit by digit?';
      session.booking.phone = '';
      action = 'none';
    } else {
      const result = await saveRecord('booking', {
        name: b.name, phone: phoneDigits, service: b.service,
        preferred_day: b.preferred_day, preferred_time: b.preferred_time,
        notes: transcriptSummary(messages, 4),
      }, { testMode });
      if (result.ok) {
        session.bookingRef = result.ref;
        reply = `Thank you, ${b.name}. Your appointment request is recorded with reference ${spell(result.ref)}, and a service advisor will call you within 2 working hours to confirm the slot. Is there anything else I can help with?`;
        event = { type: 'booking_saved', ref: result.ref, where: result.where };
      } else {
        reply = "I'm sorry, I couldn't save your request because of a system problem, so it has not been recorded. Please try again in a few minutes or visit us in person.";
        event = { type: 'booking_failed' };
      }
    }
  } else if (action === 'escalate') {
    if (session.escalationRef) {
      event = { type: 'escalation_exists', ref: session.escalationRef };
    } else {
      const b = session.booking;
      const result = await saveRecord('escalation', {
        name: b.name || '', phone: digitsOnly(b.phone), reason: escalationReason,
        summary: escalationSummary, notes: transcriptSummary(messages),
      }, { testMode });
      if (result.ok) {
        session.escalationRef = result.ref;
        event = { type: 'escalated', ref: result.ref, reason: escalationReason, where: result.where };
        if (!b.phone) reply += ' If you share your phone number, our team can call you back.';
      } else {
        reply = "I'm sorry, I couldn't pass this to the team automatically because of a system problem. Please call back shortly or visit us so a staff member can help.";
        event = { type: 'escalation_failed' };
      }
    }
  } else if (action === 'end_call') {
    event = { type: 'end_call' };
  }

  // If an escalation already happened and the caller now gives a phone number, attach it.
  if (session.escalationRef && !session.escalationPhoneSaved && digitsOnly(session.booking.phone).length >= 7 && action !== 'escalate') {
    session.escalationPhoneSaved = true;
    await saveRecord('escalation', {
      name: session.booking.name || '', phone: digitsOnly(session.booking.phone), reason: 'callback_details',
      summary: `Callback details for ${session.escalationRef}`, notes: '',
    }, { testMode });
  }

  return { reply, action, event, provider: decision.provider, intent: decision.intent };
}

module.exports = { handleTurn, sessions };
