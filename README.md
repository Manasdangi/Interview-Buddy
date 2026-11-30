# Interview Buddy

Interview Buddy is a React + TypeScript + Vite MVP that simulates a frontend interview experience with an AI interviewer.

## Features

- Home, selection, interview room, results, and dashboard pages
- Round 1, Round 2, and System Design practice modes
- System Design guide (`/system-design`): 20 frontend questions, each opening with a numbered, colour-coded diagram of the whole flow, followed by requirements, high-level and low-level design diagrams, data model, APIs, a key flow, deep dives, trade-offs and follow-ups. Articles are Markdown with Mermaid diagrams in `src/content/system-design/`
- Beginner, Intermediate, and Advanced difficulty selection
- Five question-set variants for every difficulty level
- AI interviewer chat flow with follow-ups and one-question-at-a-time behavior
- Every interview (10 questions) opens with 5-6 linked questions about one project, each built on the previous answer
- Resume ATS checker, which can download your own PDF with the same design and only the weak lines rewritten or replaced with extra points you type in; it stays one page (edited in the browser with [MuPDF.js](https://mupdf.com/))
- Optional resume upload (PDF, max 3 MB) per interview: questions use your projects, domain and experience; the PDF is not stored
- Backend-powered session storage with Express, Firestore, and the Claude API
- Adaptive interviewer: sees your full answer (and code), picks a follow-up type (hint, why, edge case, scale, changed requirement) and only moves topic after at most two follow-ups
- 45-minute countdown, a per-question timer, and auto-complete when time runs out
- Hands-free voice interview: the interviewer speaks, the mic opens, and your answer is sent when you pause
- Round 2 code editor (Sandpack) with live React preview; your code is attached to your answer
- Interview report: rubric (correctness, depth, communication, edge cases, trade-offs), top 3 fixes, per-question ideal answers and pacing

## Run locally

1. Copy server environment variables:

```bash
cp server/.env.example server/.env
```

For Google sign-in, also copy the frontend environment placeholders:

```bash
cp .env.example .env
```

2. Install dependencies:

```bash
npm install
cd server && npm install
```

3. Start the backend API:

```bash
cd server && npm run dev
```

4. Start the frontend app:

```bash
cd .. && npm run dev
```

5. Open the app in your browser at `http://localhost:5173`

## Backend configuration

The Claude API key is loaded from `server/.env` as `ANTHROPIC_API_KEY` (model: `ANTHROPIC_MODEL`, default `claude-sonnet-5-5`). Claude's API does not accept audio, so voice answers are still transcribed with `GEMINI_API_KEY`; without it, typed answers keep working.

Interview sessions are persisted to Firestore when Firebase Admin credentials are configured. For local development, copy `server/.env.example` to `server/.env` and fill one of these credential options:

- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`
- `FIREBASE_SERVICE_ACCOUNT_JSON`
- `FIREBASE_SERVICE_ACCOUNT_BASE64`

On Vercel, add the same values in Project Settings > Environment Variables. Without Firebase credentials the backend falls back to in-memory sessions, but only in local development: production and preview deployments refuse to start a session unless Firestore is configured (set `ALLOW_IN_MEMORY_STORE=true` to override).

Sign-in tokens are verified with Firebase Admin, which only needs `FIREBASE_PROJECT_ID` (or `VITE_FIREBASE_PROJECT_ID`).

Sign-in tokens are verified with `jose` against Google's public Firebase keys (not `firebase-admin/auth`, whose `jwks-rsa` dependency crashes on Vercel with `ERR_REQUIRE_ESM`).

The Express server only accepts browser requests from `CORS_ORIGINS` (comma-separated, default `http://localhost:5173`).

The frontend Firebase web config is loaded from `VITE_FIREBASE_*` environment variables. These values enable Google sign-in in the browser. The private Firebase Admin credentials stay server-side only.

## Backend endpoints

- `POST /api/interviews/start` returns the session and a one-time `accessKey`
- `POST /api/interviews/:sessionId/message` (after the final question, this completes the interview)
- `POST /api/interviews/:sessionId/complete`
- `POST /api/interviews/:sessionId/summary` (signed-in only; records a quit)
- `GET /api/interviews/:sessionId`
- `POST /api/interviews/transcribe` (body includes `sessionId`)
- `GET /api/interviews/history` (signed-in only)

Session routes are only available to the session's owner: either the signed-in user who started it (`Authorization: Bearer <Firebase ID token>`) or the browser holding its access key (`X-Session-Key`). Anyone else gets a 404.

Business logic lives in `server/src/http/handlers.ts`; the Express routes and the Vercel functions in `api/` are thin adapters around it.

## Tests

```bash
npm test
```

This runs the server tests plus the pure-logic tests next to the frontend utilities (`src/utils`).

## Deploying to Vercel

`vercel.json` rewrites every non-API path to `index.html` (so refreshing `/dashboard` works) and gives the API functions up to 60 seconds, which the interview report needs.

## Notes

- The Claude API key is loaded from `server/.env`
- Firestore stores interview sessions when Firebase Admin credentials are configured
- Tailwind CSS is used for a dark, modern UI
- For local backend development, run `cd server && npm run dev`; it now watches for file changes and reloads automatically

## License

GNU Affero General Public License v3.0 or later (see `LICENSE`). The in-place PDF editing uses [MuPDF.js](https://github.com/ArtifexSoftware/mupdf.js), which is AGPL licensed, so anyone who uses a deployed copy of this app must be able to get its source code. The footer links to it.
