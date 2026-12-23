import { defineConfig, devices } from '@playwright/test';

if (!process.env.LIVE_BASE_URL || !process.env.LIVE_TEST_EMAIL || !process.env.LIVE_TEST_PASSWORD) {
  throw new Error('Set LIVE_BASE_URL, LIVE_TEST_EMAIL, and LIVE_TEST_PASSWORD for the opt-in hosted journey.');
}
export default defineConfig({
  testDir: './tests/live', outputDir: './test-results/live', timeout: 720000, workers: 1, retries: 0, reporter: 'list',
  expect: { timeout: 15000 },
  use: { baseURL: process.env.LIVE_BASE_URL, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'live-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'live-mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
});
