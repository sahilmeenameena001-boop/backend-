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
  ) {}

  @Get()
  @Public()
  @RawResponse()
  @HealthCheck()
  @ApiOperation({
    summary: 'Liveness probe',
    description:
      'Reports whether the process is running and has not exhausted memory. Never checks ' +
      'external dependencies — a failing database must not cause the container to be killed ' +
      'and restarted, which would not fix anything.',
  })
  liveness(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
      () => this.memory.checkRSS('memory_rss', 1024 * 1024 * 1024),
    ]);
  }

  @Get('ready')
  @Public()
  @RawResponse()
  @HealthCheck()
  @ApiOperation({
    summary: 'Readiness probe',
    description:
      'Reports whether the instance can serve traffic. Database and Redis checks are added ' +
      'in later phases; failing readiness removes the instance from the load balancer without ' +
      'restarting it.',
  })
  readiness(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.memory.checkHeap('memory_heap', 512 * 1024 * 1024),
      () => this.database.check('database'),
    ]);
  }
}
