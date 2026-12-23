# Day 4 verification and release record

Verified locally on **25 December 2026**. **The public Render release is not yet
verified or deployed by this work.**

## Tested revision and environment

- Exact tested code/tooling commit: `f62bcf1c83aa14d0f43a77211440a94c6087cc0b`.
- Baseline before Day 4: `89e47e8`.
- The subsequent submission-documentation commit changes README/docs only. The
  final release candidate is the resulting local `HEAD` (`git rev-parse HEAD`),
  which must be supplied by full SHA with the service identity when seeking approval.
- npm workflow preserved. Local execution used Node **26.2.0**, within the declared
  `>=24 <27` range. Render and CI target Node 24; remote CI itself was not executed
  from this workspace.
- Isolated temporary PostgreSQL **19.0** on `127.0.0.1:55434`; destructive integration tests
  used only `krikbuzz_test`. CI targets PostgreSQL 17; that remote run is pending.
  Production smoke used separate `krikbuzz_smoke`.
  Existing `.env`, configured databases, ignored plans, and untracked
  `pnpm-lock.yaml` were preserved.
- The matching Chromium shell for Playwright 1.66.1 was available under
  `/tmp/krikbuzz-day1/direct-browsers`. Tests emulated desktop and iPhone 13 using
  Chromium; this is not physical-device or Safari evidence.

## Final local results

| Check | Result | Evidence / limit |
| --- | --- | --- |
| `npm run typecheck` | Passed | Server, web, shared, configs, browser and release scripts |
| `npm test` | Passed | 49 scoring/API/unit/realtime tests |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55434/krikbuzz_test GEMINI_API_KEY= GROQ_API_KEY= npm run test:integration` | Passed | 35 database integration tests; isolated disposable DB only |
| `PLAYWRIGHT_BROWSERS_PATH=/tmp/krikbuzz-day1/direct-browsers npm run test:browser` | Passed | 36 desktop/mobile mocked browser tests |
| Axe WCAG 2 A/AA and 2.1 A/AA scans | Passed | 320, 390, 768, 1440 CSS pixel widths; no violations in scanned fixtures |
| Keyboard / reduced motion / reflow | Passed in automation | Skip link focuses main; feeds scroll by keyboard; reduced-motion loading animation disabled; 720 CSS pixel reflow and 200% root text scaling |
| `npm run build` | Passed | Vite web and tsup server production bundles |
| Existing `npm run db:migrate` runner | Passed | Migrations 001–006 applied to isolated smoke DB; no new Day 4 migration |
| `SMOKE_BASE_URL=http://127.0.0.1:3304 npm run test:smoke` | Passed | Final restarted production build: 2 assets, health/readiness, resource arrays, advancing snapshots, ordered WS and reconnect; protected writes returned 401 |
| Read-only observer tool against the local production build | Passed locally | `LIVE_BASE_URL=http://127.0.0.1:3304 npm run test:hosted-realtime`; 50 clients plus observer, 30 deliveries and ten reconnects; not public evidence |
| `git diff --check` | Passed | No whitespace errors |
| Actual browser 200% toolbar zoom | Blocked / manual pending | Automation approximates reflow and increases root text size; no claim of a physical browser zoom check |
| Manual screen-reader smoke | Blocked / not performed | No interactive assistive-technology session; automated axe and keyboard checks do not establish full accessibility coverage |
| Real local Supabase Auth | Blocked | `docker info` denied access to `/var/run/docker.sock`, including outside the sandbox; Auth test extended for chat/Ask but not run against real Auth |
| Public Render checks / hosted authenticated journey | Blocked | Render is not connected; no API key/service ID/public URL or dedicated account credentials supplied |

The normal browser suite retains interception in CI. It covers score updates,
connection interruptions/recovery, independent supplementary errors/retries,
commentary/summary identity and loop filtering, prediction locking/settlement,
signup confirmation, login/logout, immediate successful chat merging, text
preservation after failed chat/Ask, grounded answers, summary rendering, and loading
versus unavailable versus empty results. A supplementary retry creates no additional
score WebSocket. Initial axe findings (muted-text contrast and brand label mismatch)
were fixed and the final scans passed. A timing-based loading assertion was replaced
with explicit response gates; the final full suite passed.

Normal CI now uploads `test-results/` for seven days, including
`realtime-local.json`, axe violation attachments, and viewport screenshots. Browser
output is under `test-results/browser/`, so it does not delete the realtime report.
Live credentials are excluded from artifacts: the opt-in live browser config turns
off traces, screenshots, and video and is not part of normal CI.

## Database-backed 50-client measurement

The store observer timestamps its **post-commit publication** before the WebSocket
subscriber runs, using the same monotonic clock as client receipt. This is neither
transaction duration nor a network timestamp for the database commit itself.

