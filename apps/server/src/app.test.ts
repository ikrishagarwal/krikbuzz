import { expect, test } from 'vitest';
import { createApp } from './app.js';

test('process health is available without database credentials', async () => {
  const app = createApp();
  try {
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'krikbuzz-live' });
  } finally { await app.close(); }
});
