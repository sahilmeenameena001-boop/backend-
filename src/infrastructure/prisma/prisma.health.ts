import { Injectable } from '@nestjs/common';
import { HealthIndicatorService, type HealthIndicatorResult } from '@nestjs/terminus';

import { PrismaService } from './prisma.service';

/**
 * Readiness indicator for the database.
 *
 * Reported on `/health/ready` only, never on liveness: a database outage should pull
 * the instance out of the load balancer, but restarting the container — which is what
 * a failing liveness probe triggers — would not fix a database that is down, and a
 * restart loop across every replica turns a recoverable incident into a total outage.
 */
@Injectable()
export class PrismaHealthIndicator {
  constructor(
    private readonly prisma: PrismaService,
    private readonly indicator: HealthIndicatorService,
  ) {}

  async check(key = 'database'): Promise<HealthIndicatorResult> {
    const session = this.indicator.check(key);
    const startedAt = process.hrtime.bigint();

    const healthy = await this.prisma.isHealthy();
    const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1_000_000);

    return healthy
      ? session.up({ durationMs })
      : session.down({ durationMs, message: 'Database is unreachable' });
  }
}
