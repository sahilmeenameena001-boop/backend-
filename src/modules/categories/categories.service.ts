import { HttpStatus, Injectable } from '@nestjs/common';

import { ErrorCode } from '@common/constants/error-code.constant';
import {
  AppException,
  DependentResourcesExistException,
  ResourceNotFoundException,
} from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { generateUniqueSlug, slugify } from '@common/utils/slug.util';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type CategoryResponse,
  type CreateCategoryDto,
  type ListCategoriesQueryDto,
  type UpdateCategoryDto,
} from './dto/category.dto';

/**
 * How deep the tree may nest.
 *
 * A cap exists because unbounded depth makes breadcrumb rendering, navigation menus
 * and recursive queries unbounded too. Three levels covers every realistic taxonomy
 * and keeps the ancestor walk cheap.
 */
const MAX_DEPTH = 3;

type CategoryRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  position: number;
  isActive: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: Date;
  _count?: { blogs: number };
  children?: CategoryRecord[];
};

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListCategoriesQueryDto): Promise<Paginated<CategoryResponse>> {
    const where: Record<string, unknown> = {};

    if (query.rootOnly) {
      where.parentId = null;
    } else if (query.parentId) {
      where.parentId = query.parentId;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { slug: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, categories] = await Promise.all([
      this.prisma.db.category.count({ where }),
      this.prisma.db.category.findMany({
        where,
        include: { _count: { select: { blogs: true } } },
        // Secondary sort on name keeps ordering stable when positions tie, so
        // pagination cannot show the same row on two pages.
        orderBy: [{ [query.sortBy]: query.sortOrder }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      categories.map((c) => this.toResponse(c)),
      total,
      query.page,
      query.limit,
    );
  }

  /**
   * Returns the full tree.
   *
   * Fetches every category in one query and assembles the hierarchy in memory rather
   * than recursing per level: a taxonomy is small and read constantly, so one query
   * beats N round trips to a pooled remote database.
   */
  async tree(): Promise<CategoryResponse[]> {
    const categories = await this.prisma.db.category.findMany({
      include: { _count: { select: { blogs: true } } },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });

    const byId = new Map<string, CategoryResponse>();
    const roots: CategoryResponse[] = [];

    for (const category of categories) {
      byId.set(category.id, { ...this.toResponse(category), children: [] });
    }

    for (const category of categories) {
      const node = byId.get(category.id);

      if (!node) {
        continue;
      }

      const parent = category.parentId ? byId.get(category.parentId) : undefined;

      if (parent) {
        parent.children?.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  }

  async findById(id: string): Promise<CategoryResponse> {
    const category = await this.prisma.db.category.findUnique({
      where: { id },
      include: { _count: { select: { blogs: true } } },
    });

    if (!category) {
      throw new ResourceNotFoundException('Category', id);
    }

    return this.toResponse(category);
  }

  async findBySlug(slug: string): Promise<CategoryResponse> {
    const category = await this.prisma.db.category.findFirst({
      where: { slug },
      include: { _count: { select: { blogs: true } } },
    });

    if (!category) {
      throw new ResourceNotFoundException('Category', slug);
    }

    return this.toResponse(category);
  }

  async create(dto: CreateCategoryDto): Promise<CategoryResponse> {
    if (dto.parentId) {
      await this.assertParentUsable(dto.parentId);
    }

    const slug = await this.resolveSlug(dto.slug ?? dto.name);

    const category = await this.prisma.db.category.create({
      data: {
        name: dto.name,
        slug,
        description: dto.description,
        parentId: dto.parentId,
        position: dto.position ?? 0,
        isActive: dto.isActive ?? true,
        seoTitle: dto.seoTitle,
        seoDescription: dto.seoDescription,
      },
      include: { _count: { select: { blogs: true } } },
    });

    return this.toResponse(category);
  }

  async update(id: string, dto: UpdateCategoryDto): Promise<CategoryResponse> {
    const existing = await this.prisma.db.category.findUnique({ where: { id } });

    if (!existing) {
      throw new ResourceNotFoundException('Category', id);
    }

    if (dto.parentId !== undefined && dto.parentId !== existing.parentId) {
      await this.assertReparentable(id, dto.parentId);
    }

    const slug =
      dto.slug && dto.slug !== existing.slug ? await this.resolveSlug(dto.slug, id) : undefined;

    const category = await this.prisma.db.category.update({
      where: { id },
      data: {
        name: dto.name,
        slug,
        description: dto.description,
        parentId: dto.parentId,
        position: dto.position,
        isActive: dto.isActive,
        seoTitle: dto.seoTitle,
        seoDescription: dto.seoDescription,
      },
      include: { _count: { select: { blogs: true } } },
    });

    return this.toResponse(category);
  }

  /**
   * Soft-deletes a category.
   *
   * Refuses when children or blogs still reference it. Cascading would silently take
   * content offline; reassigning automatically would guess at intent. Making the
   * caller resolve it first is the only option that cannot lose data by surprise.
   */
  async remove(id: string): Promise<void> {
    const category = await this.prisma.db.category.findUnique({
      where: { id },
      include: { _count: { select: { blogs: true, children: true } } },
    });

    if (!category) {
      throw new ResourceNotFoundException('Category', id);
    }

    if (category._count.children > 0) {
      throw new DependentResourcesExistException(
        'category',
        'sub-category',
        category._count.children,
      );
    }

    if (category._count.blogs > 0) {
      throw new DependentResourcesExistException('category', 'blog', category._count.blogs);
    }

    await this.prisma.db.category.delete({ where: { id } });
  }

  async restore(id: string): Promise<CategoryResponse> {
    const deleted = await this.prisma.category.findFirst({
      where: { id, deletedAt: { not: null } },
    });

    if (!deleted) {
      throw new ResourceNotFoundException('Deleted category', id);
    }

    const restored = await this.prisma.category.update({
      where: { id },
      data: { deletedAt: null },
      include: { _count: { select: { blogs: true } } },
    });

    return this.toResponse(restored);
  }

  // =========================================================================
  // Internals
  // =========================================================================

  private async resolveSlug(source: string, excludeId?: string): Promise<string> {
    const base = slugify(source);

    if (!base) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The name must contain at least one letter or digit',
        HttpStatus.BAD_REQUEST,
        [{ field: 'name', message: 'produces an empty slug' }],
      );
    }

    return generateUniqueSlug(source, async (candidate) => {
      const clash = await this.prisma.db.category.findFirst({
        where: { slug: candidate, ...(excludeId ? { id: { not: excludeId } } : {}) },
        select: { id: true },
      });

      return clash !== null;
    });
  }

  private async assertParentUsable(parentId: string): Promise<void> {
    const parent = await this.prisma.db.category.findUnique({ where: { id: parentId } });

    if (!parent) {
      throw new ResourceNotFoundException('Parent category', parentId);
    }

    const depth = await this.depthOf(parentId);

    if (depth + 1 >= MAX_DEPTH) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        `Categories may not nest more than ${MAX_DEPTH} levels deep`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        [{ field: 'parentId', message: 'would exceed the maximum depth' }],
      );
    }
  }

  /**
   * Validates a re-parent.
   *
   * The cycle check is the important part: setting a category's parent to one of its
   * own descendants would create a loop that makes the tree query, breadcrumbs and
   * any recursive traversal spin forever. The database cannot express this constraint,
   * so it is enforced here.
   */
  private async assertReparentable(id: string, parentId: string | null): Promise<void> {
    if (!parentId) {
      return;
    }

    if (parentId === id) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'A category cannot be its own parent',
        HttpStatus.UNPROCESSABLE_ENTITY,
        [{ field: 'parentId', message: 'must differ from the category itself' }],
      );
    }

    await this.assertParentUsable(parentId);

    if (await this.isDescendantOf(parentId, id)) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'A category cannot be moved beneath one of its own descendants',
        HttpStatus.UNPROCESSABLE_ENTITY,
        [{ field: 'parentId', message: 'would create a cycle' }],
      );
    }
  }

  /** Walks up from `candidate` looking for `ancestorId`. Bounded by MAX_DEPTH. */
  private async isDescendantOf(candidateId: string, ancestorId: string): Promise<boolean> {
    let current: string | null = candidateId;

    for (let step = 0; step <= MAX_DEPTH && current; step += 1) {
      if (current === ancestorId) {
        return true;
      }

      const parent: { parentId: string | null } | null = await this.prisma.db.category.findUnique({
        where: { id: current },
        select: { parentId: true },
      });

      current = parent?.parentId ?? null;
    }

    return false;
  }

  private async depthOf(id: string): Promise<number> {
    let depth = 0;
    let current: string | null = id;

    while (current && depth <= MAX_DEPTH) {
      const parent: { parentId: string | null } | null = await this.prisma.db.category.findUnique({
        where: { id: current },
        select: { parentId: true },
      });

      current = parent?.parentId ?? null;

      if (current) {
        depth += 1;
      }
    }

    return depth;
  }

  private toResponse(category: CategoryRecord): CategoryResponse {
    return {
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      parentId: category.parentId,
      position: category.position,
      isActive: category.isActive,
      seoTitle: category.seoTitle,
      seoDescription: category.seoDescription,
      blogCount: category._count?.blogs,
      createdAt: category.createdAt,
    };
  }
}
