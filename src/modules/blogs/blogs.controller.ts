import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import {
  ApiFailureResponse,
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { Public } from '@common/decorators/public.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { BlogStatus } from '@infrastructure/prisma/generated/client';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import { BlogsService } from './blogs.service';
import {
  BlogIdParamDto,
  BlogResponse,
  CreateBlogDto,
  ListBlogsQueryDto,
  ScheduleBlogDto,
  UpdateBlogDto,
} from './dto/blog.dto';

@ApiTags('Blogs')
@Controller({ path: 'blogs', version: '1' })
export class BlogsController {
  constructor(private readonly blogs: BlogsService) {}

  // ---- Public surface ----

  @Get('public')
  @Public()
  @ApiOperation({
    summary: 'List published blogs',
    description: 'Public. Returns only published posts whose publication date has passed.',
  })
  @ApiPaginatedResponse(BlogResponse)
  listPublic(@Query() query: ListBlogsQueryDto): Promise<Paginated<BlogResponse>> {
    return this.blogs.listPublic(query);
  }

  @Get('public/:slug')
  @Public()
  @ApiOperation({
    summary: 'Read a published blog by slug',
    description: 'Public. Increments the view counter atomically.',
  })
  @ApiStandardResponse(BlogResponse)
  @ApiFailureResponse(404, 'NOT_FOUND', 'No published blog with that slug')
  findPublic(@Param('slug') slug: string): Promise<BlogResponse> {
    return this.blogs.findPublicBySlug(slug);
  }

  // ---- Dashboard surface ----

  @Get()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_READ)
  @ApiOperation({
    summary: 'List blogs',
    description:
      'Without blog:read_all, the response contains only published posts and the ' +
      'caller’s own drafts.',
  })
  @ApiPaginatedResponse(BlogResponse)
  list(
    @Query() query: ListBlogsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Paginated<BlogResponse>> {
    return this.blogs.list(query, user);
  }

  @Get(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_READ)
  @ApiOperation({
    summary: 'Get a blog',
    description:
      'An unpublished blog the caller may not see is reported as 404 rather than 403, ' +
      'so the existence of other authors’ drafts is not disclosed.',
  })
  @ApiStandardResponse(BlogResponse)
  findOne(
    @Param() params: BlogIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.findById(params.id, user);
  }

  @Post()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_CREATE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a blog',
    description:
      'Always created as a draft. Content is sanitised, reading time and word count ' +
      'computed, and the slug made unique automatically.',
  })
  @ApiStandardResponse(BlogResponse)
  create(
    @Body() dto: CreateBlogDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.create(dto, user);
  }

  @Patch(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_UPDATE)
  @ApiOperation({
    summary: 'Update a blog',
    description:
      'Status is not editable here — use the lifecycle endpoints, so transitions and ' +
      'their side effects cannot be bypassed. Editing another author’s post requires ' +
      'blog:update_any.',
  })
  @ApiStandardResponse(BlogResponse)
  @ApiFailureResponse(403, 'INSUFFICIENT_PERMISSIONS', 'Not your blog')
  update(
    @Param() params: BlogIdParamDto,
    @Body() dto: UpdateBlogDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.update(params.id, dto, user);
  }

  // ---- Lifecycle ----

  @Post(':id/publish')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_PUBLISH)
  @ApiOperation({
    summary: 'Publish',
    description: 'From DRAFT or SCHEDULED. Refused for a blog with no content.',
  })
  @ApiStandardResponse(BlogResponse)
  @ApiFailureResponse(409, 'INVALID_STATE_TRANSITION', 'Not publishable from the current status')
  publish(
    @Param() params: BlogIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.transition(params.id, BlogStatus.PUBLISHED, user);
  }

  @Post(':id/unpublish')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_PUBLISH)
  @ApiOperation({
    summary: 'Unpublish',
    description: 'Returns to DRAFT. The original publication date is retained.',
  })
  @ApiStandardResponse(BlogResponse)
  unpublish(
    @Param() params: BlogIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.transition(params.id, BlogStatus.DRAFT, user);
  }

  @Post(':id/schedule')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_SCHEDULE)
  @ApiOperation({ summary: 'Schedule publication', description: 'The date must be in the future.' })
  @ApiStandardResponse(BlogResponse)
  @ApiFailureResponse(400, 'VALIDATION_ERROR', 'The date is missing or in the past')
  schedule(
    @Param() params: BlogIdParamDto,
    @Body() dto: ScheduleBlogDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.transition(params.id, BlogStatus.SCHEDULED, user, {
      scheduledFor: new Date(dto.scheduledFor),
    });
  }

  @Post(':id/archive')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_ARCHIVE)
  @ApiOperation({ summary: 'Archive', description: 'Removes the post from public listings.' })
  @ApiStandardResponse(BlogResponse)
  archive(
    @Param() params: BlogIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.transition(params.id, BlogStatus.ARCHIVED, user);
  }

  // ---- Deletion ----

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Move to trash',
    description: 'Soft delete. Deleting another author’s post requires blog:delete_any.',
  })
  remove(@Param() params: BlogIdParamDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.blogs.remove(params.id, user);
  }

  @Post(':id/restore')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_RESTORE)
  @ApiOperation({
    summary: 'Restore from trash',
    description: 'Returns as a DRAFT, so restored content is reviewed before going live again.',
  })
  @ApiStandardResponse(BlogResponse)
  restore(
    @Param() params: BlogIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BlogResponse> {
    return this.blogs.restore(params.id, user);
  }

  @Delete(':id/purge')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.BLOG_PURGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Permanently delete',
    description:
      'Irreversible, and only from the trash. Restricted to super administrators — ' +
      'ordinary administrators deliberately do not hold blog:purge.',
  })
  purge(@Param() params: BlogIdParamDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.blogs.purge(params.id, user);
  }
}
