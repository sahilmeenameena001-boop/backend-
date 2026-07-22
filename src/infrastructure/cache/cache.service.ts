import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { AppConfigService } from '@config/app-config.service';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

/**
 * Caching with a Redis backend and an in-process fallback.
 *
 * Redis is used when `REDIS_URL` is configured. Without it the service keeps working
 * against a bounded in-memory map, so a developer needs no Redis to run the app and a
 * Redis outage degrades performance rather than taking the API down.
 *
 * The fallback is explicitly *not* equivalent: it is per-process, so with multiple
 * replicas each holds its own copy and an invalidation on one does not reach the
 * others. That is acceptable for the settings and analytics data cached here — both
 * are short-TTL and non-authoritative — and is logged loudly at boot so nobody
 * mistakes it for a distributed cache.
 */
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private redis: Redis | undefined;
  private readonly memory = new Map<string, MemoryEntry>();
  private sweeper: NodeJS.Timeout | undefined;

  /** Bounded so a runaway key space cannot exhaust process memory. */
  private static readonly MAX_MEMORY_ENTRIES = 5_000;

  constructor(
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  onModuleInit(): void {
    const url = this.config.redisUrl;

    if (!url) {
      this.logger.warn(
        'REDIS_URL is not set — using an in-process cache. This is not shared between ' +
          'replicas; configure Redis before running more than one instance.',
        { context: 'CacheService' },
      );

      // Expired entries are swept periodically rather than only on read, so keys that
      // are written once and never read again cannot accumulate indefinitely.
      this.sweeper = setInterval(() => this.sweep(), 60_000);
      this.sweeper.unref();

      return;
    }

    this.redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      lazyConnect: false,
      // Without a ceiling, a Redis outage produces an unbounded reconnect storm.
      retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
    });

    this.redis.on('error', (error: Error) => {
      this.logger.error('Redis error', { context: 'CacheService', error: error.message });
    });

    this.redis.on('connect', () => {
      this.logger.info('Redis connected', { context: 'CacheService' });
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweeper) {
      clearInterval(this.sweeper);
    }

    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
    }
  }

  get isDistributed(): boolean {
    return this.redis !== undefined;
  }

  /**
   * Reads a cached value.
   *
   * A cache failure returns a miss rather than throwing: the caller then computes the
   * value from the database, which is slower but correct. A cache must never be able
   * to turn a working request into a failed one.
   */
  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = this.redis ? await this.redis.get(key) : this.readMemory(key);

      return raw === null || raw === undefined ? undefined : (JSON.parse(raw) as T);
    } catch (error) {
      this.logger.warn('Cache read failed, treating as a miss', {
        context: 'CacheService',
        key,
        error: error instanceof Error ? error.message : String(error),
      });

      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlSeconds = 300): Promise<void> {
    try {
      const raw = JSON.stringify(value);

      if (this.redis) {
        await this.redis.set(key, raw, 'EX', ttlSeconds);
        return;
      }

      this.writeMemory(key, raw, ttlSeconds);
    } catch (error) {
      this.logger.warn('Cache write failed', {
        context: 'CacheService',
        key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Read-through helper: returns the cached value, or computes, stores and returns it. */
  async wrap<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
    const cached = await this.get<T>(key);

    if (cached !== undefined) {
      return cached;
    }

    const value = await compute();
    await this.set(key, value, ttlSeconds);

    return value;
  }

  async del(key: string): Promise<void> {
    try {
      if (this.redis) {
        await this.redis.del(key);
        return;
      }

      this.memory.delete(key);
    } catch {
      // Deleting is best-effort; a stale entry expires on its own.
    }
  }

  /**
   * Invalidates every key under a prefix.
   *
   * Uses SCAN rather than KEYS: `KEYS` blocks the Redis event loop for the duration of
   * a full keyspace walk, which on a production instance stalls every other client.
   */
  async delByPrefix(prefix: string): Promise<void> {
    try {
      if (!this.redis) {
        for (const key of [...this.memory.keys()]) {
          if (key.startsWith(prefix)) {
            this.memory.delete(key);
          }
        }

        return;
      }

      let cursor = '0';

      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
        cursor = next;

        if (keys.length > 0) {
          await this.redis.del(...keys);
        }
      } while (cursor !== '0');
    } catch (error) {
      this.logger.warn('Cache prefix invalidation failed', {
        context: 'CacheService',
        prefix,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Liveness check for the readiness probe. Returns true when no Redis is configured. */
  async isHealthy(): Promise<boolean> {
    if (!this.redis) {
      return true;
    }

    try {
      return (await this.redis.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  // ---- In-process fallback ----

  private readMemory(key: string): string | null {
    const entry = this.memory.get(key);

    if (!entry) {
      return null;
    }

    if (entry.expiresAt <= Date.now()) {
      this.memory.delete(key);
      return null;
    }

    return entry.value;
  }

  private writeMemory(key: string, value: string, ttlSeconds: number): void {
    if (this.memory.size >= CacheService.MAX_MEMORY_ENTRIES && !this.memory.has(key)) {
      // Map preserves insertion order, so the first key is the oldest written.
      const oldest = this.memory.keys().next();

      if (!oldest.done) {
        this.memory.delete(oldest.value);
      }
    }

    this.memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  private sweep(): void {
    const now = Date.now();

    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) {
        this.memory.delete(key);
      }
    }
  }
}

/** Namespaces, so invalidation can target a whole family of keys. */
export const CacheKeys = {
  settings: () => 'settings:',
  settingsAll: () => 'settings:all',
  settingsPublic: () => 'settings:public',
  dashboard: () => 'dashboard:',
  dashboardOverview: () => 'dashboard:overview',
  dashboardTimeSeries: (days: number) => `dashboard:timeseries:${days}`,
} as const;
