# Manual testing

Use a local test database and test accounts. Run only one backend instance. Start with the production build for the full walkthrough: Vite development mode does not register this app's production service worker.

## 1. Configure and start

Prerequisites: Node 24, Docker running with access from your user, and a browser such as Chrome. `docker info` must succeed for full local Supabase Auth.

```sh
npm ci
docker compose stop db
npm run supabase:start
npx supabase status
```

Stopping the PostgreSQL-only Compose service preserves its volume and frees port 54322. That service alone cannot test signup/login. Do not run the test Auth shim against full Supabase.

Create or update `.env` using `.env.example`; preserve existing secrets. For the repository's default local stack, use:

```dotenv
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
DATABASE_SSL=disable
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_PUBLISHABLE_KEY=YOUR_LOCAL_PUBLISHABLE_OR_ANON_KEY
SIMULATOR_ENABLED=true
```

Take the public key and actual connection details from `npx supabase status`; never use a service-role key in the public-key field. Use Auth and Postgres from the same project. The previously supplied `.env` combined hosted Auth with local Postgres, so correct that before testing accounts. The local config already disables email confirmation. If using a hosted demo instead, use its matching database/Auth settings and disable confirmation only for that demo project.

Set `GROQ_API_KEY` or `GEMINI_API_KEY` for live AI. Groq passed the recorded checks; Gemini showed intermittent 503s. With neither key configured, commentary/summaries use deterministic fallbacks and chat returns 503 because moderation is unavailable.

For real wicket push, generate one stable VAPID pair:

```sh
npx web-push generate-vapid-keys
```

