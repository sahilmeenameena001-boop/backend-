import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { ActivityLogController } from './activity-log.controller';
import { ActivityLogService } from './activity-log.service';
import { AuditInterceptor } from './audit.interceptor';

/**
 * The audit interceptor is registered globally so that adding `@Audit(...)` to a
 * handler is all that is needed — no per-module wiring to forget.
 */
@Global()
@Module({
  controllers: [ActivityLogController],
  providers: [ActivityLogService, { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
  exports: [ActivityLogService],
})
export class ActivityLogModule {}
