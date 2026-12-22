import pg from 'pg';

export function createPool(connectionString: string, sslMode = process.env.DATABASE_SSL ?? 'require') {
  if (!['require', 'disable'].includes(sslMode)) throw new Error('DATABASE_SSL must be require or disable');
  return new pg.Pool({
    connectionString,
    ssl: sslMode === 'disable' ? false : { rejectUnauthorized: true },
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 5000,
  });
}
