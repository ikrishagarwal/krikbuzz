# Krikbuzz Live

A deterministic cricket demo. React, Vite, TypeScript, Fastify, and Supabase Postgres share one public domain.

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
  Events --> Queue[Bounded background AI queue]
  Queue --> AI[Gemini then Groq then deterministic fallback]
  AI --> Cache[(Versioned templates / persisted commentary and summaries)]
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
the next delivery begins a new loop; global `seq` never resets. Retain the current
and previous loop's deliveries to bound storage. Each snapshot reads state and
recent deliveries in one database statement.

The fictional T20 demo supports bat runs, wides, no-balls, byes, leg-byes, striker
bowled/caught/run-out dismissals, and free hits. No-ball penalties do not rotate
strike; balls faced include no-balls and exclude wides. Run-outs with completed
runs, non-striker dismissals, simultaneous no-ball/byes, DLS, reviews, and super
overs are outside this simulator's model. A tie is displayed as a tie.

### Endpoints

| Endpoint | Behavior |
| --- | --- |
| `GET /api/health` | Process health, independent of the database |
| `GET /api/ready` | 200 for a seeded database; otherwise 503 |
| `GET /api/matches/demo` | Uncached match state, last 12 deliveries, and update time |

Set `SIMULATOR_ENABLED=false` to pause automatic deliveries; admin simulation remains available.

`/ws?matchId=demo&since=<seq>` subscribes before querying retained history. It sends
ordered `ball` events, deduplicates buffered events, and then sends `ready` with the
current sequence. Invalid/missing query parameters return HTTP 400. Expired/ahead
cursors and replay buffers exceeding 4096 deliveries receive `resync_required`.
Heartbeats run every 15 seconds; clients missing pong are disconnected on the next
check. Queued socket output above 256 KiB disconnects slow clients. Disconnects
remove listeners and buffers. Fan-out is confined to one backend process: deploy
one instance. Cross-process publication and Redis are deferred.

The browser bootstraps from REST, applies the shared scoring reducer, and advances
its cursor only for `ball` events. Duplicates are ignored. Sequence gaps, mismatched
scores, and resync controls trigger a fresh snapshot. Disconnections keep the last
score visible; recovery uses exponential backoff with jitter (up to about 37.5 seconds),
REST recovery and a new socket. There is no continuous match polling. The
`prediction_window` and `leaderboard` events are typed invalidations containing loop
and sequence identifiers, never cursor advancement; the browser refetches their REST
resources, including after `ready`.

## Deployment

Use the existing Render service. Inspect its repository, linked branch, automatic
deploy setting, current healthy deployment ID/commit, build/start commands, and
public URL before any release action. Follow the [release and rollback runbook](docs/release.md).

Confirm the backend database and public Auth configuration use the same Supabase
project. Complete local checks and record the exact release commit first. The
approved plan requires explicit deployment approval; pushing to an auto-deploy
branch counts as deployment. After approval, use the existing commands in
`render.yaml`: `npm ci --include=dev && npm run build`, then
`npm run db:migrate && npm start`. No new migration is required for Day 4.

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

The two original planning documents in `docs/` remain intentionally ignored;
submission documentation and verification records are tracked.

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
Hosted projects keep their own confirmation rules; the UI asks users to check their
email when signup returns no session. Configure the hosted Site URL/redirect allowlist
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
| `POST /api/matches/demo/predictions` | Authenticated, `{loopId, innings, over, bucket}`; 201 on creation |
| `GET /api/matches/demo/predictions/me` | Authenticated, own current-loop choices/results |
| `GET /api/matches/demo/leaderboard` | Public, current-loop top ten |

Buckets are `0-5`, `6-10`, and `11+`; correct choices earn one point. Runs include
all extras. Over 2 is offered during over 1 (including the initial pre-delivery
screen). At each over boundary, the window for that over remains open until its
first delivery, even a wide or no-ball; then the following over is offered. No
window is offered past the innings' maximum overs or after match completion.

Submission and delivery advancement lock the same match row. A stale window or
duplicate returns 409; malformed input returns 422. Direct client prediction writes
are denied by database grants and RLS. Settlement occurs inside the delivery
transaction, updates only pending choices, and includes shortened final overs.
Unstarted future overs are voided. Awards and top-ten rankings are isolated by
loop; current and previous loops are retained with delivery history. Ties use
case-sensitive display-name ordering (`COLLATE "C"`), then user UUID.

## Release verification

