import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import type { MatchSnapshot, StreamEvent } from '@krikbuzz/shared';

async function main() {
  const base = process.env.SMOKE_BASE_URL ?? process.env.LIVE_BASE_URL;
  if (!base) throw new Error('Set SMOKE_BASE_URL or LIVE_BASE_URL to a running production build.');
  const get = async (path: string) => {
    const response: Response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(20000) });
    assert.equal(response.status, 200, `${path} status`); return response;
  };
  const html = await (await get('/')).text();
  assert.match(html, /<div id="root"/);
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(match => match[1]!);
  assert.ok(assets.length >= 2, 'Production JavaScript and CSS assets');
  for (const path of assets) await get(path);
  assert.deepEqual(await (await get('/api/health')).json(), { status: 'ok' });
  await get('/api/ready');
  const manifest = await (await get('/manifest.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  await get('/sw.js');
  const config = await (await get('/api/config')).json();
  assert.deepEqual(Object.keys(config).sort(), ['supabasePublishableKey', 'supabaseUrl']);
  const before = await (await get('/api/matches/demo')).json() as MatchSnapshot;
  assert.equal((await (await get('/api/matches')).json()).matches[0].matchId, 'demo');
  const balls = await (await get(`/api/matches/demo/balls?since=${before.match.seq}`)).json();
  assert.ok(Array.isArray(balls.balls));
  const resources: Record<string, number> = {};
  for (const name of ['chat', 'commentary', 'summaries']) {
    const data: unknown = await (await get(`/api/matches/demo/${name}`)).json();
    assert.ok(Array.isArray(data), `${name} array`); resources[name] = data.length;
  }
  for (const name of ['chat', 'ask', 'predictions', 'simulate']) {
    const response: Response = await fetch(new URL(`/api/matches/demo/${name}`, base), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 401, `${name} requires authentication`);
  }
  async function receive(since: number) {
    const url = new URL('/ws', base); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = new URLSearchParams({ matchId: 'demo', since: String(since) }).toString();
    const socket = new WebSocket(url);
    return new Promise<number>((resolve, reject) => {
      let cursor = since;
      let ready = false;
      const timer = setTimeout(() => fail(new Error('WebSocket did not advance')), 20000);
      function fail(error: Error) { clearTimeout(timer); socket.terminate(); reject(error); }
      socket.on('error', () => fail(new Error('WebSocket connection failed')));
      socket.on('close', () => { if (!ready) fail(new Error('WebSocket closed before readiness')); });
      socket.on('message', raw => {
        try {
          const event = JSON.parse(String(raw)) as StreamEvent;
          assert.notEqual(event.type, 'resync_required');
          if (event.type === 'ready') { assert.equal(event.seq, cursor); ready = true; }
          if (event.type === 'ball') {
            assert.equal(event.seq, event.delivery.seq); assert.equal(event.delivery.seq, cursor + 1); cursor++;
            if (ready) { clearTimeout(timer); socket.close(); resolve(cursor); }
          }
        } catch { fail(new Error('WebSocket ordering or readiness failed')); }
      });
    });
  }
  const cursor = await receive(before.match.seq);
  const recovered = await receive(cursor);
  const after = await (await get('/api/matches/demo')).json() as MatchSnapshot;
  assert.ok(after.match.seq >= recovered && recovered > cursor);
  console.info(JSON.stringify({ result: 'PASS', staticAssets: assets.length, health: true, ready: true,
    advancingSnapshot: true, orderedWebSocket: true, reconnect: true, protectedWrites: '401', resources,
    authenticatedJourney: 'separate opt-in test:live required' }));
}
main().catch(error => { console.error(error instanceof Error && !/https?:|Bearer|password/i.test(error.message) ? error.message : 'Production smoke failed.'); process.exitCode = 1; });
