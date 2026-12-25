# Release candidate and deployment gate

This is a local implementation of the approved completion plan. Deployment is not authorized until the exact candidate, production backup, existing Render service, and compatible rollback candidate have been reviewed. A push to an auto-deploy branch counts as deployment. Do not replace the existing service.

Runtime implementation commit: `3507b772cd73d38df06af859564c1a0d689e0539`.
Compatible local rollback: `70d2c8d504e02483979a12305d1e5e8109e0c909`
(`rollback/compatible-completion`). The manual-testing commit changes documentation
only; approve and deploy the exact selected SHA. Local results are in
[VERIFICATION.md](VERIFICATION.md).

## Forward migrations and backup

Apply 001–008 through `npm run db:migrate`; the runner locks and records migrations transactionally. Do not edit or reverse migrations already applied to a live database. Migration 007 recalculates settled predictions from stored over totals before validating the 0/3/10 constraint; pending/void status is preserved. Legacy one-point awards with missing deleted history become zero because their totals cannot be substantiated. Migration 008 adds private push subscriptions/outbox. All new tables use RLS and deny direct client access.

Before touching the demo database, take a provider snapshot and/or an encrypted operator-owned `pg_dump --format=custom` backup outside the repository. Record backup ID, timestamp, database identity, and restore verification without credentials. The disposable integration database is not a production backup.

Verify `SUPABASE_URL`, publishable key, and database identify the same project. Disable Confirm Email only in the demo project, preserve the production policy elsewhere, and verify `/api/auth/signup` immediately returns a refreshable session and stored fan role. Local `supabase/config.jsonc` already disables confirmation. Missing session responses return 503. Never set a role from signup metadata.

## Validation and current limits

Run the README checklist and `git diff --check`. The PostgreSQL integration suite creates/clears only a database named `krikbuzz_test`. Full local Supabase Auth needs Docker access and a real local stack; mocked auth and Postgres roles do not substitute for that check.

The local environment supplied a hosted Supabase Auth URL with a local database URL. This is not a verified hosted configuration. Render account/service identity, its public URL, previous deployment, auto-deploy setting, and production backup have not been supplied. Render and Supabase connections are required to resolve those items. VAPID variables are absent; generate and configure a stable keypair before real push tests. Do not rotate keys after subscriptions exist without a migration strategy.

Live Groq checks have passed commentary, exactly three supported summary highlights, Ask classification, and approval/rejection moderation including non-profanity hate. Gemini has passed individual paths but showed intermittent HTTP 503 and is not independently certified as a complete provider path. Fallbacks remain necessary.

Actual screen reader, browser zoom, physical PWA installation/update, real push, and real microphone checks remain manual release gates. Automated voice tests simulate recognition; Chromium notification tests cannot prove real push delivery. Free Render sleep remains an accepted exception to availability/cadence; measure delivery intervals while awake and report outages separately.

## Record these before asking to deploy

- Exact candidate SHA (`git rev-parse HEAD`), compatible rollback SHA, and repository/branch.
- Existing Render workspace/service IDs, public URL, latest healthy deploy ID/SHA, auto-deploy state, one-instance/free plan, build/start commands, and health path.
- Demo Supabase project identity, immediate-token signup verification, production backup ID and restore check.
- Results of typecheck/unit/API/integration/build/browser/PWA, real local Auth, live providers, hosted 50 clients/30 deliveries/ten reconnects, and manual bonus/accessibility checks.

Do not ask for deployment approval with guessed service identifiers or an incomplete backup/rollback target. Missing external account access is a blocker; it does not prevent preparing and reviewing local code.

## Compatible rollback

**Do not roll back to the old one-point-scoring server after migration 007.** It writes forbidden one-point awards and violates the new contract. The prepared rollback `70d2c8d504e02483979a12305d1e5e8109e0c909` retains the current 0/3/10 scoring/auth/replay implementation and schema, disables voice/push controls and background push/AI enrichment, and preserves the PWA updater and provider moderation. It passed typecheck, 72 unit/API tests, 39 database integration tests, build and local production smoke. Retain and verify the production backup before deployment approval. A previous Render deployment is a valid rollback target only if it already supports migrations 007–008 and the new scoring contract.

On a release blocker, deploy only that recorded compatible SHA to the existing service. Do not down-migrate, delete subscriptions/balls, reset Auth, or restore a stale backup over newer committed deliveries. A disaster restore requires the separately reviewed database recovery procedure. Recheck health/readiness, advancing scores, ordered replay, auth, predictions, moderation, and public scorecards after rollback.

## After deployment approval

Deploy the approved exact SHA using the existing workflow, monitor migration/build/startup logs, and record the new deployment ID. Run the public authenticated journey without request interception using dedicated test credentials:

```sh
LIVE_BASE_URL=https://EXISTING_SERVICE.onrender.com npm run test:smoke
ACK_PROBE=true LIVE_BASE_URL=https://EXISTING_SERVICE.onrender.com npm run test:hosted-realtime
# Set LIVE_TEST_EMAIL and LIVE_TEST_PASSWORD securely; do not save session traces.
LIVE_BASE_URL=https://EXISTING_SERVICE.onrender.com npm run test:live
```

Enable `ACK_PROBE_ENABLED=true` temporarily on the backend for the probe, then disable it. Every active-client before-commit-to-acknowledgement sample must be below one second; report this conservative round-trip bound separately from observer arrival spread and replay timing. Verify actual wicket pushes, offline install/reload/update/catch-up, and real voice submission in supported browsers. Do not claim the public release is verified from local or intercepted tests.
