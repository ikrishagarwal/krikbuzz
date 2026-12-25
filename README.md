# Krikbuzz Live

A real-time match centre for a looping, fictional T20 `demo` match. React, Vite, Fastify, TypeScript and Supabase.

**Live link:** https://krikbuzz-live-lh6j.onrender.com/ · [Architecture](ARCHITECTURE.md)

## Screenshots

### Live Match Centre & Scorecard
![Live Match Centre and Scorecard](assets/screenshots/desktop-scorecard.png)

### Ground Feed, Live Commentary, Chat & Ask AI
![Ground Feed and Ask AI](assets/screenshots/desktop-ground-feed.png)

### Predictions & Leaderboard
![Predictions and Leaderboard](assets/screenshots/desktop-predictions.png)

### Night Mode & Mobile View
| Night Mode (Desktop) | Mobile Match Centre |
| --- | --- |
| ![Night Mode Desktop](assets/screenshots/desktop-dark-mode.png) | ![Mobile Match Centre](assets/screenshots/mobile-match-centre.png) |

## Setup

Needs Node.js 24, npm and Docker.

```sh
npm ci
cp .env.example .env      # skip if you already have a .env
docker compose stop db    # frees port 54322
npm run supabase:start
npx supabase status       # copy the publishable/anon key into .env
npm run db:migrate
npm run dev               # http://localhost:5173
```

Tests (`test:integration` needs a disposable `krikbuzz_test` database, set in `TEST_DATABASE_URL`, and clears it):

```sh
npm run typecheck
npm test
npm run test:integration
npm run build
```

## .env.example

```dotenv
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
DATABASE_SSL=disable          # hosted: require or verify, with the Session pooler URL
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_PUBLISHABLE_KEY=

PORT=3000
HOST=0.0.0.0
SIMULATOR_ENABLED=true

GEMINI_API_KEY=               # chat needs at least one AI key
GEMINI_MODEL=gemini-3.5-flash-lite
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-20b
AI_ENRICHMENT_ENABLED=true    # false: summaries use fixed wording

VAPID_PUBLIC_KEY=             # optional, for push
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=

ACK_PROBE_ENABLED=false       # latency diagnostics
```

## Test logins

| Role  | Email               | Password     |
| ----- | ------------------- | ------------ |
| Fan   | `user@example.com`  | `1234567890` |
| Admin | `admin@example.com` | `1234567890` |

Accounts are not seeded. Sign up in the app (every account starts as `fan`), then promote the admin in the Supabase SQL editor:

```sql
UPDATE public.profiles AS p SET role = 'admin'
FROM auth.users AS u
WHERE p.user_id = u.id AND u.email = 'YOUR_ADMIN_EMAIL';
```

Hosted Supabase must have email confirmation disabled.

## Feature status

| ID    | Feature                                   | Status          |
| ----- | ----------------------------------------- | --------------- |
| M1    | Auth with server-enforced fan/admin roles | Done            |
| M2    | Sequenced ball-by-ball feed and scorecard | Done            |
| M3    | WebSocket fan-out and reconnect replay    | Done            |
| M4    | Predictions and leaderboard               | Done            |
| M5    | Chat with rate limit and LLM moderation   | Done            |
| M6a   | Commentary for every ball                 | Done            |
| M6b   | Ask the match, grounded in stored data    | Done            |
| M7    | Mobile UI, states, accessibility          | Done            |
| G1    | Redis scaling across two instances        | Not implemented |
| G2    | Innings summary with three highlights     | Done            |
| Bonus | Wicket push notifications                 | Done            |
| Bonus | Offline PWA scorecard                     | Done            |
| Bonus | Voice Ask                                 | Done            |

## AI usage log

**In the app** (Gemini first, then Groq):

| Task            | AI role                                                         | Without AI             |
| --------------- | --------------------------------------------------------------- | ---------------------- |
| Commentary      | None                                                            | Always local templates |
| Innings summary | Picks wording and highlights; code fills names and numbers      | Fixed wording          |
| Ask the match   | Classifies questions local rules miss; code computes the answer | Local rules only       |
| Chat moderation | Allows or blocks, after a word list                             | Post rejected (503)    |
