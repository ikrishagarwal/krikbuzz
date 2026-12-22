# Krikbuzz Live

A deterministic cricket demo. React, Vite, TypeScript, Fastify, and Supabase Postgres share one public domain.

## Development

Use Node.js 24 (`nvm use`) and install dependencies with `npm ci`.

1. Copy `.env.example` to `.env`.
2. Start local Postgres with `docker compose up -d --wait`.
3. In `.env`, set `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/krikbuzz_dev`
   and `DATABASE_SSL=disable`. Leave certificate validation enabled for hosted databases.
4. Run `npm run db:migrate`, then `npm run dev`.

The frontend runs at http://localhost:5173 and proxies `/api` to port 3000.
The server seeds the demo match on startup without resetting existing progress.
Without `DATABASE_URL`, the process health endpoint works but match/readiness endpoints
return 503; there is no fake in-memory score fallback.

For Supabase, use a new project in Singapore and the Session pooler connection URI
from its Connect panel. Put the URI in the backend's `DATABASE_URL`, with
`DATABASE_SSL=require`. Reserved password characters must be percent-encoded.
The migrations use Supabase's existing `auth.users`, `auth.uid()`, `anon`, and
`authenticated` roles. `scripts/local-auth.sql` supplies minimal local equivalents;
it is only for local development and tests, never hosted Supabase.

The profile trigger defaults every signup to fan, ignoring role metadata. Only a
trusted database administrator may promote a profile to admin. Signup/login UI is Day 2.

## Checks

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Integration tests require a **disposable database named `krikbuzz_test`** and clear
its auth and match tables. With local Docker:

```sh
docker compose exec db createdb -U postgres krikbuzz_test
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/krikbuzz_test npm run test:integration
```

CI runs scoring/API tests, integration tests against PostgreSQL 17, and Chromium
checks at desktop and mobile viewport sizes. Browser tests intercept snapshots
to exercise polling, outages, retry, loading, and innings selection deterministically.

## Match pipeline

```mermaid
flowchart LR
  Timer[Simulator tick] --> Lock[Transaction lock and persisted deadline]
  Lock --> Engine[Deterministic score reducer]
  Engine --> DB[(Ball and match state committed together)]
  DB --> API[Snapshot API]
  API --> UI[React scorecard]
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

Set `SIMULATOR_ENABLED=false` to pause production of new deliveries. Polling is
used on Day 1; WebSocket delivery and replay belong to Day 2.

## Deployment

1. Create a Supabase project in Singapore and copy its Session pooler connection URI.
2. Push this repository to your Git host and create a Render Blueprint using `render.yaml`.
3. Supply `DATABASE_URL` as a secret environment variable. Use `DATABASE_SSL=require`.
4. Render installs/builds, applies pending migrations, and starts Fastify. Migrations
   are serialized and recorded so restarts do not rerun them.
5. Check `/api/health`, `/api/ready`, and two snapshots at least three seconds apart.
   Confirm the second snapshot's sequence advances and the scorecard loads at `/`.

The backend serves `apps/web/dist` on the same domain as `/api`. Render selects
the port through `PORT`. For a local production preview, run `npm run build`, then
`NODE_ENV=production npm start` and visit http://localhost:3000.

Free Render services can sleep after 15 minutes without inbound traffic; initial
requests can take about a minute to wake them. No always-on availability is promised.
Free services cannot scale to multiple instances. See [Render free limits](https://render.com/docs/free)
and [scaling](https://render.com/docs/scaling). Use Supabase's [connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)
for current pooler settings.

Never commit credentials or put them in frontend environment variables. There are
no LLM or Redis dependencies on Day 1. Check those quotas before later integration.

Live deployment is not verified until the account setup and public-link checks
above have completed.

The planning documents in `docs/` are intentionally ignored.

## Day 2 local authentication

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
one demo delivery. Mocked failure tests run in `npm test`; they do not replace this
real Auth check. Public deployment still requires account access and live checks.
