import { expect, test } from '@playwright/test';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';
const first = applyDelivery(initialMatch(), { runsBat: 4, extras: 0, extraType: 'none', wicket: null });
const second = applyDelivery(first.state, { runsBat: 6, extras: 0, extraType: 'none', wicket: null });
test('installed shell reloads offline with an atomic saved cursor, then replays without a snapshot', async ({ page, context }) => {
  let snapshots = 0;
  let connections = 0;
  await page.route('**/api/config', r => r.fulfill({ json: { supabaseUrl: '', supabasePublishableKey: '' } }));
  await page.route('**/api/matches/demo', r => { snapshots++; return r.fulfill({ json: { match: first.state, recentDeliveries: [first.delivery], updatedAt: new Date().toISOString() } }); });
  for (const name of ['chat', 'commentary', 'summaries']) await page.route(`**/api/matches/demo/${name}`, r => r.fulfill({ json: [] }));
  await page.route('**/api/matches/demo/leaderboard', r => r.fulfill({ json: { matchId: 'demo', loopId: 1, entries: [] } }));
  await page.route('**/api/matches/demo/prediction-window', r => r.fulfill({ json: { matchId: 'demo', loopId: 1, innings: 1, over: 2, open: true } }));
  await page.routeWebSocket('**/ws?**', ws => {
    connections++;
    expect(new URL(ws.url()).searchParams.get('since')).toBe('1');
    if (connections > 1) {
      ws.send(JSON.stringify({ type: 'ball', seq: 2, delivery: second.delivery }));
      ws.send(JSON.stringify({ type: 'ball', seq: 2, delivery: second.delivery })); // duplicate is harmless
    }
    ws.send(JSON.stringify({ type: 'ready', seq: connections > 1 ? 2 : 1 }));
  });
  await page.goto('/');
  await expect(page.getByLabel('Score connection')).toHaveText('Live score connection');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })); });
  const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
  expect(manifest.display).toBe('standalone'); expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(['192x192','512x512']);
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(r => r.url)))).flat());
  expect(cached.some(url => url.includes('/api/'))).toBe(false);
  expect(cached.some(url => url.includes('/index.html'))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('4/0');
  await expect(page.getByText(/Saved scorecard · Last received/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '0–5 runs', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole('region', { name: 'Current innings score' })).toContainText('10/0');
  expect(snapshots).toBe(1);
  // With no saved data an installed shell still explains the empty offline state.
  await page.evaluate(async () => { await new Promise<void>((resolve, reject) => { const r = indexedDB.open('krikbuzz-public',1); r.onsuccess = () => { const tx = r.result.transaction('scorecard','readwrite'); tx.objectStore('scorecard').clear(); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }; }); });
  await context.setOffline(true); await page.reload();
  await expect(page.getByText(/no saved scorecard is available/)).toBeVisible();
});

test('a new service worker waits for the explicit update/reload gesture', async ({ page }) => {
  const { readFile,writeFile } = await import('node:fs/promises');
  const workerPath='apps/web/dist/sw.js';
  const original=await readFile(workerPath,'utf8');
  await page.route('**/api/config',r=>r.fulfill({json:{supabaseUrl:'',supabasePublishableKey:''}}));
  await page.route('**/api/matches/demo',r=>r.fulfill({json:{match:first.state,recentDeliveries:[first.delivery],updatedAt:new Date().toISOString()}}));
  for (const name of ['chat','commentary','summaries']) await page.route(`**/api/matches/demo/${name}`,r=>r.fulfill({json:[]}));
  await page.route('**/api/matches/demo/leaderboard',r=>r.fulfill({json:{matchId:'demo',loopId:1,entries:[]}}));
  await page.route('**/api/matches/demo/prediction-window',r=>r.fulfill({json:{matchId:'demo',loopId:1,innings:1,over:2,open:true}}));
  await page.routeWebSocket('**/ws?**',ws=>ws.send(JSON.stringify({type:'ready',seq:1})));
  await page.goto('/');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}));});
  const before=await page.evaluate(()=>performance.timeOrigin);
  try {
    await writeFile(workerPath,`${original}\n// Acceptance test update ${Date.now()}\n`);
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;await r.update();});
    const reload=page.getByRole('button',{name:'Update and reload'});
    await expect(reload).toBeVisible();
    expect(await page.evaluate(()=>performance.timeOrigin)).toBe(before);
    await Promise.all([page.waitForEvent('load'),reload.click()]);
    expect(await page.evaluate(()=>performance.timeOrigin)).not.toBe(before);
    await expect(page.getByRole('region',{name:'Current innings score'})).toContainText('4/0');
  } finally {await writeFile(workerPath,original);}
});
