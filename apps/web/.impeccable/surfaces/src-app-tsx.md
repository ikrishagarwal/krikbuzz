---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/styles.css","src/Predictions.tsx","src/MatchConversation.tsx","src/Account.tsx","src/Features.tsx","src/Admin.tsx"]
---

# Surface Brief: Krikbuzz Live (`apps/web/src/App.tsx`)

- **Mode:** `operate` (code-led)
- **Target:** `apps/web/src/App.tsx` (with `ProgrammeHeader`, `ScoreBand`, `ScorecardView`, `Predictions`, `MatchConversation`, `AccountView`, `useTheme`, `styles.css`)
- **Audience & Job:** Cricket fans and demo visitors monitoring the live T20 fixture (*Mumbai Mariners vs Chennai Chargers*), inspecting ball-by-ball scorecards, predicting the next over, participating in chat/scorebook Q&A, toggling wicket alerts, and managing account/admin simulation.

## Direction contract

- **THESIS:** Krikbuzz Live is a Matchday Programme workspace where a pinned turf-green rail, live score band, and over-by-over ball strip anchor every interactive feature in one scannable, Day/Night adaptive programme sheet—refusing generic blue-pill sports cards and buried tabs.
- **OWN-WORLD:** Uncoated programme stock (`#f7f5f0`) or floodlight night-slate (`#0f1513`), turf-green header rail (`#13382c`), signal vermilion (`#d93829`) reserved for live status and wickets, crisp 1px hairline rules, and strict `tabular-nums` alignment across every table and score.
- **STORY:** Within one second of landing, the visitor reads the live score, match equation, and active over pips; below, workspace filter tabs let them view all sections at once or focus on Scorecard, Predictions & Leaderboard, Ground Feed & Ask AI, or Account & Alerts.
- **FIRST VIEWPORT:** Full-width turf-green programme rail at top with Day/Night toggle and status; pinned live score band (`runs/wickets`, `overs`, equation, 4 metrics, and 6-pip Active Over Ball Strip); workspace filter bar; and the live Scorecard + Predictions/Commentary below.
- **FORM:** Matchday Programme (assigned index 3, `seed:483441d6a790451d`), code-led build matching `.impeccable/mocks/decision/assigned.html`.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