See [Day 4 verification](docs/day4-verification.md) for commands, measured latency,
coverage, exact tested commit, and checks that remain blocked. The public release
must pass its own checks; passing local or intercepted tests does not verify Render.
Use the [five-minute demo script](docs/demo-script.md) and
[release/rollback runbook](docs/release.md) for submission.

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

# Independent provider template/moderation checks; loads server-only .env keys.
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

Apply migrations **004–006** with `npm run db:migrate` before starting the server.
Render already runs this runner before startup. Authentication remains the existing
Supabase login; `/api/config` continues to expose only the two public Auth values.

Public resources under `/api/matches/demo` now include `GET /chat`, `GET /commentary`,
and `GET /summaries`. `POST /chat` accepts `{ "text": "A fine opening spell" }` and
`POST /ask` accepts `{ "question": "What is the current score?" }`, both with a
Supabase Bearer token. Chat takes identity from the authenticated profile. Only approved
messages are stored or broadcast. Chat is independent of match loops, retains at most
500 messages, and returns the most recent 50. Messages are Unicode-normalized and
checked against the server word list before optional provider moderation. Moderation
has a combined 1.5-second deadline and falls back to the word-list result.

The single backend process uses rolling in-memory limits: five chat posting attempts
per ten seconds and ten Ask attempts per minute per user, including rejected input.
Counters reset on restart. Excess requests return 429 with `Retry-After`. This limiter
is intended for the approved one-process Render deployment.

Optional backend-only variables are `GEMINI_API_KEY`, `GEMINI_MODEL` (default
`gemini-3.5-flash-lite`), `GROQ_API_KEY`, and `GROQ_MODEL` (default
`openai/gpt-oss-20b`). Leave both keys empty for fully functional deterministic behavior.
Before enabling a key, check that account’s actual quota and model access in
[Google AI Studio](https://aistudio.google.com/) or [Groq Console](https://console.groq.com/).
Free-tier quotas vary by account; no paid plan or automatic upgrade is required.
After configuring keys, explicitly check live moderation and template generation;
mocked adapter tests do not establish live account access.

Generation tries Gemini, then Groq, with one combined six-second deadline, no retries,
a global limit of two in-flight provider requests, and 429 cooldowns (at least one
minute, respecting longer `Retry-After`). Busy requests fall back immediately.
The background queue holds at most 64 waiting jobs. Logs include only provider and
failure category, never credentials, chat text, or questions. HTTP response bodies
are capped at 32 KiB and structured output is validated locally.

Providers select from a finite presentation grammar in batches, persisted in
`commentary_templates` by version and delivery outcome. This deliberately limits
wording so invented statistics, player names, and unknown placeholders cannot enter
commentary. Code fills the facts and persists rendered text in `balls.commentary`.
Work runs after committed delivery publication, outside the scoring transaction and
queue. Startup recovers missing entries without replacing existing text. No keys means
the deterministic template is used. Cached templates are reused across loops.

Ask supports the current score, named batter runs, named bowler wickets, and totals
for the last one to three completed overs. It defaults to the current innings and
three overs; specify “first innings” or “second innings” to change innings. A final
shortened over counts when an innings ends. Extras are included in over and team
totals; run-outs are excluded from bowler wickets. Ambiguous names request clarification.
Only intent classification may use AI; every statistic and final answer is constructed
in code from one database snapshot, with its loop and delivery sequence returned.
Unsupported questions are refused. SQL is never generated.

Innings completion persists a final scorecard alongside its delivery. Idempotent
summaries store computed facts, text, and highlights under `(match, loop, innings)`.
Startup also reconstructs older retained innings from persisted deliveries when
upgrading. Summaries retain the current and previous loops; direct client writes are
denied. Commentary and summaries are served for the current loop. Supplementary
WebSocket events carry stable resource identities and never advance the ball cursor.
The UI refreshes public supplementary resources after WebSocket `ready`, merges by
identity, and rejects stale-loop commentary and summaries. Chat and Ask preserve typed
input after failures; all text is rendered through React as plain text.

## Deployment limits and deferred work

Deploy one backend instance: publication queues, connection fan-out, provider
concurrency/cooldowns, and per-user limiters are in memory. Counter state resets on
restart; a process restart recovers persisted match/resources through REST and replay.
Multiple backend replicas require shared events and limits before they are supported.
Free Render services can sleep and cold-start: keep the last score visible and allow
the reconnect backoff to recover. Database storage and summaries remain persisted.
Provider availability never gates scoring; empty keys use deterministic output.

Offline scorecards, voice Ask, push notifications, and Redis remain deferred.
