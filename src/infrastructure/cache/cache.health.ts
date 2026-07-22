import { Injectable } from '@nestjs/common';
import { HealthIndicatorService, type HealthIndicatorResult } from '@nestjs/terminus';

import { CacheService } from './cache.service';

/**
 * Readiness indicator for the cache.
 *
 * Reports `up` when no Redis is configured: the in-process fallback is always
 * available, and marking the instance unready because an optional dependency is absent
 * would take a working deployment out of the load balancer for no reason.
 */
@Injectable()
export class CacheHealthIndicator {
  constructor(
    private readonly cache: CacheService,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async check(key = 'cache'): Promise<HealthIndicatorResult> {
    const session = this.indicator.check(key);
    const healthy = await this.cache.isHealthy();
    const mode = this.cache.isDistributed ? 'redis' : 'in-process';

    return healthy ? session.up({ mode }) : session.down({ mode, message: 'Redis is unreachable' });
  }
}
