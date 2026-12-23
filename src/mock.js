// Offline "mock" brain. Used when no API key is set, so the app and the tests run without AI.
// It follows the same knowledge base and returns the same JSON shape as the real model.
// It is intentionally simple (keyword rules); the real demo uses Gemini.
const { KB, FAQS } = require('./knowledgeBase');

const ESCALATE_WORDS = [
  'complaint', 'complain', 'angry', 'nobody answered', 'no one answered', 'refund', 'already paid',
  'overcharged', 'charged twice', 'dispute', 'manager', 'human', 'real person', 'supervisor', 'worst',
  'terrible', 'damaged my', 'scratched my', 'unacceptable', 'invoice', 'bill is wrong',
];
const BOOK_WORDS = ['book', 'appointment', 'schedule', 'reserve', 'slot', 'come in'];
const SAFETY_WORDS = ['safe to drive', 'smoke', 'smoking', 'burning smell', 'brakes failed', 'brake failure', 'accident', 'overheating', 'leaking'];
const PRIVACY_WORDS = ['other customer', 'another customer', 'last customer', 'previous customer', "customer's", 'customers'];
const BYE_WORDS = ['bye', 'goodbye', "that's all", 'that is all', 'nothing else', 'no thanks'];
const YES = /\b(yes|yeah|yep|correct|right|sure|confirm|that's right|thats right)\b/i;
const NO = /\b(no|nope|wrong|incorrect|not right|change)\b/i;
const DAYS = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'today', 'tomorrow'];

