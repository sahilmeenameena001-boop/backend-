import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';

import { CacheHealthIndicator } from '@infrastructure/cache/cache.health';
import { PrismaHealthIndicator } from '@infrastructure/prisma/prisma.health';

import { HealthController } from './health.controller';

@Module({
  imports: [TerminusModule],
  controllers: [HealthController],
  providers: [PrismaHealthIndicator, CacheHealthIndicator],
})
export class HealthModule {}
