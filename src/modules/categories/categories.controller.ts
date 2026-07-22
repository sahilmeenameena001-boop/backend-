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

import { CategoriesService } from './categories.service';
import {
  CategoryIdParamDto,
  CategoryResponse,
  CreateCategoryDto,
  ListCategoriesQueryDto,
  UpdateCategoryDto,
} from './dto/category.dto';

@ApiTags('Categories')
@Controller({ path: 'categories', version: '1' })
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get('tree')
  @Public()
  @ApiOperation({
    summary: 'Full category tree',
    description: 'Public, so the website can build its navigation without a token.',
  })
  @ApiStandardResponse(CategoryResponse, { isArray: true })
  tree(): Promise<CategoryResponse[]> {
    return this.categories.tree();
  }

  @Get('slug/:slug')
  @Public()
  @ApiOperation({ summary: 'Get a category by slug', description: 'Used by public pages.' })
  @ApiStandardResponse(CategoryResponse)
  findBySlug(@Param('slug') slug: string): Promise<CategoryResponse> {
    return this.categories.findBySlug(slug);
  }

  @Get()
  @Public()
  @ApiOperation({ summary: 'List categories' })
  @ApiPaginatedResponse(CategoryResponse)
  list(@Query() query: ListCategoriesQueryDto): Promise<Paginated<CategoryResponse>> {
    return this.categories.list(query);
  }

  @Get(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.CATEGORY_READ)
  @ApiOperation({ summary: 'Get a category' })
  @ApiStandardResponse(CategoryResponse)
  findOne(@Param() params: CategoryIdParamDto): Promise<CategoryResponse> {
    return this.categories.findById(params.id);
  }

  @Post()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.CATEGORY_CREATE)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a category',
    description: 'The slug is derived from the name when omitted, and made unique automatically.',
  })
  @ApiStandardResponse(CategoryResponse)
  @ApiFailureResponse(422, 'UNPROCESSABLE_ENTITY', 'Nesting would exceed the maximum depth')
  create(@Body() dto: CreateCategoryDto): Promise<CategoryResponse> {
    return this.categories.create(dto);
  }

  @Patch(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.CATEGORY_UPDATE)
  @ApiOperation({
    summary: 'Update a category',
    description:
      'Re-parenting is validated against cycles: a category cannot be moved beneath one ' +
      'of its own descendants.',
  })
  @ApiStandardResponse(CategoryResponse)
  @ApiFailureResponse(422, 'UNPROCESSABLE_ENTITY', 'Would create a cycle or exceed the depth limit')
  update(
    @Param() params: CategoryIdParamDto,
    @Body() dto: UpdateCategoryDto,
  ): Promise<CategoryResponse> {
    return this.categories.update(params.id, dto);
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.CATEGORY_DELETE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete a category',
    description:
      'Refused while sub-categories or blogs still reference it — cascading would take ' +
      'content offline silently.',
  })
  @ApiFailureResponse(409, 'DEPENDENT_RESOURCES_EXIST', 'Sub-categories or blogs still attached')
  remove(@Param() params: CategoryIdParamDto): Promise<void> {
    return this.categories.remove(params.id);
  }

  @Post(':id/restore')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.CATEGORY_UPDATE)
  @ApiOperation({ summary: 'Restore a soft-deleted category' })
  @ApiStandardResponse(CategoryResponse)
  restore(@Param() params: CategoryIdParamDto): Promise<CategoryResponse> {
    return this.categories.restore(params.id);
  }
}
