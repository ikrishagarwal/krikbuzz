import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['apps/server/test/auth.live.ts'], testTimeout: 30000 } });
