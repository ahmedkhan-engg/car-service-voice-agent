# AutoPro Service Center · AI Voice Agent

An AI voice assistant that answers customer calls for a car service center, built for the IIT Patna AI/ML capstone (topic: AI Voice Agent for Customer Support).

You talk to it in the browser. It answers questions about timings, prices and services, takes appointment requests (name, phone, service, day, time), reads the details back for confirmation, saves the request to Google Sheets, and hands difficult calls (complaints, payment disputes, unknown questions, repeated misunderstanding) to a human team member.

> AutoPro Service Center is a fictional business in Jeddah created for this project.

## What it does

| Feature | How |
|---|---|
| Custom greeting | "Hello, thank you for calling AutoPro Service Center. I am Sara…" |
| Voice in and out | Browser speech recognition (Web Speech API) and text-to-speech (speechSynthesis). The caller can talk over the agent to interrupt it, or press Talk. Works best in Chrome or Edge. A text box is always available too. |
| Knowledge base | `src/knowledgeBase.js`: address, hours, 8 services with prices, what is not offered, brands, payment, warranty, pickup, 15 FAQs |
| AI model | Google Gemini Flash (free tier). Claude is an optional fallback. Without any key it runs in an offline demo mode. |
| Information collection | Name, phone, service, preferred day and time, asked one at a time, then read back: "Is that correct?" |
| Saving requests | Google Sheets through an Apps Script web app (`apps-script/Code.gs`). Tabs: **Bookings** and **Escalations**. |
| Human escalation | Complaints, payment disputes, sensitive or safety questions, unknown questions, requests for a human, and two misunderstandings in a row |
| Safety rules | Written in the system prompt (`src/prompt.js`) and enforced in code (`src/agent.js`): the agent only says a request is saved after the save really succeeded |
| Short replies | One or two sentences, as the guidelines ask for phone conversations |
| Testing | 20 scripted conversations (`tests/scenarios.js`), run with `npm test` |

## How it works

```
Customer speaks in the browser
        │  (speech-to-text in the browser)
        ▼
Web page (public/)  ──POST /api/chat──►  Node server (server.js)
                                              │
                                              ├─► System prompt + knowledge base + safety rules
                                              ├─► AI model (Gemini Flash, or Claude fallback)
                                              │      returns JSON: reply, intent, action, booking details
                                              ├─► Workflow rules in code
                                              │      save_booking ► check all details ► save to Google Sheets
                                              │      escalate     ► log for a human team member
                                              │      2 misunderstandings in a row ► escalate
                                              ▼
Reply text  ──►  Web page speaks it (text-to-speech)  ──►  listens again
```

The API key stays on the server. The browser never sees it.

## Project files

```
server.js               Small web server (no extra packages needed)
src/knowledgeBase.js    Business information and 15 FAQs
src/prompt.js           System prompt with the safety rules
src/llm.js              Calls Gemini or Claude, or the offline mock
src/mock.js             Offline demo brain (keyword rules), used when no API key is set
src/agent.js            One conversation turn: booking checks, saving, escalation
src/storage.js          Saves to Google Sheets, or to data/requests.jsonl when Sheets isn't set up
public/                 The web page (index.html, style.css, app.js)
apps-script/Code.gs     Google Sheets receiver (paste into Apps Script)
tests/scenarios.js      20 test conversations with expected behaviour
tests/run-scenarios.js  Runs them on your computer and writes a results table to tests/results/
src/testRunner.js       The test logic, shared by npm test and the /admin/tests page
docs/TEST_SCRIPT.md     The same 20 conversations, for testing by voice
```

## Run it on your computer

You need Node.js 20.12 or newer. No `npm install` is needed: the app uses only what comes with Node.

```bash
cp .env.example .env      # then open .env and paste your Gemini key after GEMINI_API_KEY=
npm start                 # open http://localhost:3000 in Chrome
```

Without a key it still runs, in offline demo mode (the badge at the top says "AI: offline demo mode").

Run the 20 test conversations:

```bash
npm test                      # uses Gemini if the key is in .env
LLM_PROVIDER=mock npm test    # offline, no key needed
```

