// Monotonic timings; no credentials, user input or subscription endpoints.
export const metrics = { deliveryIntervalMs: 0, deliveryMaxIntervalMs: 0, deliveryDelays: 0, deliveryFailures: 0, publicationDelayMs: 0, replayRecoveryMs: 0, disconnectedClients: 0, ackSamples: 0, ackMaxMs: 0, ackOverOneSecond: 0 };
const commits = new Map<number, number>();
const acknowledgements = new WeakMap<object, number>();
export function beforeCommit(seq: number) { commits.set(seq, performance.now()); if (commits.size > 1000) commits.delete(commits.keys().next().value!); }
export function publication(seq: number) { metrics.publicationDelayMs = performance.now() - (commits.get(seq) ?? performance.now()); }
export function acknowledge(client: object, seq: number) {
  if (seq <= (acknowledgements.get(client) ?? -1)) return;
  acknowledgements.set(client, seq);
  const start = commits.get(seq); if (start === undefined) return;
  const elapsed = performance.now() - start; metrics.ackSamples++; metrics.ackMaxMs = Math.max(metrics.ackMaxMs, elapsed);
  if (elapsed >= 1000) metrics.ackOverOneSecond++;
}
