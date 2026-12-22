# Day 3 verification

Verified on 25 December 2026, with both provider keys absent.

- `npm run typecheck`: passed.
- `npm test`: 49 unit/realtime tests passed.
- `npm run test:integration`: 35 Postgres integration tests passed.
- `npm run test:browser`: 20 desktop/mobile Chromium checks passed.
- `npm run build`: web and server production builds passed.
- `git diff --check`: passed.

Migrations 004–006 were applied using the existing `npm run db:migrate` runner to
an isolated local Postgres database. The configured database on port 54322 was
stopped and Docker access was unavailable, so verification used temporary Postgres
on port 55433 without changing `.env`. Integration tests used the separate disposable
`krikbuzz_test` database. Browser checks used the existing matching Chromium shell
under `/tmp/krikbuzz-day1/direct-browsers`.

The final production build was started against the migrated isolated database and
checked over HTTP: static page, health, readiness, match snapshot, persisted chat,
16 commentary entries, and an innings summary returned successfully. Unauthenticated
chat and Ask writes returned 401. The smoke fixture’s first-innings Ask answer was
also checked against its persisted scorecard. Temporary app/database processes were
stopped after verification.

Coverage includes concurrent chat attempts, sixth-attempt rejection, Unicode
normalization, moderation rejection and fallback, approved-only persistence, chat
retention and numeric ordering, post-commit event ordering, provider concurrency,
timeouts, malformed output, quota cooldown, cached commentary reuse, restart recovery,
summary idempotency and retention, client write restrictions, Ask extras and shortened
overs, innings changes, ambiguous names, unsupported/injection requests, scoring while
AI work stalls, consistent Ask snapshots across concurrent scoring, supplementary
resource deduplication, stale-loop rejection, reconnect REST recovery, input preservation,
signed-out states, and plain-text rendering.

Live provider requests and the deployed Render service were not verified: provider
keys and connected Render deployment access were unavailable. Account-specific quotas
and live model access must be checked before enabling keys. Render configuration and
setup instructions are updated; no deployment or push was performed.
