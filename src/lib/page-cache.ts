// Each signed-in provider owns a separate cache. Keys are the fixed set
// of page readers, never item IDs or query strings supplied by a browser.
export function createPageCache(ttlMs = 15000) {
  type Entry = { value: Promise<unknown>; expires: number; pending: boolean };
  const entries = new Map<string, Entry>();
  function read<T>(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
    const hit = entries.get(key);
    if (hit && (hit.pending || (!fresh && hit.expires > Date.now()))) return hit.value as Promise<T>;
    const entry: Entry = { value: Promise.resolve().then(load), pending: true, expires: 0 };
    entries.set(key, entry);
    entry.value = entry.value.then(value => {
      entry.pending = false;
      entry.expires = Date.now() + ttlMs;
      // A sync may replace a slow read while it is still returning.
      const newer = entries.get(key);
      return newer && newer !== entry ? newer.value : value;
    }, error => {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    return entry.value as Promise<T>;
  }
  return { read, clear: () => entries.clear() };
}
