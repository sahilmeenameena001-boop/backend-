import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { RequestContextMiddleware } from '@common/middleware/request-context.middleware';
import { AppConfigModule, AppConfigService } from '@config/index';
import { CacheModule } from '@infrastructure/cache/cache.module';
import { LoggerModule } from '@infrastructure/logger/logger.module';
import { MailModule } from '@infrastructure/mail/mail.module';
import { PrismaModule } from '@infrastructure/prisma/prisma.module';
import { ActivityLogModule } from '@modules/activity-logs/activity-log.module';
import { AuthModule } from '@modules/auth/auth.module';
import { BlogsModule } from '@modules/blogs/blogs.module';
import { CategoriesModule } from '@modules/categories/categories.module';
import { DashboardModule } from '@modules/dashboard/dashboard.module';
import { HealthModule } from '@modules/health/health.module';
import { MediaModule } from '@modules/media/media.module';
import { N8nModule } from '@modules/n8n/n8n.module';
import { NotificationsModule } from '@modules/notifications/notifications.module';
import { SettingsModule } from '@modules/settings/settings.module';
import { TagsModule } from '@modules/tags/tags.module';
import { UsersModule } from '@modules/users/users.module';

@Module({
  imports: [
    // Configuration first: every module below reads validated settings from it, and
    // a bad environment should fail the boot before anything else is constructed.
    AppConfigModule,
    LoggerModule,
    PrismaModule,
    CacheModule,
    MailModule,
    // In-process cron. The only scheduled job — publishing due posts — is idempotent,
    // so running it on several replicas is safe; see ScheduledPublisherService.
    ScheduleModule.forRoot(),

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

    // Cross-cutting feature modules.
    AuthModule,
    ActivityLogModule,
    NotificationsModule,
    SettingsModule,

    // Content and platform.
    UsersModule,
    CategoriesModule,
    TagsModule,
    BlogsModule,
    MediaModule,
    DashboardModule,
    N8nModule,
    HealthModule,
  ],
  providers: [
    // Rate limiting is applied to every route by default. Endpoints that need a
    // stricter budget (login, password reset) tighten it with @Throttle.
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
