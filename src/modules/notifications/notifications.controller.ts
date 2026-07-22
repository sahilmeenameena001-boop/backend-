import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import {
  ListNotificationsQueryDto,
  NotificationIdParamDto,
  NotificationResponse,
} from './dto/notification.dto';
import { NotificationsService } from './notifications.service';

/**
 * Every route is scoped to the caller.
 *
 * There is no permission decorator and no user-id parameter anywhere: notifications
 * are personal, and the only identity that can be acted on is the one in the token.
 * That removes the class of bug where an id in the path lets one user read another's.
 */
@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@Controller({ path: 'notifications', version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List own notifications' })
  @ApiPaginatedResponse(NotificationResponse)
  list(
    @Query() query: ListNotificationsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<NotificationResponse>> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread count', description: 'Drives the bell badge.' })
  async unreadCount(@CurrentUser() user: AuthenticatedUser): Promise<{ count: number }> {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark every notification read' })
  async markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<{ updated: number }> {
    return { updated: await this.notifications.markAllRead(user.id) };
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark one notification read' })
  @ApiStandardResponse(NotificationResponse)
  markRead(
    @Param() params: NotificationIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotificationResponse> {
    return this.notifications.markRead(params.id, user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Dismiss a notification' })
  remove(
    @Param() params: NotificationIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.notifications.remove(params.id, user.id);
  }
}
