import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { RequestContextMiddleware } from '@common/middleware/request-context.middleware';
import { AppConfigModule, AppConfigService } from '@config/index';
import { LoggerModule } from '@infrastructure/logger/logger.module';
import { PrismaModule } from '@infrastructure/prisma/prisma.module';
import { HealthModule } from '@modules/health/health.module';

@Module({
  imports: [
    // Configuration first: every module below reads validated settings from it, and
    // a bad environment should fail the boot before anything else is constructed.
    AppConfigModule,
    LoggerModule,
    PrismaModule,

    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            ttl: config.throttleTtlSeconds * 1000,
            limit: config.throttleLimit,
          },
        ],
      }),
    }),

    HealthModule,
  ],
  providers: [
    // Rate limiting is applied to every route by default. Endpoints that need a
    // stricter budget (login, password reset) tighten it with @Throttle in Phase 3.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Registered first so the correlation ID exists for everything downstream,
    // including the exception filter handling a request that failed in a later guard.
    consumer.apply(RequestContextMiddleware).forRoutes('*path');
  }
}
