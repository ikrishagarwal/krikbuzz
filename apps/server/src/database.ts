import pg from 'pg';

export function createPool(connectionString: string, sslMode = process.env.DATABASE_SSL ?? 'require') {
  if (!['require', 'verify', 'disable'].includes(sslMode)) throw new Error('DATABASE_SSL must be require, verify, or disable');
  const ssl = sslMode === 'disable' ? false : { rejectUnauthorized: sslMode === 'verify' };
  return new pg.Pool({
    connectionString,
    ssl,
    max: 5,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 5000,
  });
}
