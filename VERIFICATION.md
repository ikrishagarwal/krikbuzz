# Completion-plan verification — 25 December 2026

This record covers local code and local disposable services. It does not certify a public Render deployment. Runtime implementation: `3507b772cd73d38df06af859564c1a0d689e0539`. Implementation and tests are split into focused commits. The manual-testing commit changes documentation only. Compatible rollback: `70d2c8d504e02483979a12305d1e5e8109e0c909` on local branch `rollback/compatible-completion`.

| Check | Result |
| --- | --- |
| Typecheck | Passed across server, browser, shared code and tooling |
| Unit/API | 72 passed: exact contracts, isolated auth, moderation, all nine scoring cases, grounded AI/fallbacks, replay/overflow and push validation/retry |
| PostgreSQL integration | 39 passed on an isolated PostgreSQL 19 cluster in `/tmp`; CI uses PostgreSQL 17 |
| Production build | Passed, including one injected service worker and shell/assets precache |
| Desktop/mobile browser | 40 checks passed across the 38-check suite and two added unsupported-capability checks; includes account/prediction/chat/Ask, accessibility, voice and notification-denial simulation |
| Production PWA | 2 passed with a real service worker: offline reload/empty state, atomic cursor catch-up, duplicate handling, no cached APIs, explicit update/reload |
| Live Groq | Passed commentary, summary selection, Ask classification, approval and rejection moderation including non-profanity hate |
| Live Gemini | Individual paths passed; intermittent HTTP 503 means independent complete-path verification remains degraded |
| Local production smoke | Passed static assets/manifest/worker, exact health, matches/balls, ready, advancing snapshots, ordered sockets/reconnect and protected writes |
| Real local Supabase Auth | Blocked: Docker socket denied access even outside the sandbox; isolated PostgreSQL tests are not real Supabase Auth |
| Public deployment/authenticated journey | Blocked: existing Render service identity/access and matching hosted Supabase/database configuration unavailable |
| Real push/microphone/installation/accessibility | Pending physical-browser checks and VAPID configuration; simulated controls do not prove delivery or microphone recognition |

## Replay and migration evidence

The database test persists 5,100 deliveries across more than two loops, restarts the store, and reads the complete history in pages of at most 500. The WebSocket tests cover subscription before reads, concurrent publication, duplicates, high-water replay and live-buffer overflow recovery. The browser reconnects from its saved cursor and only snapshots after startup or invalid state/cursors. Previously pruned history is explicitly unavailable.

The legacy migration test recreates one-point awards and verifies all nine recalculated results `[10,3,0,3,10,3,0,3,10]` while preserving pending and void states. It caught and fixed constraint validation before recalculation. Prediction tests cover first overs at startup, innings and loop transitions, illegal starts, submission races, duplicate locking, shortened overs and chase completion.

Wicket integration tests verify that a failed scoring transaction rolls back both delivery and outbox, and repeated enqueue does not duplicate a job. Unit tests check public HTTPS provider destinations, ownership, 404/410 removal and bounded transient retries. No real subscription delivery is claimed without VAPID and a physical supported browser.

## Latency, cadence and environment limits

The database-backed 50-client / 30-delivery test reconnects ten clients after five missed deliveries and receives all sequences in order. It records 1,450 active-client monotonic samples from immediately before commit through acknowledgement; every sample was below one second. The latest run's numeric report is `test-results/realtime-local.json` (ignored generated evidence). Replay samples are excluded. This bound includes a client round trip and is different from arrival spread.

A separate natural-cadence production-build run uses 50 clients plus an observer on localhost. During concurrent Chromium tests, all 1,480 acknowledgement samples stayed below one second (maximum 140.13 ms), and continuity/recovery passed, but two delivery intervals exceeded three seconds (maximum 4,233.64 ms). These delayed intervals are retained as a limitation of that contended run; they are not described as meeting cadence. The clean run then passed with all 1,480 active acknowledgement samples below one second (maximum **6.06 ms**), **29 delivery intervals from 2,513.03 to 2,520.12 ms**, zero delayed intervals, and maximum observer/client arrival spread **4.05 ms**. Both runs used local production builds, not a public deployment.

The first full browser run had one Chromium screenshot resource failure under concurrent load; all 38 checks passed with two workers. The PWA update test found and fixed Workbox's external-update classification bypassing automatic reload. The final test waits for actual navigation after the explicit button.

Free Render sleep, database outages and process scheduling can interrupt cadence. The backend exposes opt-in numeric diagnostics for current/max delivery interval, delays/failures, publication delay, replay recovery, disconnects and acknowledgement timing. No public latency or always-live claim follows from these local results.

## Release status

No push, deployment, hosted migration, service-setting change, or production database mutation was performed. The production backup and existing service/previous deployment identity are unresolved external gates. The approved plan requires those gates and manual checks before deployment approval; approval has not been requested prematurely. See [RELEASE.md](RELEASE.md).

## Compatible rollback evidence

The isolated rollback checkout at `/tmp/krikbuzz-compatible-rollback` passed typecheck, all 72 unit/API tests, all 39 database integration tests, the production build, and an unmocked production static/API/socket smoke check using the same forward schema. Its only runtime differences are disabled voice/push UI and disabled background push/AI enrichment; grounded fallback enrichment, provider moderation and the PWA updater remain available. It does not require a down migration. This is a prepared local rollback release, not a deployed or production-verified target.

## Atomic history verification

The nine implementation/dependency commits each passed typecheck and the applicable unit/API suite at their commit boundaries. The reconstructed runtime files match the pre-split release byte for byte; no runtime behavior changed during the history split. The original combined commits remain on `backup/pre-atomic-completion`, and the compatible rollback branch remains unchanged. The final commit adds the manual walkthrough and updates release references.
