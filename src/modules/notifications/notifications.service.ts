import { Injectable } from '@nestjs/common';

import { ResourceNotFoundException } from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { stripHtml } from '@common/utils/sanitize.util';
import { NotificationType } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import { type ListNotificationsQueryDto, type NotificationResponse } from './dto/notification.dto';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  actionUrl?: string;
  data?: Record<string, unknown>;
}

type NotificationRecord = {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  data: unknown;
  actionUrl: string | null;
  readAt: Date | null;
  createdAt: Date;
};

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    userId: string,
    query: ListNotificationsQueryDto,
  ): Promise<Paginated<NotificationResponse>> {
    const where: Record<string, unknown> = { userId };

    if (query.unreadOnly) {
      where.readAt = null;
    }

    if (query.type) {
      where.type = query.type;
    }

    const [total, notifications] = await Promise.all([
      this.prisma.db.notification.count({ where }),
      this.prisma.db.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      notifications.map((n) => this.toResponse(n)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Drives the unread badge; kept as a single count query. */
  async unreadCount(userId: string): Promise<number> {
    return this.prisma.db.notification.count({ where: { userId, readAt: null } });
  }

  /**
   * Creates a notification.
   *
   * Title and message are stripped of markup: they are rendered as text in the
   * dashboard, and values often originate from user-supplied content such as a blog
   * title.
   */
  async create(input: CreateNotificationInput): Promise<NotificationResponse> {
    const notification = await this.prisma.db.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: stripHtml(input.title).slice(0, 255),
        message: stripHtml(input.message).slice(0, 1000),
        actionUrl: input.actionUrl,
        data: (input.data ?? undefined) as never,
      },
    });

    return this.toResponse(notification);
  }

  /** Notifies every user holding a permission — used for editorial alerts. */
  async notifyPermissionHolders(
    permission: string,
    input: Omit<CreateNotificationInput, 'userId'>,
  ): Promise<number> {
    const recipients = await this.prisma.db.user.findMany({
      where: {
        status: 'ACTIVE',
        roles: { some: { role: { permissions: { some: { permission: { name: permission } } } } } },
      },
      select: { id: true },
    });

    if (recipients.length === 0) {
      return 0;
    }

    const { count } = await this.prisma.db.notification.createMany({
      data: recipients.map((user) => ({
        userId: user.id,
        type: input.type,
        title: stripHtml(input.title).slice(0, 255),
        message: stripHtml(input.message).slice(0, 1000),
        actionUrl: input.actionUrl,
        data: (input.data ?? undefined) as never,
      })),
    });

    return count;
  }

  /**
   * Marks one notification read.
   *
   * Scoped by `userId` in the query, not checked afterwards — otherwise a caller could
   * mark somebody else's notification read by guessing an id.
   */
  async markRead(id: string, userId: string): Promise<NotificationResponse> {
    const { count } = await this.prisma.db.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });

    if (count === 0) {
      const exists = await this.prisma.db.notification.findFirst({ where: { id, userId } });

      if (!exists) {
        throw new ResourceNotFoundException('Notification', id);
      }

      return this.toResponse(exists);
    }

    const updated = await this.prisma.db.notification.findFirst({ where: { id, userId } });

    if (!updated) {
      throw new ResourceNotFoundException('Notification', id);
    }

    return this.toResponse(updated);
  }

  async markAllRead(userId: string): Promise<number> {
    const { count } = await this.prisma.db.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });

    return count;
  }

  async remove(id: string, userId: string): Promise<void> {
    const { count } = await this.prisma.db.notification.updateMany({
      where: { id, userId },
      data: { deletedAt: new Date() },
    });

    if (count === 0) {
      throw new ResourceNotFoundException('Notification', id);
    }
  }

  private toResponse(notification: NotificationRecord): NotificationResponse {
    return {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      data: notification.data,
      actionUrl: notification.actionUrl,
      readAt: notification.readAt,
      createdAt: notification.createdAt,
    };
  }
}
