import { expect, test } from '@playwright/test';
import type { MatchSnapshot } from '@krikbuzz/shared';
import { applyDelivery, initialMatch } from '../../apps/server/src/engine';

const dot = { runsBat: 0, extras: 0, extraType: 'none', wicket: null } as const;
const first = applyDelivery(initialMatch(), { ...dot, runsBat: 4 });
const second = applyDelivery(first.state, { ...dot, runsBat: 6 });
function snapshot(result = first): MatchSnapshot {
  return { match: result.state, recentDeliveries: [result.delivery], updatedAt: new Date().toISOString() };
}

test.beforeEach(async ({ page }) => {
  for (const name of ['chat', 'commentary', 'summaries']) await page.route(`**/api/matches/demo/${name}`, route => route.fulfill({ json: [] }));
  await page.route('**/api/config', route => route.fulfill({ json: { supabaseUrl: '', supabasePublishableKey: '' } }));
  await page.route('**/api/matches/demo/prediction-window', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, innings: 1, over: 2, open: true } }));
  await page.route('**/api/matches/demo/leaderboard', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, entries: [] } }));
  await page.routeWebSocket('**/ws?**', ws => {
    ws.send(JSON.stringify({ type: 'ready', seq: first.state.seq }));
  });
});

test('renders a readable scorecard with no page overflow', async ({ page }, testInfo) => {
  await page.route('**/api/matches/demo', route => route.fulfill({ json: snapshot() }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Mumbai Mariners vs Chennai Chargers' })).toBeVisible();
  const score = page.getByRole('region', { name: 'Current innings score' });
  await expect(score).toContainText('4/0');
  await expect(page.getByRole('table', { name: 'Batting scorecard' })).toContainText('Aarav Shah');
  await expect(page.getByRole('table', { name: 'Bowling figures' })).toContainText('Ashwin Balan');
  await expect(page.getByRole('button', { name: /CHE/ })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('scorecard.png'), fullPage: true });
});

test('WebSocket delivery advances the displayed score', async ({ page }) => {
  let send: (() => void) | undefined;
  await page.routeWebSocket('**/ws?**', ws => {
    ws.send(JSON.stringify({ type: 'ready', seq: first.state.seq }));
    send = () => ws.send(JSON.stringify({ type: 'ball', seq: second.delivery.seq, delivery: second.delivery }));
  });
  await page.route('**/api/matches/demo', route => route.fulfill({ json: snapshot() }));
  await page.goto('/');
  const score = page.getByRole('region', { name: 'Current innings score' });
  await expect(score).toContainText('4/0');
  await expect.poll(() => Boolean(send)).toBe(true);
  send!();
  await expect(score).toContainText('10/0', { timeout: 8000 });
});

test('initial failure offers retry and recovers', async ({ page }) => {
  let available = false;
  await page.route('**/api/matches/demo', route => route.fulfill(available
    ? { json: snapshot() } : { status: 503, json: { message: 'Unavailable' } }));
  await page.goto('/');
  await expect(page.locator('.error-banner')).toContainText('Match unavailable');
  available = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('4/0');
  await expect(page.locator('.error-banner')).toHaveCount(0);
});

test('failed updates keep the last score visible and retry resumes updates', async ({ page }) => {
  let failed = false;
  let recovered = false;
  await page.route('**/api/matches/demo', route => route.fulfill(!failed || recovered
    ? { json: snapshot(recovered ? second : first) }
    : { status: 503, json: { message: 'Unavailable' } }));
  await page.goto('/');
  const score = page.getByRole('region', { name: 'Current innings score' });
  await expect(score).toContainText('4/0');
  await expect(page.getByLabel('Score connection')).toHaveText('Live score connection');
  failed = true;
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.locator('.error-banner')).toContainText('Score updates paused', { timeout: 8000 });
  await expect(page.getByLabel('Score connection')).toContainText('Offline');
  await expect(score).toContainText('4/0');
  recovered = true;
  await page.routeWebSocket('**/ws?**', ws => {
    expect(new URL(ws.url()).searchParams.get('since')).toBe(String(first.state.seq));
    ws.send(JSON.stringify({ type: 'ball', seq: second.delivery.seq, delivery: second.delivery }));
    ws.send(JSON.stringify({ type: 'ready', seq: second.state.seq }));
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(score).toContainText('10/0');
});

test('innings selection preserves the live score and can return to current innings', async ({ page }) => {
  const data = snapshot();
  data.match.innings = 2;
  data.match.target = 5;
  await page.route('**/api/matches/demo', route => route.fulfill({ json: data }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /CHE/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('table', { name: 'Batting scorecard' })).toContainText('Aditya Raman');
  await page.getByRole('button', { name: /MUM/ }).click();
  await expect(page.getByRole('table', { name: 'Batting scorecard' })).toContainText('Aarav Shah');
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('Chennai Chargers batting');
  await page.getByRole('button', { name: 'Current', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Batting scorecard' })).toContainText('Aditya Raman');
});

test('loading state and keyboard skip link are available', async ({ page }) => {
  await page.route('**/api/matches/demo', async route => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await route.fulfill({ json: snapshot() });
  });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Loading match' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to match' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#match$/);
  await expect(page.getByRole('region', { name: 'Current innings score' })).toBeVisible();
});

test('three-digit scores fit a narrow phone', async ({ page }) => {
  const data = snapshot();
  data.match.scorecards[0].runs = 187;
  data.match.scorecards[0].wickets = 4;
  data.match.scorecards[0].legalBalls = 104;
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route('**/api/matches/demo', route => route.fulfill({ json: data }));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('187/4');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
