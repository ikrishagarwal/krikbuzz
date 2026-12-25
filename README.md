# Krikbuzz Live

A deterministic cricket demo. React, Vite, TypeScript, Fastify, and Supabase Postgres share one public domain.

For hands-on setup and acceptance checks, follow [Manual testing](MANUAL_TESTING.md).

## Development

Use Node.js 24 (`nvm use`) and install dependencies with `npm ci`.

1. Copy `.env.example` to `.env`.
2. Follow **Local Supabase authentication** below to start full local Supabase and configure its public key.
3. Run `npm run db:migrate`, then `npm run dev`.

The frontend runs at http://localhost:5173 and proxies `/api` and `/ws` to port 3000.
The server seeds the demo match on startup without resetting existing progress.
Without `DATABASE_URL`, process health works but match/readiness endpoints return 503.
Public viewing needs no login. The profile trigger defaults every signup to fan,
ignoring role metadata. Only a trusted database administrator may grant admin.

For hosted Supabase, use the Session pooler URI from its Connect panel in the backend's
`DATABASE_URL` with `DATABASE_SSL=require` (encrypted; skips certificate validation to match
Supabase's self-signed pooler chain). Use `DATABASE_SSL=verify` with a trusted CA to enforce
certificate validation, or `disable` for local Postgres. Percent-encode reserved password characters.
Set the matching hosted `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.

The existing PostgreSQL-only container remains available for isolated database tests.
With full Supabase stopped, use `docker compose up -d --wait`; the development database
is `krikbuzz_dev` on port 54322. Its init script supplies minimal Auth schema stubs;
it does not provide signup/login and must never be used against real Supabase.

## Checks

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:browser # desktop/mobile journeys, responsive checks, axe scans
git diff --check
```

Integration tests require a **disposable database named `krikbuzz_test`** and clear
its auth and match tables. With local Docker:

```sh
docker compose exec db createdb -U postgres krikbuzz_test
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/krikbuzz_test npm run test:integration
```

CI runs scoring/API tests, integration tests against PostgreSQL 17, and Chromium
checks at desktop and mobile viewport sizes. Browser tests intercept REST, Auth, and WebSocket traffic to exercise score replay,
outages, retry, login/logout, prediction locking, settlement, and mobile layout.
`npm run test:auth` separately exercises real local Supabase Auth.

## Match pipeline

```mermaid
flowchart LR
  User[Browser] --> Auth[Supabase Auth: signup and refreshed sessions]
  Auth --> Token[Bearer token validated with getUser]
  Token --> Role[Database profile role and request limits]
  Timer[Simulator / authorized admin] --> Lock[Match row lock and persisted deadline]
  Role --> Predict[Submit prediction]
  Predict --> Lock
  Lock --> Engine[Deterministic score reducer and prediction settlement]
  Engine --> DB[(Atomic match / delivery / awards / final scorecard)]
  DB --> Events[Ordered post-commit publication]
  Events --> WS[WebSocket ball and resource events]
  Events --> Queue[Bounded background queue]
  Queue --> Local[Local commentary templates selected by delivery sequence]
  Queue --> AI[Innings summaries: Gemini then Groq then deterministic fallback]
  Local --> Cache[(Persisted commentary and summaries)]
  AI --> Cache
  Role --> Chat[Moderation and persisted approved chat]
  Chat --> WS
  Role --> Ask[Intent classification and one consistent database snapshot]
  Ask --> Facts[Code-computed grounded answer]
  DB --> REST[REST snapshot / cursor recovery / resources]
  Cache --> REST
  Cache --> WS
  REST --> User
  WS --> User
  Facts --> User
```

The database gates deliveries at 2.5-second intervals across producers. Missed
time is not fast-forwarded after a restart. A completed match stays visible until
the next delivery begins a new loop; global `seq` never resets. Retain all deliveries across loops, indexed by match and global sequence. History deleted by older releases cannot be reconstructed; a cursor before the earliest retained delivery requires a fresh snapshot. Each snapshot reads state and
recent deliveries in one database statement.

The fictional T20 demo supports bat runs, wides, no-balls, byes, leg-byes, striker
bowled/caught/run-out dismissals, and free hits. No-ball penalties do not rotate
strike; balls faced include no-balls and exclude wides. Run-outs with completed
runs, non-striker dismissals, simultaneous no-ball/byes, DLS, reviews, and super
overs are outside this simulator's model. A tie is displayed as a tie.

### Endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /api/health` | Exactly `{ "status": "ok" }`, independent of the database |
| `POST /api/auth/signup`, `POST /api/auth/login` | Supabase credentials; returns token, user with stored role, refresh token and expiry |
| `GET /api/matches` | `{matches:[demoSnapshot.match]}` |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}` in ascending sequence; 422 invalid/unavailable cursor, 404 unknown match |
| `GET /api/ready` | 200 for a seeded database; otherwise 503 |
| `GET /api/matches/demo` | Uncached match state, last 12 deliveries, and update time |

Set `SIMULATOR_ENABLED=false` to pause automatic deliveries; admin simulation remains available.

`/ws?matchId=demo&since=<seq>` subscribes before querying retained history. It sends
ordered `ball` events, deduplicates buffered events, and then sends `ready` with the
current sequence. Invalid/missing query parameters return HTTP 400. Expired/ahead
cursors receive `resync_required`. Replay reads 500-delivery database pages to a high-water mark. The bounded 4096-event live buffer recovers overflow from persisted history; large histories do not force snapshots. Ball events contain top-level `seq` and the compatibility `delivery` object.
Heartbeats run every 15 seconds; clients missing pong are disconnected on the next
check. Queued socket output above 256 KiB disconnects slow clients. Disconnects
remove listeners and buffers. Fan-out is confined to one backend process: deploy
one instance. Cross-process publication and Redis are deferred.

The browser bootstraps from REST, applies the shared scoring reducer, and advances
its cursor only for `ball` events. Duplicates are ignored. Sequence gaps, mismatched
scores, and resync controls trigger a fresh snapshot. Disconnections keep the last
score visible; recovery uses exponential backoff with jitter (up to about 37.5 seconds),
replay from the last applied cursor on a new socket. A fresh snapshot is fetched only at first startup or after unavailable cursors/failed state validation. Snapshot, cursor, and received timestamp are saved atomically in IndexedDB. There is no continuous match polling. The
`prediction_window` and `leaderboard` events are typed invalidations containing loop
and sequence identifiers, never cursor advancement; the browser refetches their REST
resources, including after `ready`.

## Deployment

Use the existing Render service. Inspect its repository, linked branch, automatic
deploy setting, current healthy deployment ID/commit, build/start commands, and
public URL before any release action. Local release notes are kept in the ignored
`docs/` directory.

Confirm the backend database and public Auth configuration use the same Supabase
project. Complete local checks and record the exact release commit first. The
approved plan requires explicit deployment approval; pushing to an auto-deploy
branch counts as deployment. After approval, use the existing commands in
`render.yaml`: `npm ci --include=dev && npm run build`, then
`npm run db:migrate && npm start`. Apply all forward migrations 001–008 before starting this release.

The backend serves `apps/web/dist` on the same domain as `/api`. Render selects
the port through `PORT`. For a local production preview, run `npm run build`, then
`NODE_ENV=production npm start` and visit http://localhost:3000.

Free Render services can sleep after 15 minutes without inbound traffic; initial
requests can take about a minute to wake them. No always-on availability is promised.
Free services cannot scale to multiple instances. See [Render free limits](https://render.com/docs/free)
and [scaling](https://render.com/docs/scaling). Use Supabase's [connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
for current pooler settings.

Never commit credentials or put them in frontend environment variables. Chat,
predictions, commentary, grounded Ask, and persisted innings summaries are included. AI keys are optional; deterministic fallback is the submission baseline.
Redis is deferred.

Live deployment is not verified until the account setup and public-link checks
above have completed.

The entire `docs/` directory is ignored and kept locally. Planning documents,
submission notes, and verification records are not published in this repository.

## Local Supabase authentication

Use full local Supabase for manual testing ([Supabase local development](https://supabase.com/docs/guides/local-development)).
The npm-installed CLI requires Docker access. Stop the old Postgres service first:

```sh
docker compose stop db
npm run supabase:start
npx supabase status
```

Stopping preserves the old database volume. Both stacks use port 54322, so run
only one at a time. Set `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres`,
`DATABASE_SSL=disable`, `SUPABASE_URL=http://127.0.0.1:54321`, and the public
publishable key (or legacy anon key) from status in `.env`. Then run
`npm run db:migrate` and `npm run dev`. Do not run `scripts/local-auth.sql`
against full Supabase; that file is only the PostgreSQL-only test compatibility shim.