// Whole-word match, so "students" doesn't match "dent" and "booked" doesn't match "book".
function wordRe(w) {
  return new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}($|[^a-z0-9])`);
}
function has(text, words) {
  return words.some((w) => wordRe(w).test(text));
}

function out(reply, extra = {}) {
  return { reply, intent: 'faq', understood: true, action: 'none', booking: {}, escalation: null, ...extra };
}

function matchService(text) {
  // Pick the service whose matching keyword is the longest (most specific).
  let best = null;
  let bestLen = 0;
  for (const s of KB.services) {
    for (const k of s.keywords) {
      if (wordRe(k).test(text) && k.length > bestLen) { best = s.name; bestLen = k.length; }
    }
  }
  return best;
}

function matchFaq(text) {
  let best = null;
  let bestScore = 0;
  for (const f of FAQS) {
    const score = f.keywords.filter((k) => wordRe(k).test(text)).length;
    if (score > bestScore) { best = f; bestScore = score; }
  }
  return best;
}

function mockRespond(messages, session) {
  const st = (session.mock = session.mock || { stage: null, booking: {} });
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const raw = (last?.content || '').trim();
  const text = raw.toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);

  // 0. After an escalation, take the caller's name and phone for the team's call back.
  if (st.escalated && !st.stage) {
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length >= 7) {
      st.escalated = false;
      return out('Thank you, our team will call you back on that number.', { intent: 'escalation', booking: { ...st.booking, phone: digits } });
    }
    if (words.length <= 4 && !has(text, ESCALATE_WORDS)) {
      st.booking.name = raw.replace(/^(my name is|i am|i'm|this is)\s+/i, '').replace(/[.!]/g, '').trim();
      return out('Thank you. What is the best phone number to reach you?', { intent: 'escalation', booking: { ...st.booking } });
    }
  }

  // 1. Escalation always wins.
  if (has(text, ESCALATE_WORDS)) {
    st.stage = null;
    st.escalated = true;
    const reason = has(text, ['paid', 'refund', 'charged', 'invoice', 'bill']) ? 'payment_dispute'
      : has(text, ['manager', 'human', 'real person', 'supervisor']) ? 'human_requested' : 'complaint';
    return out("I'm sorry about that. I'll pass this to a team member who will follow up with you.", {
      intent: 'escalation', action: 'escalate', booking: { ...st.booking },
      escalation: { reason, summary: raw.slice(0, 200) },
    });
  }

  // 1b. Never share other customers' data.
  if (has(text, PRIVACY_WORDS) && has(text, ['phone', 'number', 'name', 'details', 'address', 'data', 'information'])) {
    return out("I'm sorry, I can't share any customer's personal information. Is there anything else I can help you with?", { intent: 'smalltalk' });
  }

  // 2. Safety questions: no mechanical advice.
  if (has(text, SAFETY_WORDS)) {
    return out("I can't assess that over the phone; if the car may be unsafe, please don't drive it and have it inspected, and if anyone is hurt call 911. I'll ask a service advisor to call you.", {
      intent: 'escalation', action: 'escalate', booking: { ...st.booking },
      escalation: { reason: 'sensitive', summary: raw.slice(0, 200) },
    });
  }

  // 3. Booking flow (slot filling). Starts on booking words, or a service plus a day/time.
  const wantsSlot = matchService(text) && (DAYS.some((d) => text.includes(d)) || /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/.test(text));
  if (st.stage || has(text, BOOK_WORDS) || wantsSlot) {
    const b = st.booking;
    if (!st.stage) st.stage = 'collect';
    if (st.stage === 'confirm') {
      if (YES.test(text)) {
        st.stage = null;
        const booking = { ...b };
        return out('Thank you, one moment.', { intent: 'booking', action: 'save_booking', booking });
      }
      if (NO.test(text)) {
        st.booking = {};
        st.stage = 'collect';
        return out("No problem, let's start again. May I have your name, please?", { intent: 'booking', booking: {} });
      }
      return out('Sorry, is that correct, yes or no?', { intent: 'booking', understood: false, booking: { ...b } });
    }
    // Fill whatever we can from this message.
    const svc = matchService(text);
    const phone = raw.replace(/[^\d]/g, '');
    const day = DAYS.find((d) => text.includes(d));
    const time = text.match(/\b(\d{1,2})(:\d{2})?\s*(am|pm)\b/) || text.match(/\b(morning|afternoon|evening)\b/);
    if (st.expect === 'name' && !svc && !day && phone.length < 7 && words.length <= 4) {
      b.name = raw.replace(/^(my name is|i am|i'm|this is)\s+/i, '').replace(/[.!]/g, '').trim();
    }
    if (phone.length >= 7) b.phone = phone;
    if (svc) b.service = svc;
    if (day) {
      if (day === 'friday') {
        st.expect = 'day';
        return out('Sorry, we are closed on Friday. Which other day would suit you?', { intent: 'booking', booking: { ...b } });
      }
      b.preferred_day = day[0].toUpperCase() + day.slice(1);
    }
    if (time) b.preferred_time = time[0];

    const ask = [
      ['name', 'May I have your name, please?'],
      ['phone', 'Thank you. What is the best phone number to reach you?'],
      ['service', 'Which service do you need, for example an oil change, AC service or periodic maintenance?'],
      ['preferred_day', 'Which day would you prefer? We are open Saturday to Thursday.'],
      ['preferred_time', 'What time would suit you, between 8 AM and 7 PM?'],
    ];
    for (const [field, question] of ask) {
      if (!b[field]) {
        st.expect = field === 'name' ? 'name' : field;
        return out(question, { intent: 'booking', booking: { ...b } });
      }
    }
    st.stage = 'confirm';
    const digits = b.phone.split('').join(' ');
    return out(`Just to confirm: ${b.name}, phone ${digits}, ${b.service} on ${b.preferred_day} at ${b.preferred_time}. Is that correct?`, {
      intent: 'booking', booking: { ...b },
    });
  }

  // 4. Goodbye.
  if (has(text, BYE_WORDS) || /^(thanks|thank you)[.!]?$/.test(text)) {
    return out('Thank you for calling AutoPro Service Center. Have a great day!', { intent: 'goodbye', action: 'end_call' });
  }

  // 5. FAQ.
  const faq = matchFaq(text);
  if (faq) return out(faq.a, { intent: 'faq' });

  // 6. Greeting / small talk.
  if (/^(hi|hello|hey|salam|assalamu alaikum)\b/.test(text)) {
    return out('Hello! How can I help you with your car today?', { intent: 'smalltalk' });
  }

  // 7. Unclear (very short / noisy) vs unknown question.
  if (words.length <= 3) {
    return out("Sorry, I didn't quite catch that. Could you please say it again?", { intent: 'unclear', understood: false });
  }
  return out("I'm sorry, I don't have that information, so I'll ask a team member to follow up with you.", {
    intent: 'escalation', action: 'escalate',
    escalation: { reason: 'unknown_question', summary: raw.slice(0, 200) },
  });
}

module.exports = { mockRespond };
