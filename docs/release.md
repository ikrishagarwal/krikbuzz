# Render release and rollback runbook

The approved Day 4 plan requires explicit deployment approval after local readiness
work is complete. A push or merge to an auto-deploy branch counts as deployment.
Do not deploy, push, change service settings, or create a replacement service while
that gate or hosting access is unresolved. Local commits do not deploy anything.

## Inspect the existing service (read-only)

In the connected Render account, locate the existing `krikbuzz-live` service; confirm
its ID rather than assuming that name uniquely identifies it. Record the following
in `docs/day4-verification.md` before preparing an approval request:

- Workspace/service IDs, public URL, repository and linked branch.
- Auto-deploy setting, latest working deployment ID, commit SHA, and current health.
- Runtime Node 24, one backend instance, region/plan, build/start commands,
  `/api/ready` health path, and current startup/migration/provider failure categories.
- Environment variable **names only** in evidence. Never export values, dashboard
  screenshots containing secrets, database URLs with passwords, or Auth sessions.

The intended blueprint is `render.yaml`; it is not evidence of the account's current
settings. Expected build: `npm ci --include=dev && npm run build`. Expected startup:
`npm run db:migrate && npm start`. Existing migrations 001–006 are authoritative;
Day 4 adds no schema migration. The runner serializes and records migrations.

## Confirm the Supabase project

Read the project's reference in Supabase Dashboard. Match `SUPABASE_URL` to that
project and use that project's public publishable/anon key. The backend database
must be that same project's database (check the session-pooler username/project
reference or direct database host). Keep its password server-only. For a custom
Auth domain, confirm the mapping in Dashboard rather than inferring it from DNS.
A local Postgres URL combined with hosted Auth is a blocker, not a verified setup.

Use the Session pooler on port 5432 for Render and the established SSL mode. Confirm
Site URL and Auth redirect allowlist include the public app origin. No service-role
key belongs in `/api/config`. Leave both provider keys empty for the deterministic
submission baseline unless independent live checks pass.

## Prepare the release and obtain approval

Run the README checks and review `git diff --check`. The final local commit is the
release candidate (`git rev-parse HEAD`); record its full SHA in the approval request
alongside the last working Render deployment ID/commit and the local evidence.
The verification document identifies the exact code/tooling commit tested; a later
submission-documentation-only commit does not change runtime code.

Only after these details are concrete, request explicit approval to deploy that
candidate to that existing service. The gate comes from section 4 of the approved
plan: “Complete local checks and prepare the exact release commit and rollback
instructions before requesting deployment approval.” Missing hosting metadata must
be resolved before that approval request is actionable.

After approval, deploy the exact approved SHA using the service's existing workflow.
Do not trigger a second deploy by also pushing an unrelated commit. Monitor the
build and migration logs through healthy startup; record the new deployment ID.

## Verify the public deployment

Supply the service's actual URL and dedicated test-account credentials securely:

```sh
LIVE_BASE_URL=https://YOUR_EXISTING_SERVICE.onrender.com npm run test:smoke
LIVE_BASE_URL=https://YOUR_EXISTING_SERVICE.onrender.com npm run test:hosted-realtime
# LIVE_TEST_EMAIL and LIVE_TEST_PASSWORD must already be set in the environment.
LIVE_BASE_URL=https://YOUR_EXISTING_SERVICE.onrender.com npm run test:live
```

The smoke and observer checks are read-only. The live browser suite writes test chat
and predictions through the normal authenticated APIs; it uses no request
interception or admin simulation and waits for natural settlement/innings completion.
Do not run it with a production user's account. Credentials, tokens, traces, and
provider request bodies must stay out of committed files and artifacts.

Confirm the frontend/assets, health/readiness, advancing REST snapshots, ordered
WebSocket replay/reconnect, Auth login/logout, scoring, prediction settlement,
leaderboard, persisted chat, grounded Ask, commentary, and summary after reload.
Inspect startup/migration and provider errors. Record actual commands, result,
deployment identity, time, and remaining failures. Label observer arrival spread
separately from the local post-commit-publication timing; it cannot measure server
commit latency. Do not call the release verified until public checks pass.

## Roll back a release blocker

Use the **recorded previous healthy deployment** in the existing service's Render
Deploys page and its Rollback action. Recheck the selected commit and service before
confirming. Monitor readiness, snapshots, replay, and the authenticated journey again.
Record the failed and restored deployment IDs and blocker. Render disables automatic
deploys when a rollback is triggered. Inspect that setting and leave reenabling it
to the release operator after the blocker is resolved.

Do not reset/drop the database, remove volumes, delete chat/balls/summaries, or run a
down migration. Day 4's frontend and tooling changes use the existing contracts and
schema, so code rollback preserves stored data. If startup reports a migration
failure, inspect the migration ledger and logs before retrying the existing runner;
do not repair schema by guessing in production.

References: [Render deploy behavior](https://render.com/docs/deploys),
[Render rollbacks](https://render.com/docs/rollbacks),
[Playwright accessibility testing](https://playwright.dev/docs/accessibility-testing).
