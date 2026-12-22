import { expect, test } from '@playwright/test';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';

const user = { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'fan@example.com',
  app_metadata: {}, user_metadata: { name: 'Test fan' }, created_at: '2026-01-01T00:00:00Z' };
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, exp: 2000000000 })).toString('base64url')}.test`;

test('signup confirmation, login, prediction locking, settlement, resource recovery, and logout', async ({ page }) => {
  let settled = false;
  let selected = false;
  let signal: (() => void) | undefined;
  const next = applyDelivery(initialMatch(), { runsBat: 0, extras: 0, extraType: 'none', wicket: null });
  for (const name of ['chat', 'commentary', 'summaries']) await page.route(`**/api/matches/demo/${name}`, route => route.fulfill({ json: [] }));
  await page.route('**/api/config', route => route.fulfill({ json: { supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'sb_publishable_local_test' } }));
  await page.route('**/auth/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/signup')) return route.fulfill({ json: { user, session: null } });
    if (path.endsWith('/token')) return route.fulfill({ json: { access_token: token, refresh_token: 'refresh-local', expires_in: 3600, token_type: 'bearer', user } });
    if (path.endsWith('/user')) return route.fulfill({ json: user });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/me', route => route.fulfill({ json: { userId: user.id, name: 'Test fan', role: 'fan' } }));
  await page.route('**/api/matches/demo', route => route.fulfill({ json: { match: next.state, recentDeliveries: [next.delivery], updatedAt: '' } }));
  await page.route('**/api/matches/demo/prediction-window', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, innings: 1, over: settled ? 3 : 2, open: true } }));
  await page.route('**/api/matches/demo/leaderboard', route => route.fulfill({ json: { matchId: 'demo', loopId: 1, entries: settled ? [{ userId: user.id, name: 'Test fan', points: 1 }] : [] } }));
  const mine = () => selected ? [{ userId: user.id, matchId: 'demo', loopId: 1, innings: 1, over: 2, bucket: '0-5', status: settled ? 'settled' : 'pending', points: settled ? 1 : 0 }] : [];
  await page.route('**/api/matches/demo/predictions/me', route => route.fulfill({ json: mine() }));
  await page.route('**/api/matches/demo/predictions', async route => {
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
    expect(route.request().postDataJSON()).toEqual({ loopId: 1, innings: 1, over: 2, bucket: '0-5' });
    selected = true;
    await route.fulfill({ status: 201, json: mine()[0] });
  });
  await page.routeWebSocket('**/ws?**', ws => {
    ws.send(JSON.stringify({ type: 'ready', seq: next.state.seq }));
    signal = () => ws.send(JSON.stringify({ type: 'leaderboard', loopId: 1, seq: 99 }));
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '0–5 runs', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Display name').fill('Test fan');
  await page.getByLabel('Email', { exact: true }).fill('fan@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.locator('#account-status')).toContainText('Check your email');
  await page.getByRole('button', { name: 'Already registered? Log in' }).click();
  await page.getByLabel('Email', { exact: true }).fill('fan@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Local-password-123');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Account', exact: true })).toContainText('Test fan · fan');
  await page.getByRole('button', { name: '0–5 runs', exact: true }).click();
  await expect(page.getByRole('button', { name: '0–5 runs', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '6–10 runs', exact: true })).toBeDisabled();
  settled = true;
  signal!();
  await expect(page.getByRole('region', { name: 'Leaderboard', exact: true })).toContainText('1 pt');
  await expect(page.getByRole('region', { name: 'Next over predictions' })).toContainText('1 point');
  // A non-ball event's seq must never advance the match cursor.
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('0/0');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Account', exact: true })).toContainText('Test fan · fan');
  await expect(page.getByRole('region', { name: 'Leaderboard', exact: true })).toContainText('1 pt');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '0–5 runs', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