| Quantity | Measured result |
| --- | --- |
| Clients / committed deliveries | 50 / 30 |
| Reconnecting clients | 10, disconnected after delivery 10 and rejoined after 15 from cursor 10 |
| Expected sequence for every client | Exactly 1–30, ordered and duplicate-free |
| Active-client latency samples | 1,450 |
| Replayed deliveries recovered | 50, excluded from active-client latency statistics |
| Median publication-to-receipt | **2.437 ms** |
| p95 publication-to-receipt | **5.419 ms** |
| Maximum publication-to-receipt | **6.915 ms** |
| Under-one-second target | Passed for every active-client sample |

Raw measurements are emitted as `LOCAL_POST_COMMIT_PUBLICATION_LATENCY_MS` and
persisted in ignored `test-results/realtime-local.json`. Disconnected clients'
replay timing is excluded because deliberately waiting for five deliveries is not
live delivery latency; all replayed sequences are still checked.

The separate observer tool also passed against local production: median **2.013 ms**,
p95 **4.362 ms**, max **9.895 ms**, over 30 arrival-spread samples, with continuity
and ten-client recovery. This measures spread among the observer and active clients
on the tool's clock, excluding replay. It is **not server commit latency** and was
**not measured on Render**. A public run remains required.

## Provider and persistence checks

`npm run test:providers` isolates Gemini and Groq in separate adapters so one cannot
hide the other's failure. Each provider receives one structured template-selection
request and one benign moderation request, validated locally. Keys never appear in
reports. No quota exhaustion was attempted.

- Gemini `gemini-3.5-flash-lite`: both live checks passed independently.
- Groq `openai/gpt-oss-20b`: initial structured request returned HTTP 400; a targeted
  template diagnostic passed. The final `LIVE_AI_PROVIDER=groq npm run test:providers`
  passed both template and moderation checks. The initial failure's cause was not
  established; a later success does not establish availability or account quota.
- No-key adapter and rendered deterministic commentary fallback: passed.
- Submission baseline remains deterministic fallback. Live checks used fixtures and
  a handful of requests, not production user text or stored credentials.

The isolated smoke fixture persisted a chat message, commentary, and a completed
first-innings summary, then checked Aarav Shah's first-innings Ask total against the
scorecard. The initial production smoke served 1 chat message, 22 commentary entries,
and 1 summary. The final smoke after restart served 1 chat message and 50 commentary
entries; the naturally advancing current loop had no completed-innings summary yet.
Current-loop summary arrays may be empty; the earlier persisted summary and database
summary recovery/idempotency tests establish the local persistence evidence.

A smoke attempt while the old server was still running after rebuilding assets
returned an asset 404. The server was restarted from the final build and the smoke
passed. This was local verification setup, not a claim that replacing files in a
running process is a supported deployment procedure.

## Public deployment identity and blockers

| Field | Current evidence |
| --- | --- |
| Intended service / topology | `krikbuzz-live`, one Render Node backend, same-origin web/API/WS, as declared in `render.yaml` |
| Connected Render workspace/service ID | Unknown; access absent |
| Actual linked repository/branch and auto-deploy setting | Not inspected; blueprint cannot establish account state |
| Current working deployment ID / rollback commit | Unknown; must be inspected before approval |
| Public URL / new deployment ID / released commit | Not supplied / no deployment performed |
| Project consistency | Blocked: local `.env` uses a local Postgres database and hosted Supabase Auth; this does not establish a matching deployment project |
| Public login, chat, Ask, settle, summary, reconnect | Pending opt-in `test:live` with dedicated test-account credentials |
| Hosted 50-client continuity / arrival spread | Pending public `LIVE_BASE_URL` |
| Deployment approval | Not requested yet; missing service/rollback identity makes an approval request incomplete |

No push, merge, Render setting change, or public deployment was performed. Follow
[release and rollback instructions](release.md) to inspect the existing service,
resolve the database/Auth project mismatch, identify the last working deployment,
and request approval for the exact final local commit. Then run public smoke,
read-only hosted realtime, and authenticated desktop/mobile journeys without
interception, inspect logs, and update this record with actual deployment evidence.

## Remaining manual accessibility smoke

Use a real screen reader (for example VoiceOver or NVDA), record its version/browser,
tested commit and date, and check: page landmarks/headings; skip-link target; labeled
forms and associated validation errors; prediction controls; keyboard scrolling in
chat/commentary; and connection transitions. Confirm deliveries do not each trigger
live announcements. Repeat at actual 200% browser zoom and on a physical mobile
browser. Record pass/fail separately; leave this pending until it is performed.

Single-instance limits, cold starts, limiter resets, deterministic fallback, and
deferred offline scorecards/voice Ask/push/Redis are documented in README. Use the
[five-minute demo script](demo-script.md) for the submission presentation.
