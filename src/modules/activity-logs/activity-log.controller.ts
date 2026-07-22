import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import {
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';

import { ActivityLogService } from './activity-log.service';
import { ActivityLogResponse, ListActivityLogsQueryDto } from './dto/activity-log.dto';

/**
 * Read-only by design.
 *
 * There is no create, update or delete endpoint: entries are written by the audit
 * interceptor, and an audit trail that can be edited through its own API is not
 * evidence of anything.
 */
@ApiTags('Activity Logs')
@ApiBearerAuth('access-token')
@Controller({ path: 'activity-logs', version: '1' })
export class ActivityLogController {
  constructor(private readonly logs: ActivityLogService) {}

  @Get()
  @RequirePermissions(Permissions.ACTIVITY_LOG_READ)
  @ApiOperation({
    summary: 'Search the audit trail',
    description: 'Filter by actor, action, resource or date range.',
  })
  @ApiPaginatedResponse(ActivityLogResponse)
  list(@Query() query: ListActivityLogsQueryDto): Promise<Paginated<ActivityLogResponse>> {
    return this.logs.list(query);
  }

  @Get(':resource/:resourceId')
  @RequirePermissions(Permissions.ACTIVITY_LOG_READ)
  @ApiOperation({
    summary: 'History for one record',
    description: 'Powers the activity tab on a blog or user.',
  })
  @ApiStandardResponse(ActivityLogResponse, { isArray: true })
  forResource(
    @Param('resource') resource: string,
    @Param('resourceId') resourceId: string,
  ): Promise<ActivityLogResponse[]> {
    return this.logs.forResource(resource, resourceId);
  }
}
