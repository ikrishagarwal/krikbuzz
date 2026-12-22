import type { Delivery } from '@krikbuzz/shared';

export function startSimulator(
  tick: () => Promise<Delivery | null>,
  onError: (error: unknown) => void,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let pending = Promise.resolve();
  function schedule() {
    timer = setTimeout(() => {
      pending = tick().then(() => undefined).catch(onError).finally(() => {
        if (!stopped) schedule();
      });
    }, 250);
    timer.unref();
  }
  schedule();
  return async () => { stopped = true; clearTimeout(timer); await pending; };
}
