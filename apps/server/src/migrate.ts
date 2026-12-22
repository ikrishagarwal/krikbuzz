import { fileURLToPath } from 'node:url';
import { createPool } from './database.js';
import { migrate } from './migrations.js';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before running migrations');
const pool = createPool(process.env.DATABASE_URL);
try {
  await migrate(pool, fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url)));
  console.log('Database migrations applied.');
} finally { await pool.end(); }
