import { expect, test } from '@playwright/test';

// Explicit opt-in: this posts chat and a prediction using the supplied test account.
// No interception, simulated server responses, or admin scoring actions.
test('public scoring, login, reconnect, predict/settle, chat, grounded Ask, persisted summary, logout', async ({ page, context, request }) => {
  for (const path of ['/api/health', '/api/ready']) expect((await request.get(path)).ok()).toBe(true);
  await page.goto('/');
  await expect(page.getByLabel('Score connection')).toHaveText('Live score connection');
  const initial = await (await request.get('/api/matches/demo')).json();
  await expect.poll(async () => (await (await request.get('/api/matches/demo')).json()).match.seq, { timeout: 45000 }).toBeGreaterThan(initial.match.seq);
  await page.getByLabel('Email', { exact: true }).fill(process.env.LIVE_TEST_EMAIL!);
  await page.getByLabel('Password', { exact: true }).fill(process.env.LIVE_TEST_PASSWORD!);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
  const score = page.getByRole('region', { name: 'Current innings score' });
  const lastScore = await score.innerText();
  await context.setOffline(true);
  await expect(page.getByLabel('Score connection')).toContainText('Offline');
  await expect(score).toHaveText(lastScore);
  await context.setOffline(false);
  await expect(page.getByLabel('Score connection')).toHaveText('Live score connection', { timeout: 45000 });
  const predictions = page.getByRole('region', { name: 'Next over predictions' });
  await expect(predictions.getByRole('button', { name: '0–5 runs', exact: true })).toBeEnabled({ timeout: 360000 });
  await predictions.getByRole('button', { name: '0–5 runs', exact: true }).click();
  await expect(predictions).toContainText('Your choice is locked');
  await expect(predictions.locator('.prediction-history')).toContainText(/\d points?/, { timeout: 90000 });
  const message = `Release smoke ${Date.now()}`;
  await page.getByLabel('Your message').fill(message);
  await page.getByRole('button', { name: 'Post message', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Match chat' })).toContainText(message);
  await page.getByLabel('Your question').fill('What is the current score?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.scorebook-answer')).toContainText(/Innings [12]: \d+\/\d+ in/);
  await expect(page.locator('.scorebook-answer')).toContainText(/Loop \d+ · Delivery \d+/);
  await expect(page.getByRole('region', { name: 'Live commentary' }).locator('li').first()).toBeVisible({ timeout: 45000 });
  await expect(page.getByRole('region', { name: 'Innings summaries' }).locator('article').first()).toBeVisible({ timeout: 360000 });
  const summaries = await (await request.get('/api/matches/demo/summaries')).json();
  expect(summaries.length).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Innings summaries' })).toContainText(summaries[0].text);
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('button', { name: 'Log in', exact: true })).toBeVisible();
});
