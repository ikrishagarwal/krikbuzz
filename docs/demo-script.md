# Five-minute Krikbuzz Live demo

Use the approved public URL from the release record. Public verification is pending
until that record supplies a URL and deployment ID. Have a dedicated fan account
ready and warm the app before presenting; free Render instances may cold-start.
Keep the service in one instance and use deterministic fallback unless live provider
checks have passed. Never show environment files, keys, or account passwords.

| Time | Action and expected evidence |
| --- | --- |
| 0:00–0:40 | Open the fixture without signing in. Show score, overs, recent deliveries, batters, bowlers, and the live connection label. Wait for at least one delivery; statistics and ball cursor advance together. Explain the fictional, deterministic fixture. |
| 0:40–1:15 | Enable DevTools Offline. The label changes to offline and the last received score stays visible. Restore connectivity. Wait for live status and recovered score; no repeated deliveries appear. |
| 1:15–2:00 | Sign in as the dedicated fan. Choose an open next-over run bucket; show the locked selection. Explain extras count and a correct choice earns one point. Return after that over finishes to show settled history and leaderboard. A test account with an existing choice can wait for the next open over. |
| 2:00–2:40 | Post a short cricket message. It appears immediately with the authenticated display name. Explain approved-only persistence and the per-user request limit. Reload once to show that the message persists. |
| 2:40–3:30 | Ask “What is the current score?” and “How many runs has Aarav Shah scored in first innings?” Compare with the scorecard and note the loop/delivery marker. Ask “Last 3 completed overs?” Unsupported questions return a bounded response; there is no generated SQL. |
| 3:30–4:20 | Show live commentary and a completed innings summary. Reload to demonstrate persisted text/highlights. Select the corresponding innings scorecard and compare its final totals. |
| 4:20–5:00 | Return to prediction history to show settlement and leaderboard. Show mobile layout and keyboard skip link briefly, then log out. Public match viewing continues and posting/prediction controls require login. |

Arrange to start near an innings boundary, or use a loop with a persisted first-innings
summary. A full T20 innings can exceed five minutes; do not claim a summary will
appear instantly. If preparation is needed, use the existing authorized admin controls
before presenting, without changing public scoring APIs or deleting data.

If live AI is unavailable, demonstrate deterministic commentary and summaries and
say so. If an external outage prevents the public demo, show the local production
build and label it local; do not present it as public release verification.