Copy the output into `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, and set `VAPID_SUBJECT=mailto:YOUR_EMAIL`. Keep the private key server-only. Restart the backend after changing `.env`.

```sh
npm run db:migrate
npm run build
NODE_ENV=production npm start
```

Open **http://localhost:3000**. Use that same origin throughout this walkthrough. Ordinary development is `npm run dev` at http://localhost:5173, but use the production origin for offline/PWA/push checks. For a remote browser or physical phone, serve over HTTPS; a phone's `localhost` does not refer to your computer.

Quick readiness checks in a second terminal:

```sh
curl -sS http://localhost:3000/api/health
curl -sS http://localhost:3000/api/ready
```

Expect exactly `{"status":"ok"}` from health and `{"status":"ready"}` from readiness. Health alone does not prove a working database.

## 2. Account and live match

1. Open two tabs. Both should show the same score and advance about every 2.5 seconds. Check wickets, legal-ball overs, batters and bowlers. Wides/no-balls must not advance legal-ball overs.
2. Create a test account with a display name, email and password of at least eight characters. Expect immediate sign-in and a stored `fan` role. Reload: the session should remain. Log out and log back in.
3. A fan must not see Admin simulation. In Network, signup/login should use `/api/auth/signup` and `/api/auth/login` and return token, refresh-token/expiry fields, and the stored user role. Do not share saved Auth responses.
4. In DevTools Network → WS, open the `/ws?matchId=demo&since=...` connection. Each `ball` frame should have an increasing top-level `seq` matching `delivery.seq`. Supplementary events must not move that cursor.

## 3. Reconnect and offline scorecard

1. Keep the match visible long enough to save a scorecard and install the service worker. Check DevTools Application → Service Workers for an active worker.
2. In Network, switch Offline for about ten seconds. Expect an offline message and the last received score, with a stale timestamp. Ask, chat, predictions and push controls must be disabled.
3. Reload while offline. The app shell and saved scorecard should still load. It must clearly say the score is stale.
4. Return Online. The score should catch up. The new socket's `since` must be the last applied sequence, followed by the missed balls in order before `ready`. A routine reconnect should not fetch a fresh `/api/matches/demo` snapshot.
5. To check the empty state, delete only the `demo` entry in Application → IndexedDB → `krikbuzz-public` → `scorecard`, keep the installed worker/assets, then reload offline. Expect the explicit “no saved scorecard” message.

To test an update, leave a controlled tab open, add a temporary harmless HTML comment to `apps/web/index.html`, and run `npm run build` in another terminal. Use Application → Service Workers → Update. Expect **Update and reload**; the app should wait for your click, then reload successfully. Restore the comment and rebuild afterward. Do not use DevTools “skipWaiting” to bypass the app's button.

If the browser offers installation, install the app and repeat an offline launch from its icon. This checks actual installation in addition to the worker behavior.

## 4. Predictions and deterministic scoring

1. Sign in and choose a bucket for the offered over. Expect the choice to lock; repeated attempts must not create another prediction.
2. Wait for settlement. The actual over total includes extras. An exact bucket earns **10**, an adjacent bucket **3**, and the remaining bucket **0**. Check your history and the leaderboard after reload.
3. Before an innings' first delivery, over 1 must be offered. While a completed match is visible, the upcoming loop's over 1 is offered. Starting an over with a wide or no-ball must close its window even though legal-ball overs do not change.

For controlled local tests, set `SIMULATOR_ENABLED=false`, restart the backend, and use a separate local admin account. Promote only that test account in local Studio's SQL editor (normally http://127.0.0.1:54323):

```sql
UPDATE public.profiles p
SET role = 'admin'
FROM auth.users u
WHERE p.user_id = u.id AND u.email = 'YOUR_LOCAL_ADMIN_EMAIL';
```

Reload the admin tab to see Admin simulation. Keep fan accounts in separate browser profiles so they retain their own sessions.

For all three point outcomes in one over, have three fans choose `0-5`, `6-10` and `11+` for the same open target over. Use legal dot balls to finish the preceding over if needed. In the target over, simulate one four and five dots, with no extras/wickets. Expect awards **10 / 3 / 0** respectively. Keep the simulator paused throughout. Use a wide as that over's first delivery in a separate test to check locking before legal balls advance.

Restore `SIMULATOR_ENABLED=true` and restart when finished.

## 5. Chat, grounded Ask and summaries

- Post a normal cricket message. It should appear in the other tab and remain after reload.
- Submit abuse; expect HTTP 422 and the draft to remain. Six posting attempts within ten seconds should hit HTTP 429 with `Retry-After`.
- Temporarily clear both provider keys and restart. A normal chat attempt should return 503 without posting, and keep the draft. Restore the keys afterward.
- Ask “Who is the top scorer?”, “Highest scorer in first innings”, and “Top scorer across both innings”. Compare names/runs with the scorecards. Tied leaders should all be named; an unplayed innings should have a clear no-play/not-started answer.
- Ask an unrelated or instruction-injection question. It should refuse unsupported requests or return only grounded match facts, with no invented statistics.
- Watch new commentary as deliveries arrive. At an innings end, expect a persisted summary with exactly three distinct highlights supported by the scorecard. Reload to check persistence and duplicate suppression. A fallback alone does not prove live AI; use the provider check below to distinguish the paths.

For a faster local summary test, pause the simulator and use the admin account to enter valid caught/bowled wickets with zero bat runs/extras, extra type `none`. Finish any existing free hit with a legal dot first. Ten wickets end an innings.

## 6. Real wicket notifications

1. Use the production origin with the service worker active and VAPID configured. In the fan tab, click **Enable wicket notifications**. Permission must not be requested before that gesture.
2. Allow permission and expect the enabled state. Background the fan tab. With the simulator paused, use the separate admin tab to commit a valid wicket.
3. Expect a wicket notification. Clicking it should open or focus the match. Repeated delivery attempts use the same `demo:seq` tag rather than stacking duplicate active notifications.
4. Disable notifications and trigger another wicket; expect none. Re-enable, then log out; the subscription should be removed.
5. Reset this origin's permission in browser settings and deny the next request. Expect the denied explanation. Unsupported browsers should explain the missing capability. OS notification settings can also suppress display; check them when diagnosing real push.

Keep the backend running and online: the outbox retries transient failures, removes expired destinations, and discards jobs older than ten minutes. Some platforms require home-screen installation for push.

## 7. Real voice Ask and accessibility

1. Sign in. Read the voice privacy explanation, then click **Start voice question** and allow the microphone.
2. Say “Who is the top scorer?” Expect a listening state and an editable final transcript. No Ask request should be sent until you press **Ask**.
3. Edit the transcript and submit. Compare the answer with the scorecard. Also check Stop, denial in browser settings, navigation while recording, and a browser without speech recognition. Typed Ask must remain available.
4. With keyboard only, check Skip to match, form labels, visible focus, feed scrolling and controls. Test actual browser zoom at 200%, a narrow phone viewport, and your screen reader's announcements for score/error/recording states.

Voice recognition may use the browser vendor's external service and may need internet access. A microphone permission grant alone does not prove transcription works.

## Optional automated cross-checks

```sh
npm run typecheck
npm test
LIVE_AI_PROVIDER=groq npm run test:providers
npm run test:browser -- --workers=2
npm run test:pwa
SMOKE_BASE_URL=http://localhost:3000 npm run test:smoke
```

`test:providers` loads `.env`. The browser/PWA suites use controlled fixtures; they do not replace real Auth, push, microphone or accessibility checks. See [VERIFICATION.md](VERIFICATION.md) for recorded results and [RELEASE.md](RELEASE.md) for deployment gates. No public deployment is needed for the local walkthrough.
