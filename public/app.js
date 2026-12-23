// Browser side: speech-to-text (Web Speech API), text-to-speech (speechSynthesis),
// and the conversation loop with the server.
(() => {
  const $ = (id) => document.getElementById(id);
  const orb = $('orb'), stateEl = $('state'), liveEl = $('live'), transcript = $('transcript');
  const callBtn = $('callBtn'), micBtn = $('micBtn'), muteBtn = $('muteBtn');
  const typeForm = $('typeForm'), typeInput = $('typeInput');

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canListen = Boolean(SR);
  const canSpeak = 'speechSynthesis' in window;

  let config = { greeting: 'Hello, how can I help you?', speechLang: 'en-US', agentName: 'Agent' };
  let sessionId = null;
  let messages = [];
  let inCall = false;
  let muted = false;
  let busy = false;
  let recognition = null;
  let silentTries = 0;
  let voice = null;

  if (!canListen) $('speechWarn').hidden = false;

  function newSessionId() {
    return (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/[^\w-]/g, '');
  }

  function setMode(mode, text) {
    orb.className = 'orb ' + (mode || '');
    if (text !== undefined) stateEl.textContent = text;
  }

  function addMessage(role, text, tag) {
    const div = document.createElement('div');
    div.className = 'msg ' + (role === 'user' ? 'user' : 'agent');
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = role === 'user' ? 'You' : config.agentName;
    div.appendChild(who);
    div.appendChild(document.createTextNode(text));
    if (tag) {
      div.appendChild(document.createElement('br'));
      const t = document.createElement('span');
      t.className = 'tag ' + tag.kind;
      t.textContent = tag.text;
      div.appendChild(t);
    }
    transcript.appendChild(div);
    div.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  function pickVoice() {
    if (!canSpeak) return null;
    const voices = speechSynthesis.getVoices();
    const lang = (config.speechLang || 'en-US').toLowerCase();
    const base = lang.split('-')[0];
    return (
      voices.find((v) => v.lang.toLowerCase() === lang && /google|natural|neural|samantha|zira|aria|jenny/i.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase() === lang) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(base)) ||
      null
    );
  }
  if (canSpeak) speechSynthesis.onvoiceschanged = () => { voice = pickVoice(); };

  // ---- Speaking, with barge-in: the caller can talk over Sara to interrupt her ----
  let speaking = false;
  let spokenWords = new Set();
  let currentUtterance = null; // keep a reference so the browser doesn't drop it mid-sentence
  let finishSpeaking = null;   // resolves the current speak() promise
  let watchdog = null;
  let listening = false;

  const wordsOf = (s) => (String(s).toLowerCase().match(/[a-z0-9']+/g) || []);

  // The mic can pick up Sara's own voice from the speakers. What it hears counts as the caller
  // only when it has words that Sara is not saying: two or more, or one in a short answer like a name.
  function isEcho(heard) {
    const w = wordsOf(heard);
    if (!w.length) return true;
    const fresh = w.filter((x) => !spokenWords.has(x)).length;
    if (fresh >= 2) return false;
    if (fresh === 1 && w.length <= 3) return false;
    return true;
  }

  // Stop the voice for real: some browsers need pause() too, or keep talking after cancel().
  function stopVoice() {
    if (!canSpeak) return;
    try { speechSynthesis.pause(); } catch {}
    speechSynthesis.cancel();
    let tries = 0;
    const again = setInterval(() => {
      tries += 1;
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      if (tries >= 8) clearInterval(again);
    }, 150);
  }

  function endSpeaking() {
    speaking = false;
    currentUtterance = null;
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
    const f = finishSpeaking;
    finishSpeaking = null;
    if (inCall && recognition) setMode('listening', 'Listening… speak now');
    if (f) f();
  }

  function interrupt() {
    if (!speaking) return;
    stopVoice();
    endSpeaking();
    setMode('listening', 'Listening… go ahead');
  }

  function speak(text) {
    return new Promise((resolve) => {
      if (!canSpeak || muted || !text) return resolve();
      if (speaking) endSpeaking();
      speechSynthesis.cancel();
      try { speechSynthesis.resume(); } catch {} // a paused voice would block the next sentence
      const u = new SpeechSynthesisUtterance(text);
      currentUtterance = u;
      finishSpeaking = resolve;
      u.lang = config.speechLang;
      if (voice) u.voice = voice;
      u.rate = 1.02;
      const done = () => { if (currentUtterance === u) endSpeaking(); };
      u.onend = done;
      u.onerror = done;
      speaking = true;
      spokenWords = new Set(wordsOf(text));
      setMode('speaking', `${config.agentName} is speaking… just talk to interrupt`);
      speechSynthesis.speak(u);
      // If the browser never reports the end of speech, don't stay stuck in "speaking".
      let quiet = 0;
      watchdog = setInterval(() => {
        if (currentUtterance !== u) return;
        quiet = speechSynthesis.speaking || speechSynthesis.pending ? 0 : quiet + 1;
        if (quiet >= 3) done();
      }, 400);
      // Keep the mic open while Sara talks, so the caller can cut in.
      if (inCall && canListen && !busy) listen();
    });
  }

  function listen() {
    if (!canListen || !inCall || busy) return;
    if (recognition) return; // already listening (or starting); don't cut off the caller
    const rec = new SR();
    recognition = rec;
    rec.lang = config.speechLang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let finalText = '';
    let overlapped = speaking; // this session heard Sara's voice, so filter out her echo
    let heardEcho = false;

    rec.onstart = () => {
      listening = true;
      if (!speaking) { setMode('listening', 'Listening… speak now'); liveEl.textContent = ''; }
    };
    rec.onresult = (e) => {
      let fin = '';
      let interim = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) fin += r[0].transcript;
        else interim += r[0].transcript;
      }
      const heard = (fin + ' ' + interim).trim();
      if (speaking) overlapped = true;
      if (overlapped && isEcho(heard)) { heardEcho = true; return; } // Sara hearing herself: ignore
      if (speaking) interrupt(); // the caller is talking: stop Sara
      finalText = fin;
      liveEl.textContent = heard;
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setMode('', 'Microphone blocked. Allow mic access in the browser, or type below.');
        inCall && endCall(false);
      }
    };
    rec.onend = async () => {
      if (rec !== recognition) return; // an older recognizer
      listening = false;
      recognition = null;
      const text = finalText.trim();
      if (!inCall || busy) return;
      if (text) {
        silentTries = 0;
        liveEl.textContent = '';
        await send(text);
        return;
      }
      // Only Sara's own echo, or she is still talking: listen again without counting it as silence.
      if (speaking || heardEcho) { listen(); return; }
      silentTries += 1;
      if (silentTries === 1) { await speak("Sorry, I didn't hear anything. Please go ahead."); listen(); }
      else { setMode('', 'Tap “Talk” when you are ready to speak.'); }
    };
    try { rec.start(); } catch { listening = false; recognition = null; }
  }

  function stopListening() {
    const rec = recognition;
    recognition = null;
    listening = false;
    try { rec && rec.abort(); } catch {}
  }

  async function send(text) {
    if (!sessionId) sessionId = newSessionId();
    messages.push({ role: 'user', content: text });
    addMessage('user', text);
    busy = true;
    setMode('thinking', 'Thinking…');
    let data;
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, messages }),
      });
      data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
    } catch (err) {
      data = { reply: "Sorry, I couldn't reach the server. Please check your connection and try again.", event: { type: 'error' } };
    }
    busy = false;
    silentTries = 0;
    messages.push({ role: 'assistant', content: data.reply });
    addMessage('agent', data.reply, tagFor(data.event));
    await speak(data.reply);
    if (data.event && data.event.type === 'end_call') return endCall(true);
    if (inCall) listen();
    else setMode('', 'Type another message, or start a voice call.');
  }

  function tagFor(ev) {
    if (!ev) return null;
    switch (ev.type) {
      case 'booking_saved': return { kind: 'ok', text: `✓ Appointment request saved · ${ev.ref}` };
      case 'booking_exists': return { kind: 'ok', text: `✓ Already saved · ${ev.ref}` };
      case 'booking_failed': return { kind: 'bad', text: '✕ Request not saved (system error)' };
      case 'escalated': return { kind: 'esc', text: `⚑ Passed to a human team member · ${ev.ref}` };
      case 'escalation_failed': return { kind: 'bad', text: '✕ Could not reach the team (system error)' };
      case 'end_call': return { kind: 'ok', text: 'Call ended' };
      default: return null;
    }
  }

  async function startCall() {
    inCall = true;
    sessionId = newSessionId();
    messages = [];
    transcript.innerHTML = '';
    silentTries = 0;
    callBtn.textContent = 'End call';
    callBtn.classList.add('end');
    micBtn.disabled = !canListen;
    voice = pickVoice();
    messages.push({ role: 'assistant', content: config.greeting });
    addMessage('agent', config.greeting);
    await speak(config.greeting);
    if (canListen) listen(); else setMode('', 'Type your message below.');
  }

  function endCall(byAgent) {
    inCall = false;
    stopListening();
    if (!byAgent) { stopVoice(); endSpeaking(); }
    callBtn.textContent = 'Start call';
    callBtn.classList.remove('end');
    micBtn.disabled = true;
    liveEl.textContent = '';
    setMode('', byAgent ? 'Call ended. Press “Start call” to talk again.' : 'Call ended.');
  }

  callBtn.addEventListener('click', () => (inCall ? endCall(false) : startCall()));
  micBtn.addEventListener('click', () => {
    interrupt(); // stop Sara straight away
    silentTries = 0;
    stopListening(); // start a fresh, clean listening session
    listen();
  });
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = 'Voice: ' + (muted ? 'off' : 'on');
    if (muted && canSpeak) speechSynthesis.cancel();
  });
  typeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = typeInput.value.trim();
    if (!text || busy) return;
    typeInput.value = '';
    interrupt();
    stopListening();
    if (!messages.length) {
      sessionId = newSessionId();
      messages.push({ role: 'assistant', content: config.greeting });
      addMessage('agent', config.greeting);
    }
    await send(text);
  });

  fetch('/api/config')
    .then((r) => r.json())
    .then((c) => {
      config = { ...config, ...c };
      $('bizName').textContent = c.businessName;
      document.title = `${c.businessName} · AI Voice Agent`;
      const names = { openrouter: 'OpenRouter', gemini: 'Gemini', claude: 'Claude', mock: 'offline demo mode' };
      $('providerPill').textContent = 'AI: ' + (names[c.provider] || c.provider);
      voice = pickVoice();
    })
    .catch(() => {});
})();
