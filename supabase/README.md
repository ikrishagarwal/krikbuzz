# Local Supabase

See [the repository setup guide](../README.md#day-2-local-authentication).

`config.jsonc` starts full local Supabase with email/password signup and no local
email confirmation. CLI migrations and seeding are disabled deliberately:
`npm run db:migrate` owns all application migration history and serialization.

Stop the PostgreSQL-only Compose service before starting this stack; both use
port 54322. Never delete either database volume to resolve a port conflict.
Do not apply `scripts/local-auth.sql` to full Supabase.

Keep generated CLI state and credentials out of version control. No service-role
key is needed by the application. Only the URL and public publishable key are
returned by `/api/config`; the backend connects to Postgres directly.
