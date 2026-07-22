import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import { ApiStandardResponse } from '@common/decorators/api-standard-responses.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';

import { DashboardService } from './dashboard.service';
import {
  AuthorStat,
  CategoryBreakdown,
  DashboardOverview,
  PublishingPoint,
  TopBlog,
  TopQueryDto,
  TrendQueryDto,
} from './dto/dashboard.dto';

@ApiTags('Dashboard')
@ApiBearerAuth('access-token')
@Controller({ path: 'dashboard', version: '1' })
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('overview')
  @RequirePermissions(Permissions.DASHBOARD_READ)
  @ApiOperation({
    summary: 'Headline counts',
    description: 'Cached for 60 seconds; all counts are issued concurrently.',
  })
  @ApiStandardResponse(DashboardOverview)
  overview(): Promise<DashboardOverview> {
    return this.dashboard.overview();
  }

  @Get('publishing-trend')
  @RequirePermissions(Permissions.DASHBOARD_READ)
  @ApiOperation({
    summary: 'Publications per day',
    description: 'Days with no publications are returned as zero, so the chart has no gaps.',
  })
  @ApiStandardResponse(PublishingPoint, { isArray: true })
  trend(@Query() query: TrendQueryDto): Promise<PublishingPoint[]> {
    return this.dashboard.publishingTrend(query.days);
  }

  @Get('top-blogs')
  @RequirePermissions(Permissions.DASHBOARD_READ)
  @ApiOperation({ summary: 'Most-viewed published blogs' })
  @ApiStandardResponse(TopBlog, { isArray: true })
  topBlogs(@Query() query: TopQueryDto): Promise<TopBlog[]> {
    return this.dashboard.topBlogs(query.limit);
  }

  @Get('top-authors')
  @RequirePermissions(Permissions.DASHBOARD_READ)
  @ApiOperation({ summary: 'Author leaderboard by published count and views' })
  @ApiStandardResponse(AuthorStat, { isArray: true })
  topAuthors(@Query() query: TopQueryDto): Promise<AuthorStat[]> {
    return this.dashboard.topAuthors(query.limit);
  }

  @Get('category-breakdown')
  @RequirePermissions(Permissions.DASHBOARD_READ)
  @ApiOperation({ summary: 'Blog counts per category' })
  @ApiStandardResponse(CategoryBreakdown, { isArray: true })
  categoryBreakdown(): Promise<CategoryBreakdown[]> {
    return this.dashboard.categoryBreakdown();
  }
}
