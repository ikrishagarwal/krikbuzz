import { fileURLToPath } from 'node:url';
import { createPool } from './database.js';
import { migrate } from './migrations.js';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running migrations');
const url = new URL(process.env.DATABASE_URL);
console.log(`Connecting to database host ${url.hostname}:${url.port || 5432}`);
if (/^db\.[^.]+\.supabase\.co$/i.test(url.hostname)) {
  console.warn('Direct Supabase database hosts are IPv6-only and unreachable from Render; use the Session pooler host instead.');
}
const pool = createPool(process.env.DATABASE_URL);
try {
  await migrate(pool, fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url)));
  console.log('Database migrations applied.');
} finally { await pool.end(); }
