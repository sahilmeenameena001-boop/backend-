import { Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { ActivityAction } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import { type ActivityLogResponse, type ListActivityLogsQueryDto } from './dto/activity-log.dto';

export interface RecordActivityInput {
  userId?: string | null;
  action: ActivityAction;
  resource: string;
  resourceId?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
}

type ActivityLogRecord = {
  id: string;
  userId: string | null;
  action: ActivityAction;
  resource: string;
  resourceId: string | null;
  description: string | null;
  metadata: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: Date;
  user: { id: string; firstName: string; lastName: string; email: string } | null;
};

@Injectable()
export class ActivityLogService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  /**
   * Writes an audit entry.
   *
   * Never throws. An audit write failing must not fail the operation being audited —
   * a user should not see their blog publish return 500 because the log table was
   * briefly unavailable. The failure is reported to the application log instead, which
   * is where an operator would look.
   */
  async record(input: RecordActivityInput): Promise<void> {
    try {
      await this.prisma.activityLog.create({
        data: {
          userId: input.userId ?? null,
          action: input.action,
          resource: input.resource.slice(0, 50),
          resourceId: input.resourceId,
          description: input.description?.slice(0, 500),
          metadata: (input.metadata ?? undefined) as never,
          ipAddress: input.ipAddress?.slice(0, 45),
          userAgent: input.userAgent?.slice(0, 500),
          requestId: input.requestId?.slice(0, 128),
        },
      });
    } catch (error) {
      this.logger.error('Failed to write an activity log entry', {
        context: 'ActivityLogService',
        action: input.action,
        resource: input.resource,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async list(query: ListActivityLogsQueryDto): Promise<Paginated<ActivityLogResponse>> {
    const where: Record<string, unknown> = {};

    if (query.userId) {
      where.userId = query.userId;
    }

    if (query.action) {
      where.action = query.action;
    }

    if (query.resource) {
      where.resource = query.resource;
    }

    if (query.resourceId) {
      where.resourceId = query.resourceId;
    }

    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }

    const [total, logs] = await Promise.all([
      this.prisma.activityLog.count({ where }),
      this.prisma.activityLog.findMany({
        where,
        include: {
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
        },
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

  /** History for one record, used by the "activity" tab on a blog or user. */
  async forResource(
    resource: string,
    resourceId: string,
    limit = 50,
  ): Promise<ActivityLogResponse[]> {
    const logs = await this.prisma.activityLog.findMany({
      where: { resource, resourceId },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return logs.map((log) => this.toResponse(log));
  }

  private toResponse(log: ActivityLogRecord): ActivityLogResponse {
    return {
      id: log.id,
      action: log.action,
      resource: log.resource,
      resourceId: log.resourceId,
      description: log.description,
      metadata: log.metadata,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      requestId: log.requestId,
      user: log.user
        ? {
            id: log.user.id,
            name: `${log.user.firstName} ${log.user.lastName}`.trim(),
            email: log.user.email,
          }
        : null,
      createdAt: log.createdAt,
    };
  }
}
