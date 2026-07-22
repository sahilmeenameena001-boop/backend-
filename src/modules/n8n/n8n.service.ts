import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { Permissions } from '@common/constants/permission.constant';
import { AppException, ResourceNotFoundException } from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { calculateReadingStats } from '@common/utils/reading-time.util';
import { buildExcerpt, sanitizeContent, stripHtml } from '@common/utils/sanitize.util';
import { generateUniqueSlug } from '@common/utils/slug.util';
import { AppConfigService } from '@config/app-config.service';
import {
  BlogSource,
  BlogStatus,
  GenerationStatus,
  NotificationType,
} from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { SettingsService } from '@modules/settings/settings.service';
import { TagsService } from '@modules/tags/tags.service';

import {
  type GenerationLogResponse,
  type ListGenerationsQueryDto,
  type ReceiveGenerationDto,
  type ReportFailureDto,
  type TriggerGenerationDto,
} from './dto/n8n.dto';
import { computeSignature, SIGNATURE_HEADER, TIMESTAMP_HEADER } from './webhook-signature';

type GenerationRecord = {
  id: string;
  externalId: string | null;
  workflowId: string;
  idempotencyKey: string;
  status: GenerationStatus;
  topic: string | null;
  blogId: string | null;
  attempts: number;
  lastError: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class N8nService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly tags: TagsService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // =========================================================================
  // Outbound
  // =========================================================================

  /**
   * Asks n8n to generate a blog.
   *
   * The log row is created before the request is sent, so a run is recorded even if
   * the process dies mid-delivery. A run that exists with status PENDING and no
   * external id is diagnosable; a request that vanished without trace is not.
   */
  async trigger(
    dto: TriggerGenerationDto,
    user: AuthenticatedUser,
  ): Promise<GenerationLogResponse> {
    const settings = this.config.n8n;

    if (!settings.isConfigured || !settings.webhookUrl) {
      throw new AppException(
        ErrorCode.EXTERNAL_SERVICE_ERROR,
        'The n8n integration is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const idempotencyKey = randomUUID();
    const workflowId = new URL(settings.webhookUrl).pathname.split('/').pop() ?? 'unknown';

    const log = await this.prisma.generationLog.create({
      data: {
        idempotencyKey,
        workflowId,
        status: GenerationStatus.PENDING,
        topic: dto.topic,
        requestPayload: {
          topic: dto.topic,
          categoryId: dto.categoryId,
          tags: dto.tags,
          instructions: dto.instructions,
          requestedBy: user.id,
        } as never,
      },
    });

    // Deliberately not awaited: generation takes minutes, and holding the HTTP request
    // open for it would time out and tell the caller nothing useful. The caller polls
    // the returned log id, or waits for the inbound callback.
    void this.dispatch(log.id, settings.webhookUrl, {
      idempotencyKey,
      topic: dto.topic,
      categoryId: dto.categoryId,
      tags: dto.tags,
      instructions: dto.instructions,
      callbackUrl: `${this.config.appUrl}/${this.config.apiPrefix}/v1/n8n/webhooks/generation`,
    });

    return this.toResponse(log);
  }

  /**
   * Delivers the payload, retrying with exponential backoff.
   *
   * Backoff carries jitter so that a set of triggers fired together do not retry in
   * lockstep and hammer a recovering n8n instance at the same instant.
   */
  private async dispatch(
    logId: string,
    url: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const settings = this.config.n8n;
    const body = JSON.stringify(payload);
    const maxAttempts = settings.maxAttempts;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await this.prisma.generationLog.update({
          where: { id: logId },
          data: {
            attempts: attempt,
            status: attempt === 1 ? GenerationStatus.RUNNING : GenerationStatus.RETRYING,
            startedAt: attempt === 1 ? new Date() : undefined,
          },
        });

        const timestamp = String(Math.floor(Date.now() / 1000));
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), settings.timeoutMs);

        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              [SIGNATURE_HEADER]: computeSignature(this.config.n8nSecret, timestamp, body),
              [TIMESTAMP_HEADER]: timestamp,
            },
            body,
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new Error(`n8n responded ${response.status}`);
          }
        } finally {
          clearTimeout(timeout);
        }

        this.logger.info('Triggered n8n generation', { context: 'N8nService', logId, attempt });

        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isLast = attempt === maxAttempts;

        this.logger.warn('n8n trigger attempt failed', {
          context: 'N8nService',
          logId,
          attempt,
          maxAttempts,
          error: message,
        });

        await this.prisma.generationLog.update({
          where: { id: logId },
          data: {
            lastError: message.slice(0, 2000),
            status: isLast ? GenerationStatus.FAILED : GenerationStatus.RETRYING,
            completedAt: isLast ? new Date() : undefined,
          },
        });

        if (isLast) {
          this.logger.error('n8n trigger exhausted all attempts', {
            context: 'N8nService',
            logId,
            attempts: maxAttempts,
          });

          return;
        }

        // 1s, 2s, 4s… plus up to 500ms of jitter.
        const backoff = 2 ** (attempt - 1) * 1000 + Math.floor(Math.random() * 500);
        await delay(backoff);
      }
    }
  }

  // =========================================================================
  // Inbound
  // =========================================================================

  /**
   * Stores a generated blog.
   *
   * Two protections matter here. The idempotency key means a retried delivery — n8n
   * retries on any non-2xx, including a response our proxy dropped — cannot create a
   * second post. And the content lands as a DRAFT unless an operator has explicitly
   * opted into auto-publishing, so a compromised or malfunctioning workflow cannot put
   * text straight onto the live site.
   */
  async receiveGeneration(dto: ReceiveGenerationDto): Promise<GenerationLogResponse> {
    const log = await this.prisma.generationLog.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });

    if (!log) {
      throw new ResourceNotFoundException('Generation run', dto.idempotencyKey);
    }

    // Already processed: return the original result rather than creating another post.
    if (log.blogId) {
      this.logger.info('Ignoring duplicate n8n delivery', {
        context: 'N8nService',
        logId: log.id,
        idempotencyKey: dto.idempotencyKey,
      });

      return this.toResponse(log);
    }

    const request = (log.requestPayload ?? {}) as {
      categoryId?: string;
      tags?: string[];
      requestedBy?: string;
    };

    const author = await this.resolveAuthor(request.requestedBy);
    const content = sanitizeContent(dto.content);
    const stats = calculateReadingStats(dto.content);
    const tagNames = [...new Set([...(dto.tags ?? []), ...(request.tags ?? [])])];
    const tagIds = tagNames.length > 0 ? await this.tags.resolveOrCreate(tagNames) : [];

    const autoPublish = await this.settings.get<boolean>('blog.autoPublishAiContent', false);

    const blog = await this.prisma.blog.create({
      data: {
        title: stripHtml(dto.title).slice(0, 255),
        slug: await this.resolveSlug(dto.title),
        content: dto.content,
        contentHtml: content,
        excerpt: dto.excerpt ? stripHtml(dto.excerpt) : buildExcerpt(dto.content),
        status: autoPublish ? BlogStatus.PUBLISHED : BlogStatus.DRAFT,
        publishedAt: autoPublish ? new Date() : null,
        source: BlogSource.AI_GENERATED,
        authorId: author,
        categoryId: request.categoryId,
        readingTimeMinutes: stats.readingTimeMinutes,
        wordCount: stats.wordCount,
        seoDescription: dto.seoDescription
          ? stripHtml(dto.seoDescription)
          : buildExcerpt(dto.content, 160),
        tags: { create: tagIds.map((tag) => ({ tagId: tag.id })) },
      },
    });

    const updated = await this.prisma.generationLog.update({
      where: { id: log.id },
      data: {
        status: GenerationStatus.SUCCEEDED,
        blogId: blog.id,
        externalId: dto.externalId,
        completedAt: new Date(),
        responsePayload: { title: dto.title, wordCount: stats.wordCount } as never,
      },
    });

    await this.notifications.notifyPermissionHolders(Permissions.BLOG_PUBLISH, {
      type: NotificationType.BLOG_GENERATED,
      title: 'AI blog ready for review',
      message: `"${dto.title}" was generated and is waiting as a draft.`,
      actionUrl: `/blogs/${blog.id}`,
      data: { blogId: blog.id, generationId: log.id },
    });

    this.logger.info('Stored an AI-generated blog', {
      context: 'N8nService',
      logId: log.id,
      blogId: blog.id,
      autoPublish,
    });

    return this.toResponse(updated);
  }

  /** Records a workflow-side failure so the run does not sit at RUNNING forever. */
  async reportFailure(dto: ReportFailureDto): Promise<GenerationLogResponse> {
    const log = await this.prisma.generationLog.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });

    if (!log) {
      throw new ResourceNotFoundException('Generation run', dto.idempotencyKey);
    }

    const updated = await this.prisma.generationLog.update({
      where: { id: log.id },
      data: {
        status: GenerationStatus.FAILED,
        lastError: dto.error.slice(0, 2000),
        externalId: dto.externalId,
        completedAt: new Date(),
      },
    });

    this.logger.warn('n8n reported a generation failure', {
      context: 'N8nService',
      logId: log.id,
      error: dto.error,
    });

    return this.toResponse(updated);
  }

  // =========================================================================
  // Logs
  // =========================================================================

  async list(query: ListGenerationsQueryDto): Promise<Paginated<GenerationLogResponse>> {
    const where: Record<string, unknown> = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.workflowId) {
      where.workflowId = query.workflowId;
    }

    if (query.search) {
      where.topic = { contains: query.search, mode: 'insensitive' };
    }

    const [total, logs] = await Promise.all([
      this.prisma.generationLog.count({ where }),
      this.prisma.generationLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      logs.map((log) => this.toResponse(log)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<GenerationLogResponse> {
    const log = await this.prisma.generationLog.findUnique({ where: { id } });

    if (!log) {
      throw new ResourceNotFoundException('Generation run', id);
    }

    return this.toResponse(log);
  }

  /** Re-runs a failed generation under a fresh idempotency key. */
  async retry(id: string, user: AuthenticatedUser): Promise<GenerationLogResponse> {
    const log = await this.prisma.generationLog.findUnique({ where: { id } });

    if (!log) {
      throw new ResourceNotFoundException('Generation run', id);
    }

    if (log.status === GenerationStatus.SUCCEEDED) {
      throw new AppException(
        ErrorCode.INVALID_STATE_TRANSITION,
        'This run already produced a blog and cannot be retried',
        HttpStatus.CONFLICT,
      );
    }

    const request = (log.requestPayload ?? {}) as {
      topic?: string;
      categoryId?: string;
      tags?: string[];
      instructions?: string;
    };

    return this.trigger(
      {
        topic: request.topic ?? log.topic ?? 'Untitled',
        categoryId: request.categoryId,
        tags: request.tags,
        instructions: request.instructions,
      },
      user,
    );
  }

  // =========================================================================
  // Internals
  // =========================================================================

  /**
   * Chooses the author for generated content.
   *
   * Prefers whoever asked for it. If that account is gone, falls back to the oldest
   * active super administrator — the `authorId` relation is `Restrict`, so a blog
   * cannot exist without a real author.
   */
  private async resolveAuthor(requestedBy?: string): Promise<string> {
    if (requestedBy) {
      const user = await this.prisma.db.user.findUnique({
        where: { id: requestedBy },
        select: { id: true },
      });

      if (user) {
        return user.id;
      }
    }

    const fallback = await this.prisma.db.user.findFirst({
      where: { status: 'ACTIVE', roles: { some: { role: { name: 'SUPER_ADMIN' } } } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    if (!fallback) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'No active administrator is available to own generated content',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return fallback.id;
  }

  private async resolveSlug(title: string): Promise<string> {
    return generateUniqueSlug(
      title,
      async (candidate) => {
        const clash = await this.prisma.blog.findFirst({
          where: { slug: candidate },
          select: { id: true },
        });

        return clash !== null;
      },
      { maxLength: 280 },
    );
  }

  private toResponse(log: GenerationRecord): GenerationLogResponse {
    return {
      id: log.id,
      externalId: log.externalId,
      workflowId: log.workflowId,
      idempotencyKey: log.idempotencyKey,
      status: log.status,
      topic: log.topic,
      blogId: log.blogId,
      attempts: log.attempts,
      lastError: log.lastError,
      startedAt: log.startedAt,
      completedAt: log.completedAt,
      createdAt: log.createdAt,
    };
  }
}
