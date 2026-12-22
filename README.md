# Krikbuzz Live

A deterministic cricket demo. React, Vite, TypeScript, Fastify, and Supabase Postgres share one public domain.

## Development

Use Node.js 24 (`nvm use`), then `npm ci` and `npm run dev`.
The frontend runs at http://localhost:5173 and proxies `/api` to port 3000.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

## Deployment

`render.yaml` defines a single free web service in Singapore. The final Day 1
setup requires a Supabase database and its server-only `DATABASE_URL`.
Never commit credentials or put them in frontend environment variables.

The planning documents in `docs/` are intentionally ignored.
