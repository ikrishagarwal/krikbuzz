# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Cricket fans and demo visitors arriving at a live match companion — watching ball-by-ball play, tracking the scorecard, making next-over predictions, chatting, and asking questions about the match.
- **Secondary users:** Authenticated admins who can manually simulate deliveries when testing or running demos.

## Product Purpose

Krikbuzz Live is a real-time, deterministic T20 cricket match companion. It pairs a live ball-by-ball scoreboard (2.5-second delivery cadence, automatic match loops) with interactive fan participation: next-over predictions, a loop leaderboard, live AI commentary, innings summaries, moderated match chat, grounded scorebook Q&A (including optional voice input), and wicket push notifications.

Success means a visitor immediately understands the live match state, can inspect every delivery and scorecard detail effortlessly, and can discover and use every interactive feature without friction — whether everything lives on one cohesive surface or across focused views.

## Positioning

A deterministic, single-domain cricket demo where the shared scoring engine, WebSocket stream, REST cursor recovery, grounded AI Q&A, and prediction settlement all run against one consistent match state — no fabricated scores, no stale-cache drift, and full offline fallback to the last received scorecard.

## Operating Context

- Desktop and mobile browsers (installable PWA with offline scorecard persistence and service-worker update prompts).
- Public viewing requires no login; signing in unlocks next-over predictions, match chat, scorebook Q&A, and wicket push notifications.
- Existing backend REST (`/api/matches/demo`, `/api/matches/demo/predictions`, `/api/matches/demo/chat`, `/api/matches/demo/ask`, `/api/auth/*`, `/api/push/*`), WebSocket (`/ws?matchId=demo&since=<seq>`), and Supabase Auth contracts are fixed.

## Capabilities and Constraints

- **All current features must remain visible and accessible in the redesigned frontend:**
  1. Live match header, fixture info, connection status (`connecting`, `live`, `reconnecting`, `offline`), error/retry, and offline saved-scorecard banner.
  2. Current innings score, match equation/result, key metrics (run rate, target/format, extras, overs left), innings switcher, recent deliveries timeline, batting scorecard, and bowling figures.
  3. Next-over predictions (run buckets, lock state, loop prediction history) and Top-10 loop leaderboard.
  4. Match conversation: live commentary feed, moderated match chat (with draft persistence), grounded "Ask the scorebook" Q&A (with suggestion chips, draft persistence, and optional `VoiceAsk` speech-to-text), and AI innings summaries.
  5. Account authentication (log in, sign up, profile status, log out).
  6. Wicket push notifications toggle and PWA update banner (`bonusEnabled` flag).
  7. Admin delivery simulation panel (visible to `admin` role).
- **Hard constraints:**
  - Keep existing backend API, WebSocket, and auth contracts unchanged.
  - Rethink navigation, information architecture, layout, and component structure freely from the ground up.
  - Preserve `@krikbuzz/shared` types and deterministic reducer (`useMatch.ts` / `applyStreamDelivery`).

## Brand Commitments

- **Name:** Krikbuzz Live
- **Fixture & Teams:** Fictional T20 fixture — *Mumbai Mariners* vs *Chennai Chargers*.
- **Tone:** Crisp, knowledgeable, grounded in real match data; never fabricates scores or stats.

## Evidence on Hand

- Live match state, ball-by-ball deliveries, batting/bowling scorecards, commentary, summaries, chat, predictions, and leaderboard are all served from the live backend (`apps/server`) and shared engine (`packages/shared`).
- Existing Playwright + `@axe-core/playwright` browser test suite in `tests/`.

## Product Principles

1. **Every feature visible, nothing buried:** All match, prediction, conversation, account, notification, and admin capabilities remain clearly discoverable.
2. **Live truth first:** Connection state, staleness/offline warnings, and ball-by-ball updates must be unmistakable and trustworthy.
3. **Participation without friction:** Public viewing works immediately; gated actions clearly explain what signing in unlocks.
4. **Resilient across viewports and connectivity:** Works cleanly on mobile second-screen, desktop, and offline states.

## Accessibility & Inclusion

- Semantic HTML landmarks, live regions (`aria-live="polite"`, `role="status"`, `role="alert"`), keyboard navigation, skip link, and `axe-core` compliance tested in Playwright.
