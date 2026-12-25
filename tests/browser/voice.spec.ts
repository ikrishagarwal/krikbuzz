import { expect, test } from '@playwright/test';
import { initialMatch } from '@krikbuzz/shared';
const user = { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'fan@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const token = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: user.id, exp: 2000000000 })).toString('base64url')}.test`;
test('voice controls require a gesture, preserve editable transcript and drafts, and handle denial and cancellation', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    class Recognition {
      onresult?: (event: unknown) => void; onerror?: (event: unknown) => void; onend?: () => void;
      start() { w.recording = this; } stop() { this.onend?.(); } abort() { w.aborted = true; this.onend?.(); }
    }
    w.SpeechRecognition = Recognition;
    w.permissionRequests = 0;
    Object.defineProperty(window, 'Notification', { configurable: true, value: class {
      static permission = 'default';
      static async requestPermission() { w.permissionRequests = Number(w.permissionRequests) + 1; this.permission = 'denied'; return 'denied'; }
    } });
  });
  await page.route('**/api/config', r => r.fulfill({ json: { supabaseUrl: 'http://127.0.0.1:54321', supabasePublishableKey: 'public' } }));
  await page.route('**/api/auth/login', r => r.fulfill({ json: { token, refresh_token: 'refresh' } }));
  await page.route('**/auth/v1/user', r => r.fulfill({ json: user }));
  await page.route('**/api/me', r => r.fulfill({ json: { userId: user.id, name: 'Fan', role: 'fan' } }));
  await page.route('**/api/matches/demo', r => r.fulfill({ json: { match: initialMatch(), recentDeliveries: [], updatedAt: new Date().toISOString() } }));
  for (const name of ['chat','commentary','summaries','predictions/me']) await page.route(`**/api/matches/demo/${name}`, r => r.fulfill({ json: [] }));
  await page.route('**/api/matches/demo/prediction-window', r => r.fulfill({ json: { matchId:'demo',loopId:1,innings:1,over:1,open:true } }));
  await page.route('**/api/matches/demo/leaderboard', r => r.fulfill({ json: { matchId:'demo',loopId:1,entries:[] } }));
  await page.routeWebSocket('**/ws?**', ws => ws.send(JSON.stringify({ type:'ready',seq:0 })));
  let asks = 0;
  await page.route('**/api/matches/demo/ask', r => { asks++; return r.fulfill({ json: { answer:'No batting yet.',text:'No batting yet.',seq:0,loopId:1,innings:1,status:'answered' } }); });
  await page.goto('/');
  await page.getByLabel('Email', { exact:true }).fill(user.email); await page.getByLabel('Password', { exact:true }).fill('Local-password-123'); await page.getByRole('button',{name:'Log in',exact:true}).click();
  await expect(page.getByRole('button',{name:'Enable wicket notifications'})).toBeEnabled();
  expect(await page.evaluate(() => (window as unknown as {permissionRequests:number}).permissionRequests)).toBe(0);
  await page.getByRole('button',{name:'Enable wicket notifications'}).click();
  await expect(page.getByText(/Notifications denied/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as {permissionRequests:number}).permissionRequests)).toBe(1);
  await page.getByRole('button',{name:'Start voice question'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();
  await page.evaluate(() => { (window as unknown as {recording:{onresult:(e:unknown)=>void;onend:()=>void}}).recording.onresult({results:[{isFinal:true,0:{transcript:'Who is the top scorer?'}}]}); });
  await expect(page.getByLabel('Your question')).toHaveValue('Who is the top scorer?'); expect(asks).toBe(0);
  await page.getByRole('button',{name:'Stop recording'}).click();
  await page.getByRole('button',{name:'Start voice question'}).click();
  await page.evaluate(() => (window as unknown as {recording:{onerror:(e:unknown)=>void}}).recording.onerror({error:'not-allowed'}));
  await expect(page.getByText(/Microphone permission denied/)).toBeVisible();
  await page.getByLabel('Your question').fill('Edited question');
  await page.getByRole('button',{name:'Start voice question'}).click();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  expect(await page.evaluate(() => (window as unknown as {aborted:boolean}).aborted)).toBe(true);
  await page.reload(); await expect(page.getByLabel('Your question')).toHaveValue('Edited question');
});

test('unsupported browsers keep typed Ask and explain missing voice and push capabilities', async ({ page }) => {
  await page.addInitScript(() => {
    const browser=window as unknown as Record<string,unknown>;
    for (const key of ['SpeechRecognition','webkitSpeechRecognition','PushManager']) delete browser[key];
  });
  await page.route('**/api/config',r=>r.fulfill({json:{supabaseUrl:'',supabasePublishableKey:''}}));
  await page.route('**/api/matches/demo',r=>r.fulfill({json:{match:initialMatch(),recentDeliveries:[],updatedAt:new Date().toISOString()}}));
  for(const name of ['chat','commentary','summaries'])await page.route(`**/api/matches/demo/${name}`,r=>r.fulfill({json:[]}));
  await page.route('**/api/matches/demo/leaderboard',r=>r.fulfill({json:{matchId:'demo',loopId:1,entries:[]}}));
  await page.route('**/api/matches/demo/prediction-window',r=>r.fulfill({json:{matchId:'demo',loopId:1,innings:1,over:1,open:true}}));
  await page.routeWebSocket('**/ws?**',ws=>ws.send(JSON.stringify({type:'ready',seq:0})));
  await page.goto('/');
  await expect(page.getByText('This browser does not support push notifications.')).toBeVisible();
  await expect(page.getByText(/Voice recognition is not supported by this browser/)).toBeVisible();
  await expect(page.getByLabel('Your question')).toBeVisible();
  await expect(page.getByRole('button',{name:'Start voice question'})).toHaveCount(0);
});
