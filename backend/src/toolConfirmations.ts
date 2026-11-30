import { randomUUID } from 'node:crypto';

type Pending = { userId: string; resolve: (approved: boolean) => void; timer: ReturnType<typeof setTimeout> };
const pending = new Map<string, Pending>();

/** Wait for an explicit decision. Disconnect/timeout always resolves as denied. */
export function waitForToolConfirmation(userId: string, signal: AbortSignal | undefined, ask: (id: string) => void): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  const id = randomUUID();
  return new Promise((resolve) => {
    const finish = (approved: boolean) => {
      const item = pending.get(id);
      if (!item) return;
      clearTimeout(item.timer);
      pending.delete(id);
      signal?.removeEventListener('abort', onAbort);
      resolve(approved);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(false), 120_000);
    pending.set(id, { userId, resolve: finish, timer });
    signal?.addEventListener('abort', onAbort, { once: true });
    ask(id);
  });
}

export function decideToolConfirmation(id: string, userId: string, approved: boolean): boolean {
  const item = pending.get(id);
  if (!item || item.userId !== userId) return false;
  item.resolve(approved);
  return true;
}
