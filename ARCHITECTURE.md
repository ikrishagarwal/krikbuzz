# Architecture

One Fastify process serves the React app, REST API and WebSocket from a single origin. Supabase provides Auth and Postgres.

## Diagram

```mermaid
flowchart LR
  UI["React PWA"]
  SW["Service worker / IndexedDB"]
  subgraph Server["Fastify on Render"]
    API["REST API"]
    WS["WebSocket hub"]
    SIM["Simulator"]
    ENG["Scoring engine"]
    Q["Commentary and summary queue"]
    PW["Push worker"]
  end
  AUTH["Supabase Auth"]
  DB[("Supabase Postgres")]
  LLM["Gemini, then Groq"]
  PUSH["Browser push services"]

  UI -->|REST| API
  WS -->|balls and replay| UI
  UI <--> SW
  UI -->|session refresh| AUTH
  API -->|signup, login, verify| AUTH
  API --> DB
  SIM --> ENG
  API -->|admin simulate| ENG
  ENG -->|one transaction| DB
  ENG -->|after commit| WS
  ENG -->|after commit| Q
  WS -->|history| DB
  Q --> DB
  Q -->|summaries| LLM
  API -->|Ask, moderation| LLM
  DB -->|wicket jobs| PW
  PW --> PUSH
  PUSH --> SW
```

## Data model

| Table                  | Key                                           | Holds                                                            |
| ---------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| `profiles`             | `user_id` → `auth.users`                      | Name, role (`fan`/`admin`, not user-editable)                    |
| `matches`              | `id`                                          | Teams, state JSON, status, `loop_id`, last `seq`, next ball time |
| `balls`                | `(match_id, seq)`                             | Delivery, score after it, commentary, final innings scorecard    |
| `predictions`          | `(user_id, match_id, loop_id, innings, over)` | Bucket, status, points (0/3/10)                                  |
| `chat_messages`        | `id`; match, user                             | Name, text, time; latest 500 kept                                |
| `innings_summaries`    | `(match_id, loop_id, innings)`                | Highlights and text                                              |
| `push_subscriptions`   | `id`; unique endpoint; match, user            | Browser push keys                                                |
| `push_outbox`          | `(match_id, seq, subscription_id)`            | Pending wicket notifications, retries, expiry                    |
| `commentary_templates` | `(version, outcome)`                          | Legacy, unused                                                   |
| `schema_migrations`    | `name`                                        | Applied migrations                                               |

The leaderboard is computed from `predictions`. All application tables use row-level security. Schema: [supabase/migrations](supabase/migrations).

## Trade-offs

| Decision                                                           | Benefit                                     | Cost                                                                |
| ------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------- |
| Ball and side effects committed in one transaction, then published | Score, points and push jobs stay consistent | Database latency delays scoring                                     |
| `seq` never resets; hub buffers live balls while replaying history | No missed or duplicate balls on reconnect   | Ball history keeps growing                                          |
| Code computes all statistics                                       | The model cannot invent numbers             | Ask supports a limited set of questions                             |
| Template commentary                                                | No quota use or delay                       | Less varied; does not meet the AI commentary requirement            |
| Chat fails closed                                                  | Nothing is posted unmoderated               | No chat during provider outages                                     |
| Single process, no Redis                                           | Simple ordering and rate limits             | Cannot run multiple instances; first thing to break at 100,000 fans |
| Free Render hosting                                                | No cost                                     | Sleep and cold starts can interrupt the live match                  |