`supabase/config.jsonc` disables CLI application migrations and seeding. The existing
npm migration runner is authoritative. Local email signup requires no confirmation.
Configure immediate-token signup only in the hosted demo project. Signup without a session returns a configuration failure; it is not a successful sign-in. Configure the hosted Site URL/redirect allowlist
for the public app origin. Stop with `npm run supabase:stop`; do not delete volumes.
To return to isolated Postgres tests, stop Supabase and `docker compose up -d --wait`.

The browser receives only the Supabase URL and publishable key from `/api/config`.
The SDK refreshes sessions. Protected backend routes validate tokens with
[Supabase getUser](https://supabase.com/docs/reference/javascript/auth-getuser),
then read the current database profile role. User metadata never authorizes admin
access. To promote a local test account, run trusted SQL in Studio:

```sql
UPDATE public.profiles SET role = 'admin' WHERE user_id = 'YOUR_USER_UUID';
```

`GET /api/me` requires login. `POST /api/matches/demo/simulate` requires admin and
accepts exactly `{runsBat, extras, extraType, wicket}`. Unsupported combinations
return 422, missing/invalid tokens return 401, and fans receive 403. Automatic and
manual deliveries share a transaction and post-commit publication queue; manual
deliveries reset the persisted automatic deadline.

For a real Auth check, load the local `.env` variables into the shell and run
`npm run test:auth`. It creates and removes a temporary local account and appends
one demo delivery, an authenticated chat post, and a grounded Ask request. Mocked failure tests run in `npm test`; they do not replace this
real Auth check. Public deployment still requires account access and live checks.

## Predictions and leaderboard

| Endpoint | Access and behavior |
| --- | --- |
| `GET /api/matches/demo/prediction-window` | Public, current next-over window |
| `POST /api/matches/demo/predictions` | Authenticated, `{innings, over, bucket}`; optional validated `loopId`; 201 on creation |
| `GET /api/matches/demo/predictions/me` | Authenticated, own current-loop choices/results |
| `GET /api/matches/demo/leaderboard` | Public, current-loop top ten |

Buckets are `0-5`, `6-10`, and `11+`; an exact choice earns 10 points, either adjacent bucket earns 3, and the remaining bucket earns 0. Runs include
all extras. Over 1 is offered before each innings begins. Once any delivery starts it, over 2 is offered. At each over boundary, the window for that over remains open until its
first delivery, even a wide or no-ball; then the following over is offered. No
window is offered past the innings' maximum overs. While a completed match remains visible, over 1 of the upcoming loop is available before its first delivery.

Submission and delivery advancement lock the same match row. A stale window or
duplicate returns 409; malformed input returns 422. Direct client prediction writes
are denied by database grants and RLS. Settlement occurs inside the delivery
transaction, updates only pending choices, and includes shortened final overs.
Unstarted future overs are voided. Awards and top-ten rankings are isolated by
loop; all loops are retained with delivery history. Ties use
case-sensitive display-name ordering (`COLLATE "C"`), then user UUID.

## Release verification

The commands and coverage below describe release verification. The public release
must pass its own checks; passing local or intercepted tests does not verify Render.
Detailed verification records, the demo script, and the release/rollback runbook
are local-only notes under the ignored `docs/` directory.

The normal CI browser suite uses mocked REST, Auth, and WebSocket traffic. It includes
independent resource failures, successful chat merging without a score reconnect,
score recovery, prediction locking/settlement, Ask, summaries, keyboard focus, four
viewport widths, reduced motion, zoom/reflow approximation, and axe scans. Axe scans
cover common automated failures, not full accessibility. A manual screen-reader and
actual browser zoom smoke check must be recorded separately.

The database-backed realtime test connects 50 clients, publishes 30 deliveries, and
reconnects ten clients after five missed deliveries using their last cursors. It checks
all sequences for gaps/duplicates and records median/p95/max post-commit-publication
to active-client receipt in `test-results/realtime-local.json`. Replayed deliveries
are checked for recovery and excluded from latency samples.

Opt-in checks are separate from CI:

```sh
# Real LOCAL Supabase only; disposable temporary account, one admin delivery,
# authenticated chat and grounded Ask. Load local environment variables first.
npm run test:auth

# Independent live summary/Ask/moderation checks; loads server-only .env keys.
# Optional: LIVE_AI_PROVIDER=gemini or LIVE_AI_PROVIDER=groq.
npm run test:providers

# Running production build: static assets, readiness, resources, protected writes,
# advancing snapshots, ordered WebSocket delivery and reconnect. Read-only.
SMOKE_BASE_URL=http://127.0.0.1:3000 npm run test:smoke

# Public URL supplied by the release operator; no request interception.
# Supply LIVE_TEST_EMAIL / LIVE_TEST_PASSWORD securely in the shell or CI secrets.
# Uses the dedicated test account to post chat and submit one prediction per project.
LIVE_BASE_URL=https://YOUR_EXISTING_SERVICE.onrender.com npm run test:live

# Read-only 50-client + observer continuity and reconnect check, ~75–150 seconds.
LIVE_BASE_URL=https://YOUR_EXISTING_SERVICE.onrender.com npm run test:hosted-realtime
```

The live browser suite runs desktop and mobile sequentially and may take up to twelve
minutes each while waiting for natural prediction settlement and an innings summary.
Use a dedicated fan account; do not save credentials or Auth traces as artifacts.
Hosted realtime reports observer-and-client arrival spread, not database commit
latency. The observer is a 51st socket. Neither hosted check is run without opt-in.

## Chat and grounded AI

Apply all forward-only migrations **001–008** with `npm run db:migrate` before starting the server.
Render already runs this runner before startup. Authentication remains the existing
Supabase login; `/api/config` continues to expose only the two public Auth values.

Public resources under `/api/matches/demo` now include `GET /chat`, `GET /commentary`,
and `GET /summaries`. `POST /chat` accepts `{ "text": "A fine opening spell" }` and
`POST /ask` accepts `{ "question": "What is the current score?" }`, both with a
Supabase Bearer token. Chat takes identity from the authenticated profile. Only approved
messages are stored or broadcast. Chat is independent of match loops, retains at most
500 messages, and returns the most recent 50. Messages are Unicode-normalized and
checked against the server word list before provider moderation. Moderation has its own
adapter with capacity for two concurrent provider requests, independent of summaries and Ask. Its combined deadline is four seconds. When both providers are eligible,
Gemini gets up to two seconds and Groq gets the remaining time; a sole eligible provider
gets the full budget. Approved messages persist, abuse returns 422, and provider
unavailability returns 503 without posting. Drafts survive failures and offline reloads
in tab session storage.

The single backend process uses rolling in-memory limits: five chat posting attempts
per ten seconds and ten Ask attempts per minute per user, including rejected input.
Counters reset on restart. Excess requests return 429 with `Retry-After`. This limiter
is intended for the approved one-process Render deployment.

Optional backend-only variables are `GEMINI_API_KEY`, `GEMINI_MODEL` (default
`gemini-3.5-flash-lite`), `GROQ_API_KEY`, and `GROQ_MODEL` (default
`openai/gpt-oss-20b`). Commentary always uses local templates. Empty keys retain deterministic summaries and supported deterministic Ask intents; chat requires live moderation and returns 503 without a provider.
Before enabling a key, check that account’s actual quota and model access in
[Google AI Studio](https://aistudio.google.com/) or [Groq Console](https://console.groq.com/).
Free-tier quotas vary by account; no paid plan or automatic upgrade is required.
After configuring keys, explicitly check live summaries, Ask classification, and moderation;
mocked adapter tests do not establish live account access.

Generation tries Gemini, then Groq, with one combined six-second deadline, no retries,
a shared limit of two in-flight provider requests for summaries and Ask,
and per-adapter 429 cooldowns (at least one minute, respecting longer `Retry-After`). Busy requests fall back immediately.
The background queue holds at most 64 waiting jobs. Logs include only provider,
workload (`background` or `moderation`) and
failure or skip category (`busy`, `cooldown`, `missing_key`, `deadline_exhausted` for skips),
never credentials, chat text, questions, or provider response bodies. Dedicated moderation
capacity prevents local background contention; provider outages and account quotas
can still cause 503 responses. HTTP response bodies are capped at 32 KiB and structured output is validated locally.

Each delivery selects an existing local wording template using `delivery.seq % choices.length`
for its outcome. Code fills player names and statistics from that delivery's facts, so
selection is deterministic and commentary makes no provider requests, even with AI keys configured.
Rendered text persists in `balls.commentary` after committed delivery publication, outside
the scoring transaction. Normal processing, queue overflow and startup recovery use the
same local renderer. Recovery preserves existing text and does not republish existing entries.
Legacy template tables and migrations remain for compatibility; template generation and warm-up are removed.
AI-powered innings summaries still run at innings boundaries through the bounded background
queue, with deterministic fallback on timeout, invalid output, unavailable providers or saturation.
`AI_ENRICHMENT_ENABLED=false` forces deterministic summaries; commentary is always local.

Ask returns `answer` with `text` as a compatibility alias. It supports the current score, tied top scorers (current innings, explicit innings, or whole match), named batter runs, named bowler wickets, and totals
for the last one to three completed overs. It defaults to the current innings and
three overs; specify “first innings” or “second innings” to change innings. A final
shortened over counts when an innings ends. Extras are included in over and team
totals; run-outs are excluded from bowler wickets. Ambiguous names request clarification.
Only intent classification may use AI; every statistic and final answer is constructed
in code from one database snapshot, with its loop and delivery sequence returned.
Unsupported questions are refused. SQL is never generated.

Innings completion persists a final scorecard alongside its delivery. Idempotent
summaries store computed facts, text, and highlights under `(match, loop, innings)`.
AI chooses wording and exactly three distinct supported highlight references; names and numbers render in code. Missing summaries recover from persisted final scorecards; older pruned final scorecards cannot be reconstructed. Summaries retain all loops; direct client writes are
denied. Commentary and summaries are served for the current loop. Supplementary
WebSocket events carry stable resource identities and never advance the ball cursor.
The UI refreshes public supplementary resources after WebSocket `ready`, merges by
identity, and rejects stale-loop commentary and summaries. Chat and Ask preserve typed
input after failures; all text is rendered through React as plain text.

## Deployment limits

Deploy one backend instance: publication queues, connection fan-out, provider
concurrency/cooldowns, and per-user limiters are in memory. Counter state resets on
restart; a process restart recovers persisted match/resources through REST and replay.
Multiple backend replicas require shared events and limits before they are supported.
Free Render services can sleep and cold-start: keep the last score visible and allow
the reconnect backoff to recover. Database storage and summaries remain persisted.
Provider availability never gates scoring; empty keys use deterministic enrichment and unavailable moderation fails closed.

Offline scorecards, push notifications, and voice Ask are implemented. Redis and multiple backend instances are excluded from this release.

## Offline, push, and voice

The installable PWA uses one `injectManifest` service worker, a manifest and 192/512 px icons. It precaches the shell and versioned assets only; API responses and tokens are never cached by the worker. Offline reload shows the saved public scorecard with its received time, or an explicit empty state. Network writes are disabled offline; drafts remain editable after reconnect and are never automatically submitted. Reconnection replays the saved cursor. A new worker displays an explicit update/reload button.

Enable wicket notifications using the account's explicit button. Permission is requested only on that gesture; unsupported and denied states are shown. Configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` server-side. `GET /api/push/config` exposes only the public key. Authenticated `POST`/`DELETE /api/matches/demo/push-subscriptions` create/remove owned subscriptions; logout removes notifications before ending an enabled browser session. Destinations are restricted to public HTTPS browser push providers (FCM, Mozilla, Windows, Apple) to prevent server-side request forgery. Wicket outbox rows are inserted in the scoring transaction; a separate worker sends, expires jobs after ten minutes, removes 404/410 destinations, and retries with bounded backoff. Stable `demo:seq` notification tags coalesce retry duplicates. Clicking focuses or opens the match. Real push needs HTTPS and a supported browser; iOS may require installation to the home screen.

Voice Ask feature-detects standard or prefixed speech recognition and explains the browser's possible external audio service before activation. Start/stop controls show listening, denial and error states; navigation cancels recording. A final transcript populates the editable question, and the user presses Ask to submit. Typed Ask stays available. Offline voice is not promised. See [MDN SpeechRecognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition), [MDN Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API), and [Vite PWA injectManifest](https://vite-pwa-org.netlify.app/guide/inject-manifest).

## Requirement-to-test release checklist

| Requirement | Automated evidence | Separate release gate |
| --- | --- | --- |
| M1 auth/roles and exact API contracts | `auth-contract`, `auth`, `contract` unit tests; browser account journey | `test:auth` against actual local Supabase; hosted auth with the demo confirmation setting |
| M2/M3 persisted scoring and replay | shared engine/reducer tests; integration 5100 deliveries over multiple loops, 500-ball pages, restart; publication-during-replay and overflow tests | Hosted awake-service check; sleep/outage gaps remain visible |
| M3 latency and reconnect | Integration 50 clients / 30 deliveries / ten reconnects; 1450 active-client samples | `ACK_PROBE=true npm run test:hosted-realtime`; every active sample under one second |
| M4 predictions | All nine scores and forward-migration recalculation; first windows, illegal starts, races, duplicate/partial/chase settlement | Hosted natural settlement |
| M5 moderation | Explicit 422/503/approved outcomes, limits, draft retention | Live abuse beyond profanity via `test:providers` |
| M6/G2 grounded AI | Top-scorer ties/no-play/innings, malicious prompts, one-snapshot answers, finite wording, exactly three distinct supported summary highlights | `test:providers` must pass all four live paths; fallbacks alone do not establish AI compliance |
| M7 product quality | Desktop/mobile, axe, keyboard, reduced motion and viewport reflow browser tests | Actual zoom and screen-reader checks are manual |
| Offline PWA | `test:pwa`: real service worker, manifest, offline reload, saved cursor catch-up, duplicate recovery and no cached API responses | Physical browser installation and update UX |
| Push | Destination/ownership validation, atomic outbox, expiry/removal/retry tests | Real device permission, wicket delivery and click; VAPID configuration required |
| Voice | Simulated success, stop, denial, draft preservation and navigation cancellation | Real microphone and browser recognition service checks |

Run `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, `npm run test:browser`, and `npm run test:pwa`. CI runs these with PostgreSQL 17 and Chromium. Provider/Auth/hosted checks are opt-in and must be recorded separately. Configure only the demo project for immediate-token signup; missing signup sessions are configuration failures, not successful token responses. Free Render sleep remains an accepted availability exception ([limits](https://render.com/docs/free)). See [RELEASE.md](RELEASE.md) for migration, backup, rollback and deployment gates and [VERIFICATION.md](VERIFICATION.md) for local evidence and pending checks.

Enable `ACK_PROBE_ENABLED=true` on the single backend and `ACK_PROBE=true` on the hosted probe to collect server monotonic timing from immediately before commit through active-client acknowledgement. Replay acknowledgements are excluded. `/api/diagnostics/realtime` exists only while opted in and exposes numeric cadence, publication, recovery, disconnect and acknowledgement measurements. Arrival spread and replay timing are different measurements. Database failures and hosting sleep can delay deliveries; these cannot be represented as uninterrupted service.

Rollback controls: build with `VITE_BONUS_FEATURES=false` to hide voice and push controls while retaining the PWA updater. Set `PUSH_ENABLED=false` to stop new push jobs and delivery, and `AI_ENRICHMENT_ENABLED=false` for deterministic summaries. Commentary always uses local templates. Moderation still requires a working provider and retains its explicit 503 failure behavior. These controls preserve the forward scoring and replay schema.
