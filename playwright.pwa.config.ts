import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/pwa', outputDir: './test-results/pwa', fullyParallel: false, reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure', launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  webServer: { command: 'npm exec -w @krikbuzz/web vite -- preview --host 127.0.0.1 --port 4173', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI },
});
