import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node24',
  outDir: 'dist',
  clean: true,
  splitting: false,
  // Shared now exports runtime reducers; bundle them rather than asking plain
  // Node to resolve the workspace's TypeScript sources and .js import specifiers.
  noExternal: ['@krikbuzz/shared'],
});
