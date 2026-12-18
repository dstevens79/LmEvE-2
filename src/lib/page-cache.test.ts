import { describe, expect, it, vi } from 'vitest';
import { createPageCache } from './page-cache';

describe('synced page cache', () => {
  it('shares concurrent reads and empty results, with explicit refresh and expiry', async () => {
    vi.useFakeTimers();
    try {
      const cache = createPageCache();
      const load = vi.fn(async () => []);
      await Promise.all([cache.read('jobs', load), cache.read('jobs', load)]);
      await cache.read('jobs', load);
      expect(load).toHaveBeenCalledTimes(1);
      await cache.read('jobs', load, true);
      vi.advanceTimersByTime(15001);
      await cache.read('jobs', load);
      expect(load).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });
  it('isolates identities and invalidates on sync', async () => {
    const first = createPageCache(), second = createPageCache();
    await first.read('wallets', async () => 1);
    expect(await second.read('wallets', async () => 2)).toBe(2);
    first.clear();
    expect(await first.read('wallets', async () => 3)).toBe(3);
  });
  it('retries after errors and keeps a late result from replacing synced data', async () => {
    const cache = createPageCache();
    await expect(cache.read('a', async () => {throw new Error('offline')})).rejects.toThrow('offline');
    let finish!: (n: number) => void;
    const slow = cache.read('a', () => new Promise<number>(resolve => {finish = resolve}));
    await Promise.resolve();
    cache.clear();
    await cache.read('a', async () => 9);
    finish(2);
    expect(await slow).toBe(9);
  });
});
