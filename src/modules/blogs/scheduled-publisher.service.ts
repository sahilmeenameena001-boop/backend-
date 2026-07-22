import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { AppConfigService } from '@config/app-config.service';

import { BlogsService } from './blogs.service';

/**
 * Publishes scheduled posts whose time has arrived.
 *
 * Runs in-process on a cron rather than through a queue, and that is safe here for a
 * specific reason: the underlying operation is a single `updateMany` filtered on
 * `status = SCHEDULED`, so it is idempotent. Two replicas running the same minute race
 * on the same rows and the loser updates nothing — no post is published twice and no
 * distributed lock is needed.
 *
 * `SCHEDULER_ENABLED=false` disables it per instance for operators who would rather
 * pin the job to one node explicitly.
 */
@Injectable()
export class ScheduledPublisherService {
  private running = false;

  constructor(
    private readonly blogs: BlogsService,
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'publish-scheduled-blogs' })
  async publishDue(): Promise<void> {
    if (!this.config.schedulerEnabled) {
      return;
    }

    // Guards against overlap if a run ever takes longer than the interval; otherwise
    // a slow database turns one late run into a growing pile of concurrent ones.
    if (this.running) {
      this.logger.warn('Scheduled publisher is still running; skipping this tick', {
        context: 'ScheduledPublisher',
      });

      return;
    }

    this.running = true;

    try {
      const count = await this.blogs.publishDue();

      if (count > 0) {
        this.logger.info('Published scheduled blogs', { context: 'ScheduledPublisher', count });
      }
    } catch (error) {
      // Swallowed deliberately: an unhandled rejection inside a cron callback would
      // take the process down, and a transient database error should cost one tick.
      this.logger.error('Scheduled publishing failed', {
        context: 'ScheduledPublisher',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.running = false;
    }
  }
}