Tests never write to your real Google Sheet (unless you set `TEST_USE_SHEETS=1`).

## Run the 20 tests on the live app

No computer setup needed:

1. In Railway, open the service → **Variables** and add `TEST_RUN_TOKEN` with any secret word you choose (for example `autopro-tests-2026`). Railway redeploys by itself.
2. Open `https://YOUR-APP.up.railway.app/admin/tests?token=YOUR_WORD` (the same word).
3. Click **Start the 20 test conversations**. With Gemini it takes about 4 minutes; the page refreshes by itself.
4. When it finishes, the results table is on the page, and **Download results (Markdown)** gives the full transcripts for the report.

Test runs never write to your Google Sheet. Without the right word the page shows "Not found".

## Get a free Gemini API key

1. Go to https://aistudio.google.com/apikey and sign in with your Google account.
2. Click **Create API key** and copy it.
3. Put it in `.env` (on your computer) and in Railway Variables (online). Never put it in the code or in chat.

If Google has renamed the free Flash model, change `GEMINI_MODEL` to the current Flash model name shown in AI Studio.

## Connect Google Sheets

1. Create a new Google Sheet, for example "AutoPro Requests".
2. In the sheet, open **Extensions → Apps Script**. Delete what is there and paste everything from `apps-script/Code.gs`. Click **Save**.
3. In Apps Script, open **Project Settings** (gear icon) → **Script properties** → **Add script property**. Name: `WEBHOOK_SECRET`. Value: any long random text (for example 30 random letters and numbers). Save.
4. Click **Deploy → New deployment**. Type: **Web app**. Execute as: **Me**. Who has access: **Anyone**. Click **Deploy** and allow the permissions Google asks for (it is your own script writing to your own sheet).
5. Copy the **Web app URL**.
6. Set two variables (in `.env` and in Railway): `SHEETS_WEBHOOK_URL` = the web app URL, `SHEETS_WEBHOOK_SECRET` = the same secret as step 3.
7. Make a test booking in the app. A row appears in the **Bookings** tab. Escalations go to the **Escalations** tab.

"Anyone" access is safe here because the script only accepts requests that carry your secret.

## Deploy on Railway

1. Push this folder to your GitHub repository.
2. In Railway: **New Project → Deploy from GitHub repo**, and pick the repository.
3. Open the service → **Variables**, and add:
   - `OPENROUTER_API_KEY` = your OpenRouter key, and `OPENROUTER_MODEL` = `google/gemini-2.5-flash` (or `GEMINI_API_KEY` for a direct Google key)
   - `SHEETS_WEBHOOK_URL` and `SHEETS_WEBHOOK_SECRET` (from the Google Sheets steps)
   - Optional: `SPEECH_LANG` (default `en-US`), `TIMEZONE` (default `Asia/Riyadh`)
4. Railway detects Node and runs `npm start` by itself. You don't need to set a port.
5. Open **Settings → Networking → Generate Domain**. That `https://…up.railway.app` link is your live demo URL for the report.
6. Open the link in Chrome, press **Start call** and allow the microphone. The badge at the top should say "AI: OpenRouter" (or "AI: Gemini").

Check that it is running: open `/api/health` on your domain. It shows which AI and which storage are active, and the last AI error if there was one (no secrets). If the agent says it has a technical problem, that error tells you why, for example a quota limit on the free Gemini key.

## Safety rules

The agent must never:

- invent information, prices or policies
- promise services or slots that are not available (bookings are requests; an advisor calls back to confirm)
- give unsafe mechanical advice or say a car is safe to drive
- reveal any customer's private information
- claim an action was done when it wasn't

The last rule is enforced in code: the model can only ask for a save. `src/agent.js` checks that all five details are present and the phone number looks valid, saves the row, and only then tells the customer the reference number. If the save fails, the customer is told plainly that nothing was recorded.

## Limits

- Browser voice recognition needs Chrome, Edge or Safari, and an internet connection. Firefox users can type.
- Conversation state is kept in server memory for one hour, which is fine for a demo.
- No real phone number is connected; the guidelines accept a browser-based voice conversation.
