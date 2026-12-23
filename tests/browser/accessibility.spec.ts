import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';

const first = applyDelivery(initialMatch(), { runsBat: 4, extras: 0, extraType: 'none', wicket: null });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({ json: { supabaseUrl: '', supabasePublishableKey: '' } }));
  await page.route('**/api/matches/demo', route => route.fulfill({ json: { match: first.state, recentDeliveries: [first.delivery], updatedAt: '' } }));
  await page.route('**/api/matches/demo/prediction-window', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, innings: 1, over: 2, open: true } }));
  await page.route('**/api/matches/demo/leaderboard', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, entries: [] } }));
  await page.route('**/api/matches/demo/chat', route => route.fulfill({ json: Array.from({ length: 20 }, (_, i) => ({ id: String(i + 1), name: 'A fan', text: 'A fine opening spell' })) }));
  for (const name of ['commentary', 'summaries']) await page.route(`**/api/matches/demo/${name}`, route => route.fulfill({ json: [] }));
  await page.routeWebSocket('**/ws?**', ws => ws.send(JSON.stringify({ type: 'ready', seq: 1 })));
});

for (const width of [320, 390, 768, 1440]) test(`layout and axe scan at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/');
  await expect(page.getByLabel('Score connection')).toHaveText('Live score connection');
  await expect(page.getByLabel('Chat feed').locator('li')).toHaveCount(20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const scan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  await testInfo.attach('axe-results', { body: JSON.stringify(scan.violations, null, 2), contentType: 'application/json' });
  expect(scan.violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath(`layout-${width}.png`), fullPage: true });
});

test('keyboard skip target, feed scrolling, reduced motion, and 200 percent zoom reflow', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  const feed = page.getByLabel('Chat feed');
  await feed.focus();
  await expect(feed).toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => feed.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  // A 1440px desktop at 200% browser zoom has a 720 CSS pixel layout viewport.
  // Text-only zoom is checked as well; physical browser/AT testing is recorded separately.
  await page.setViewportSize({ width: 720, height: 500 });
  await page.addStyleTag({ content: 'html { font-size: 200%; }' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.getByRole('button', { name: 'What is the current score?', exact: true }).evaluate(element => getComputedStyle(element).transitionDuration)).toBe('0s');
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('zoom-reflow.png'), fullPage: true });
});

test('unavailable leaderboard is distinct from empty and does not disable predictions', async ({ page }) => {
  let failed = true;
  await page.route('**/api/matches/demo/leaderboard', route => route.fulfill(failed ? { status: 503, json: {} } : { json: { matchId: 'demo', loopId: 1, entries: [] } }));
  await page.goto('/');
  const board = page.getByRole('region', { name: 'Leaderboard', exact: true });
  await expect(board).toContainText('Leaderboard unavailable');
  await expect(board).not.toContainText('No predictions yet');
  await expect(page.getByRole('region', { name: 'Next over predictions' })).toContainText('Open until its first delivery');
  failed = false;
  await board.getByRole('button', { name: 'Retry leaderboard' }).click();
  await expect(board).toContainText('No predictions yet');
});

test('loading states remain distinct from closed or empty results with reduced motion', async ({ page }) => {
  let releaseSnapshot!: () => void;
  let releaseResources!: () => void;
  const snapshotGate = new Promise<void>(resolve => { releaseSnapshot = resolve; });
  const resourcesGate = new Promise<void>(resolve => { releaseResources = resolve; });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/matches/demo', async route => {
    await snapshotGate;
    await route.fulfill({ json: { match: first.state, recentDeliveries: [first.delivery], updatedAt: '' } });
  });
  for (const name of ['leaderboard', 'prediction-window', 'summaries']) await page.route(`**/api/matches/demo/${name}`, async route => {
    await resourcesGate;
    await route.fulfill({ json: name === 'leaderboard' ? { matchId: 'demo', loopId: 1, entries: [] } : name === 'summaries' ? [] : { matchId: 'demo', loopId: 1, innings: 1, over: 2, open: false } });
  });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Loading match' })).toBeVisible();
  expect(await page.locator('.loading-stumps i').first().evaluate(element => getComputedStyle(element).animationName)).toBe('none');
  releaseSnapshot();
  await expect(page.getByRole('region', { name: 'Leaderboard', exact: true })).toContainText('Loading leaderboard…');
  await expect(page.getByRole('region', { name: 'Next over predictions' })).toContainText('Loading prediction window…');
  await expect(page.getByRole('region', { name: 'Innings summaries' })).toContainText('Loading summaries…');
  await expect(page.getByRole('region', { name: 'Match chat' })).toContainText('A fine opening spell');
  releaseResources();
  await expect(page.getByRole('region', { name: 'Leaderboard', exact: true })).toContainText('No predictions yet');
  await expect(page.getByRole('region', { name: 'Next over predictions' })).toContainText('Predictions closed');
  await expect(page.getByRole('region', { name: 'Innings summaries' })).toContainText('The first summary arrives');
});
