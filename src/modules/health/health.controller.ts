import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  HealthCheck,
  type HealthCheckResult,
  HealthCheckService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';

import { Public } from '@common/decorators/public.decorator';
import { RawResponse } from '@common/decorators/raw-response.decorator';
import { AppConfigService } from '@config/app-config.service';
import { CacheHealthIndicator } from '@infrastructure/cache/cache.health';
import { PrismaHealthIndicator } from '@infrastructure/prisma/prisma.health';

/**
 * Probe endpoints for orchestrators and uptime monitoring.
 *
 * `@RawResponse` is deliberate: Kubernetes, Docker healthchecks and load balancers
 * parse Terminus' documented shape, so wrapping these in our envelope would break
 * tooling that we do not control.
 */
@ApiTags('Health')
// Version-neutral: probes are infrastructure, not part of the versioned API surface,
// so `/api/health` must keep working when `/api/v2` ships.
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
    private readonly database: PrismaHealthIndicator,
    private readonly cache: CacheHealthIndicator,
    private readonly config: AppConfigService,
  ) {}

  @Get()
  @Public()
  @RawResponse()
  @HealthCheck()
  @ApiOperation({
    summary: 'Liveness probe',
    description:
      'Answers only the question a liveness probe should ask: is this process still able ' +
      'to serve a request? It checks no dependency and no resource threshold, because a ' +
      'failing liveness probe gets the container killed — and neither a database outage ' +
      'nor a moment of memory pressure is fixed by a restart. Both would instead turn a ' +
      'recoverable incident into a restart loop across every replica. Resource and ' +
      'dependency health belong on /health/ready, which drains an instance without ' +
      'killing it.',
  })
  liveness(): Promise<HealthCheckResult> {
    return this.health.check([]);
  }

  @Get('ready')
  @Public()
  @RawResponse()
  @HealthCheck()
  @ApiOperation({
    summary: 'Readiness probe',
    description:
      'Reports whether this instance can serve traffic: database reachable, cache ' +
      'reachable, memory within budget. Failing readiness removes the instance from the ' +
      'load balancer without restarting it, so it can recover and rejoin.',
  })
  readiness(): Promise<HealthCheckResult> {
    return this.health.check([
      // Threshold is configurable because the right value depends on the container's
      // memory limit, which the application cannot know.
      () => this.memory.checkHeap('memory_heap', this.config.healthMemoryHeapBytes),
      () => this.database.check('database'),
      () => this.cache.check('cache'),
    ]);
  }
}
