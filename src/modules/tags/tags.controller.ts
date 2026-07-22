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
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { Public } from '@common/decorators/public.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';

import {
  CreateTagDto,
  ListTagsQueryDto,
  MergeTagDto,
  TagIdParamDto,
  TagResponse,
  UpdateTagDto,
} from './dto/tag.dto';
import { TagsService } from './tags.service';

@ApiTags('Tags')
@Controller({ path: 'tags', version: '1' })
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get('popular')
  @Public()
  @ApiOperation({ summary: 'Most-used tags', description: 'For tag clouds and autocomplete.' })
  @ApiStandardResponse(TagResponse, { isArray: true })
  popular(): Promise<TagResponse[]> {
    return this.tags.popular();
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'List tags' })
  @ApiPaginatedResponse(TagResponse)
  list(@Query() query: ListTagsQueryDto): Promise<Paginated<TagResponse>> {
    return this.tags.list(query);
  }

  @Get(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.TAG_READ)
  @ApiOperation({ summary: 'Get a tag' })
  @ApiStandardResponse(TagResponse)
  findOne(@Param() params: TagIdParamDto): Promise<TagResponse> {
    return this.tags.findById(params.id);
  }

  @Post()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.TAG_CREATE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a tag',
    description:
      'Names are matched case-insensitively; creating an existing tag returns it rather ' +
      'than producing a near-duplicate that splits the same content across two archives.',
  })
  @ApiStandardResponse(TagResponse)
  create(@Body() dto: CreateTagDto): Promise<TagResponse> {
    return this.tags.create(dto);
  }

  @Patch(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.TAG_UPDATE)
  @ApiOperation({ summary: 'Update a tag' })
  @ApiStandardResponse(TagResponse)
  update(@Param() params: TagIdParamDto, @Body() dto: UpdateTagDto): Promise<TagResponse> {
    return this.tags.update(params.id, dto);
  }

  @Post(':id/merge')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.TAG_UPDATE, Permissions.TAG_DELETE)
  @ApiOperation({
    summary: 'Merge this tag into another',
    description:
      'Moves every blog onto the target tag, then deletes this one. Runs in a ' +
      'transaction, so a failure cannot leave blogs attached to neither tag.',
  })
  @ApiStandardResponse(TagResponse)
  @ApiFailureResponse(400, 'VALIDATION_ERROR', 'A tag cannot be merged into itself')
  merge(@Param() params: TagIdParamDto, @Body() dto: MergeTagDto): Promise<TagResponse> {
    return this.tags.merge(params.id, dto.targetId);
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.TAG_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete a tag',
    description: 'Blogs keep their content; they simply lose this label.',
  })
  remove(@Param() params: TagIdParamDto): Promise<void> {
    return this.tags.remove(params.id);
  }
}
