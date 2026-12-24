import { WebSocket } from 'ws';
import type { StreamEvent } from '@krikbuzz/shared';

async function main() {
  if (!process.env.LIVE_BASE_URL) throw new Error('Set LIVE_BASE_URL for this read-only hosted check.');
  const base = new URL(process.env.LIVE_BASE_URL);
  const probe = process.env.ACK_PROBE === 'true';
  const probeBefore = probe ? await fetch(new URL('/api/diagnostics/realtime', base)).then(r => { if (!r.ok) throw new Error('Enable ACK_PROBE_ENABLED on the server for acknowledgement checks.'); return r.json(); }) : null;
  const response = await fetch(new URL('/api/matches/demo', base), { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Hosted snapshot unavailable.');
  const snapshot = await response.json() as { match: { seq: number } };
  const baseline = snapshot.match.seq;
  const target = baseline + 30;
  const seen = Array.from({ length: 51 }, () => [] as number[]); // Index 50 is the observer.
  const arrivals = new Map<number, Map<number, number>>();
  const clients: WebSocket[] = [];
  let failure = '';
  let completed = false;
  const deadline = Date.now() + 150000;
  const connect = (i: number, since: number) => new Promise<void>((resolve, reject) => {
    const url = new URL('/ws', base); url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = new URLSearchParams({ matchId: 'demo', since: String(since), ...(probe ? { ack: '1' } : {}) }).toString();
    const ws = new WebSocket(url); clients[i] = ws;
    const timer = setTimeout(() => { reject(new Error('Hosted socket readiness timed out.')); ws.terminate(); }, 20000);
    ws.on('error', () => { failure = 'Hosted socket failed.'; clearTimeout(timer); reject(new Error(failure)); });
    let replaying = true;
    ws.on('message', raw => {
      try {
        const event = JSON.parse(String(raw)) as StreamEvent;
        if (event.type === 'resync_required') { failure = 'Hosted replay cursor unavailable.'; clearTimeout(timer); reject(new Error(failure)); }
        if (event.type === 'ready') { replaying = false; clearTimeout(timer); resolve(); }
        if (event.type === 'ball' && event.delivery.seq <= target) {
          const seq = event.delivery.seq;
          if (probe && !replaying && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ack', seq }));
          if (seq !== (seen[i]!.at(-1) ?? baseline) + 1) failure = 'Hosted delivery gap, duplicate, or ordering error.';
          seen[i]!.push(seq);
          if (!replaying) { const group = arrivals.get(seq) ?? new Map<number, number>(); group.set(i, performance.now()); arrivals.set(seq, group); }
        }
      } catch { failure = 'Invalid hosted stream event.'; }
    });
    ws.on('close', () => { clearTimeout(timer); if (!completed && !plannedClosures.has(ws)) { failure = 'Unexpected hosted disconnection.'; reject(new Error(failure)); } });
  });
  const plannedClosures = new Set<WebSocket>();
  try {
    await Promise.all(seen.map((_, i) => connect(i, baseline)));
    let disconnected = false;
    let recovered = false;
    while (!seen.every(events => events.at(-1) === target)) {
      if (failure) throw new Error(failure);
      if (Date.now() > deadline) throw new Error('Hosted check timed out before 30 deliveries.');
      const observer = seen[50]!.at(-1) ?? baseline;
      if (!disconnected && observer >= baseline + 10) {
        disconnected = true;
        await Promise.all(clients.slice(0, 10).map(ws => new Promise<void>(resolve => { plannedClosures.add(ws); ws.once('close', () => resolve()); ws.close(); })));
      }
      if (disconnected && !recovered && observer >= baseline + 15) {
        await Promise.all(seen.slice(0, 10).map((events, i) => connect(i, events.at(-1) ?? baseline)));
        recovered = true;
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    if (failure || !recovered || seen.some(events => events.length !== 30)) throw new Error(failure || 'Hosted recovery was incomplete.');
    const spreads = [...arrivals.values()].filter(group => group.has(50) && group.size > 1).map(group => Math.max(...group.values()) - Math.min(...group.values())).sort((a, b) => a - b);
    if (!spreads.length) throw new Error('No live arrival-spread samples recorded.');
    if (probe) {
      const after = await fetch(new URL('/api/diagnostics/realtime', base)).then(r => r.json());
      if (after.ackSamples <= probeBefore.ackSamples || after.ackOverOneSecond !== probeBefore.ackOverOneSecond) throw new Error('Active-client acknowledgement bound failed or has no samples.');
      const observerTimes = [...arrivals.entries()].sort((a,b) => a[0]-b[0]).map(([, group]) => group.get(50)).filter((t): t is number => t !== undefined);
    const cadence = observerTimes.slice(1).map((time,i) => time-observerTimes[i]!);
    console.info(JSON.stringify({ metric: 'server monotonic before-commit to active-client acknowledgement conservative round-trip bound; excludes replay', samples: after.ackSamples - probeBefore.ackSamples, maxMs: after.ackMaxMs, allUnderOneSecond: true }));
    }
    const observerTimes = [...arrivals.entries()].sort((a,b) => a[0]-b[0]).map(([, group]) => group.get(50)).filter((t): t is number => t !== undefined);
    const cadence = observerTimes.slice(1).map((time,i) => time-observerTimes[i]!);
    console.info(JSON.stringify({ metric: 'hosted observer-and-client arrival spread; excludes replay; NOT database commit latency', clients: 50, observer: 1,
      deliveries: 30, recoveredClients: 10, cadence: { samples: cadence.length, minMs: Math.min(...cadence), maxMs: Math.max(...cadence), delayedIntervals: cadence.filter(ms => ms > 3000).length }, samples: spreads.length, medianMs: spreads[Math.floor(spreads.length / 2)], p95Ms: spreads[Math.ceil(spreads.length * .95) - 1], maxMs: spreads.at(-1), continuity: 'ordered and duplicate-free' }));
  } finally { completed = true; for (const ws of clients) ws.terminate(); }
}
main().catch(error => { console.error(error instanceof Error && !/https?:|Bearer|password/i.test(error.message) ? error.message : 'Hosted verification failed.'); process.exitCode = 1; });
