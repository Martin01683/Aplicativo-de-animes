interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/** Keeps the last answers for a while, and loads each one only once for everyone who asks at the same time. */
export class CoalescedTtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(ttlMs: number, maxEntries = 60) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    // Refresh recency order for LRU eviction
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, ttlOverrideMs?: number): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      value,
      expiresAt: Date.now() + (ttlOverrideMs ?? this.ttlMs),
    });
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<T>,
    options: {
      useCache: boolean;
      forceRefresh?: boolean;
      shouldCache?: (value: T) => boolean;
    }
  ): Promise<T> {
    if (options.useCache && !options.forceRefresh) {
      const cached = this.get(key);
      if (cached !== undefined) return cached;
      const pending = this.inFlight.get(key);
      if (pending) return pending;
    }

    const promise = loader();
    if (options.useCache && !options.forceRefresh) {
      this.inFlight.set(key, promise);
    }
    try {
      const value = await promise;
      const canStore = options.shouldCache ? options.shouldCache(value) : value !== null && value !== undefined;
      if (options.useCache && canStore) {
        this.set(key, value);
      }
      return value;
    } finally {
      if (this.inFlight.get(key) === promise) {
        this.inFlight.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}
