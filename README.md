# LittleTalk AI — V1

A browser-based AI learning companion for young beginners, exploring the world in English:
- React + TypeScript + Vite frontend
- Express backend that proxies Qwen Token Plan realtime voice (API key stays on the server)
- WebSocket PCM speech-to-speech with barge-in, reconnect, and latency metrics
- Volume-driven Emma avatar (idle / listening / thinking / speaking)
- 30-minute lesson timer that pauses during reconnects
- Server-owned lesson JSON as the single source of curriculum truth
- Local knowledge base that carries interests, lesson history, evidence, and review items into the next lesson

## Requirements
- Node.js 20+
- An Alibaba **Token Plan** API key (`sk-sp-…`) with access to `qwen-audio-3.0-realtime-plus`
  - Personal: API Keys → Token Plan → Individual
  - Team: Member Management → assign a seat → API Key

## Run locally

Terminal 1:
```bash
cd server
cp .env.example .env
# Add TOKEN_PLAN_API_KEY to server/.env
npm install --registry=https://registry.npmjs.org
npm run dev
```

Terminal 2:
```bash
cd web
npm install --registry=https://registry.npmjs.org
npm run dev
```

Open the Vite URL printed by the frontend (usually http://localhost:5173).
The Vite dev server proxies `/api` (including WebSocket) to `http://localhost:3001`.

Microphone access works on localhost. Production deployment must use HTTPS / WSS.
Use headphones when possible so Emma's voice does not re-trigger the mic.

## Useful knobs (`server/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `TOKEN_PLAN_API_KEY` | — | Token Plan key (`sk-sp-…`) |
| `REALTIME_MODEL` | `qwen-audio-3.0-realtime-plus` | Realtime voice model |
| `REALTIME_WS_URL` | Beijing Token Plan host | Upstream WebSocket base URL（新加坡 Key 需改成 `ap-southeast-1`） |
| `TUTOR_VOICE` | `longanlingxin` | Output voice |
| `TUTOR_SPEECH_RATE` | `0.9` | Slightly slow for kids |
| `TURN_DETECTION` | `server_vad` | Uses an explicit pause for children; `smart_turn` ignores `VAD_SILENCE_MS` |
| `VAD_SILENCE_MS` | `3000` | Continuous silence before replying (200–6000 ms) |
| `ALLOW_DEBUG_OVERRIDES` | `false` | Allow `?debug=1` to switch voice / VAD |

Voice lab: open `http://localhost:5173/?debug=1` with `ALLOW_DEBUG_OVERRIDES=true`, then score candidates in `docs/voice-eval.md`.

Roadmap: `docs/ROADMAP.md`.

## Architecture note

The browser never sees the Token Plan key. It opens:

`ws(s)://<app>/api/realtime/session?lessonId=…`

The server opens the upstream Token Plan socket with `Authorization: Bearer <key>`, injects Emma's lesson instructions via `session.update`, and relays events both ways. Mic audio is 16 kHz PCM; Emma's audio is 24 kHz PCM played in the browser.

## Local learning memory

Completed lessons are stored in `server/data/knowledge.json` by default. It contains
the child's conversation transcript, Emma's transcript, stated interests, target
word and sentence evidence, an evidence-based report, and items due for review.
The next session reads this memory and gives Emma a short continuity context.

Every successfully transcribed learner/parent utterance also has a searchable
memory entry linked to its source lesson and turn. Open-ended topic extraction
records unfamiliar games, books and activities without a per-interest whitelist.
Mentions, positive preferences and dislikes are distinct; a later preference
change supersedes the earlier state while preserving the original statements.
Emma's adjacent lines can link related topics, but are never treated as something
the learner said or did.

Saved transcripts are indexed automatically on startup, including older lessons.
For example, the recorded Minecraft conversation also mentioned building houses;
searching for houses or blocks can retrieve that original Minecraft preference.
During a lesson the server searches earlier conversations after a transcript
arrives and adds relevant evidence for subsequent turns. This does not request
another spoken reply or interrupt audio. Search covers all saved dates, with a
small selection supplied to Emma rather than the entire archive on every turn.
This is local keyword/phrase retrieval with bilingual activity links, not a
guarantee of understanding every implied connection or recognizing every name.

Click **家长学习记录** in the app to view the complete transcript, word/pattern
examples, strengths, practice suggestions, pace adjustments, and next lesson.
The memory panel shows remembered topics and lets a parent search the source
quotes and their surrounding teacher dialogue.
The next lesson plan is recalculated from actual evidence, including due reviews
of stable targets. The initial language progression includes `I like`, `It is`,
`I am`, `They are`, `I have`, `I can`, and `There is/are`, with prerequisites.
These are rule-based transcript observations, not formal ability scores.

The browser waits for the server's save confirmation before closing the socket.
If the socket drops, HTTP retries the same logical lesson without double counting.
A retry button appears if saving fails. Reconnects within 30 seconds reuse the
same lesson; longer disconnections and server restarts retain an interrupted
lesson report. Late transcripts update the report at the original speech position.
Only transcribed content is available; raw audio is not retained.

Two independent-looking uses in different contexts allow a single small challenge
in the current lesson, after playback is idle. Cross-date and cross-context
evidence is required for the longer-term stable state. A supported answer later
does not erase previous independent evidence.

The file is
ignored by Git and should be treated as private child data. Set
`KNOWLEDGE_STORE_PATH` to move it to a different local path. This is a single
local-child profile; authentication and multiple child profiles belong to the
parent system phase.

## Guided conversation and thinking time

Emma uses the warm, patient tone of an older sister while remaining honest about
being an AI. A child's real question or feeling takes priority over a static
lesson theme. English practice happens through shared stories, explanations and
discoveries rather than as the admission price for an answer.

Emma leads little stories, simple explanations, comparisons, sound effects and
pretend roles. Questions are optional; she should contribute useful content
instead of ending every turn with another question. Remembered interests can
provide a setting for new language, such as a block house in a familiar game.
One-word answers, sounds and short role-play contributions are accepted and
expanded naturally. Grammar is modelled within the conversation.

Emma owns the learning direction: interests supply a setting, not a replacement
curriculum. A curiosity gets a brief answer, then the active expression is woven
back into the same scene or the next natural turn.

`server/src/teachingFocus.ts` recomputes focus from the saved lesson goal, any
authorized live challenge, and chronological transcript evidence. Three completed
teacher turns without the target stem prompt a gentle return. This is a lexical
reminder, not a semantic drift score or a timed teaching-stage controller.

`server/src/languageBridge.ts` treats Chinese/code-switching as a possible expression
need: confirm meaning, model a short chunk, offer a picture/action memory hook and
invite a relaxed attempt across turns. Already-supplied English is reused rather
than drilled again. Pauses, distress, titles and likely parent guidance get separate
handling; speaker identity is not reliably known.

During that bridge, new discovery background is deferred. Actual Chinese quotes,
explicit nearby teacher models and subsequent matching attempts appear in new
parent reports and a small next-lesson context. Tentative models are not verified
translations; matching text is neither independent mastery nor a pronunciation score.

Focus updates add context for future natural turns only. They do not request
speech, cancel audio, or shorten thinking time. An already-generating reply may
not use newly arrived ASR/context; the base instructions cover the same teaching
policy. Start a new lesson to load the full updated instructions.


`server/src/discovery.ts` provides nine optional, source-backed starting points
across engineering, mathematics, physics, chemistry, nature, biology and
technology. Related ideas form explicit teaching bridges. For example, an actual
recorded block-game interest can connect to a tower, gravity and grouping blocks.
These examples are not the full range of subjects Emma may discuss.

Relevant background is added asynchronously as the conversation develops. The
current question leads; an old interest is a useful bridge, not a reason to
redirect every conversation. Pronunciation models, one or two useful words and a
language pattern are woven into a short explanation or scene.

Reports identify actual teacher explanations, their transcript evidence,
reference sources, possible later connections, and words heard or tried in that
exploration. A suggestion in the prompt, a child merely mentioning a term, or an
interrupted explanation does not become a taught or mastered concept.

The knowledge examples are dated background resources. Live news retrieval is
not connected; Emma is instructed to distinguish established ideas from current
details that need checking. The source library is not automatic fact-checking of
every generated sentence.

The default VAD waits for three seconds of continuous silence before replying.
This deliberately adds thinking time to each child turn. Increase
`VAD_SILENCE_MS` (up to 6000) if the child needs longer pauses within sentences.

After Emma has actually finished playing audio, the browser waits 12 seconds
before requesting a playful example or a helpful clue. A second, simpler hint can follow
after another 20 seconds. There are at most two hints without child participation.
Hints pause during speech, response generation, playback, mute, hidden pages,
reconnection, and lesson ending. Cancelled responses are discarded when the
child resumes speaking. Start a new session after changing server settings.

Run `npm test` at the project root for the conversation pacing and local
WebSocket gateway regression tests. They do not use the real API.

## Important safety / privacy gate before a real child uses this
This is a prototype, not a production child-facing service. Do not collect a child's
name, school, address, contact details, or store raw voice recordings. Use a parent
account and parent consent flow before deployment. Confirm Token Plan / Model Studio
data retention, regional legal requirements, and consent before using real child data.

## Current prototype limitations
- One local child profile and one JSON store, intended for a single server process.
  No parent login, multiple student accounts, PostgreSQL, API cost dashboard,
  formal pronunciation scoring, or production moderation.
- The adaptive target progression and local reports are implemented. The full
  84 reference activities and a timed teaching-stage controller remain to be built.
- Session ends after 30 minutes with a soft goodbye; usage limits should also be watched on the Token Plan console.
- Avatar mouth movement follows remote audio loudness, not phoneme-accurate lip sync.
