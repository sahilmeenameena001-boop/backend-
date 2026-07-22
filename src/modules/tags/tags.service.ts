import { HttpStatus, Injectable } from '@nestjs/common';

import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException, ResourceNotFoundException } from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { generateUniqueSlug, slugify } from '@common/utils/slug.util';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type CreateTagDto,
  type ListTagsQueryDto,
  type TagResponse,
  type UpdateTagDto,
} from './dto/tag.dto';

type TagRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: Date;
  _count?: { blogs: number };
};

@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListTagsQueryDto): Promise<Paginated<TagResponse>> {
    const where = query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' as const } },
            { slug: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [total, tags] = await Promise.all([
      this.prisma.db.tag.count({ where }),
      this.prisma.db.tag.findMany({
        where,
        include: { _count: { select: { blogs: true } } },
        orderBy: { [query.sortBy]: query.sortOrder },
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      tags.map((tag) => this.toResponse(tag)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Most-used tags, for the tag cloud and editor autocomplete. */
  async popular(limit = 20): Promise<TagResponse[]> {
    const tags = await this.prisma.db.tag.findMany({
      include: { _count: { select: { blogs: true } } },
      orderBy: { blogs: { _count: 'desc' } },
      take: limit,
    });

    return tags.map((tag) => this.toResponse(tag));
  }

  async findById(id: string): Promise<TagResponse> {
    const tag = await this.prisma.db.tag.findUnique({
      where: { id },
      include: { _count: { select: { blogs: true } } },
    });

    if (!tag) {
      throw new ResourceNotFoundException('Tag', id);
    }

    return this.toResponse(tag);
  }

  async create(dto: CreateTagDto): Promise<TagResponse> {
    const name = dto.name.toLowerCase();

    // Tags are matched case-insensitively so "TypeScript" and "typescript" do not
    // become two entries that split the same content across two archive pages.
    const existing = await this.prisma.db.tag.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      include: { _count: { select: { blogs: true } } },
    });

    if (existing) {
      return this.toResponse(existing);
    }

    const tag = await this.prisma.db.tag.create({
      data: {
        name,
        slug: await this.resolveSlug(dto.slug ?? name),
        description: dto.description,
      },
      include: { _count: { select: { blogs: true } } },
    });

    return this.toResponse(tag);
  }

  async update(id: string, dto: UpdateTagDto): Promise<TagResponse> {
    const existing = await this.prisma.db.tag.findUnique({ where: { id } });

    if (!existing) {
      throw new ResourceNotFoundException('Tag', id);
    }

    const slug =
      dto.slug && dto.slug !== existing.slug ? await this.resolveSlug(dto.slug, id) : undefined;

    const tag = await this.prisma.db.tag.update({
      where: { id },
      data: {
        name: dto.name?.toLowerCase(),
        slug,
        description: dto.description,
      },
      include: { _count: { select: { blogs: true } } },
    });

    return this.toResponse(tag);
  }

  /**
   * Deletes a tag.
   *
   * Unlike categories this does not refuse when blogs reference it: a tag carries no
   * structural meaning, so removing it simply removes a label. The join rows cascade.
   */
  async remove(id: string): Promise<void> {
    const tag = await this.prisma.db.tag.findUnique({ where: { id } });

    if (!tag) {
      throw new ResourceNotFoundException('Tag', id);
    }

    await this.prisma.db.tag.delete({ where: { id } });
  }

  /**
   * Merges one tag into another.
   *
   * Duplicate tags are the normal failure mode of free-text tagging ("js" and
   * "javascript"), and the fix has to move the content rather than delete it. Runs in
   * a transaction so a failure cannot leave blogs detached from both tags.
   */
  async merge(sourceId: string, targetId: string): Promise<TagResponse> {
    if (sourceId === targetId) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'A tag cannot be merged into itself',
        HttpStatus.BAD_REQUEST,
        [{ field: 'targetId', message: 'must differ from the source tag' }],
      );
    }

    const [source, target] = await Promise.all([
      this.prisma.db.tag.findUnique({ where: { id: sourceId } }),
      this.prisma.db.tag.findUnique({ where: { id: targetId } }),
    ]);

    if (!source) {
      throw new ResourceNotFoundException('Tag', sourceId);
    }

    if (!target) {
      throw new ResourceNotFoundException('Target tag', targetId);
    }

    const links = await this.prisma.blogTag.findMany({
      where: { tagId: sourceId },
      select: { blogId: true },
    });

    await this.prisma.$transaction([
      // skipDuplicates matters: a blog already carrying both tags would otherwise
      // violate the composite primary key and abort the whole merge.
      this.prisma.blogTag.createMany({
        data: links.map((link) => ({ blogId: link.blogId, tagId: targetId })),
        skipDuplicates: true,
      }),
      this.prisma.blogTag.deleteMany({ where: { tagId: sourceId } }),
      this.prisma.tag.update({ where: { id: sourceId }, data: { deletedAt: new Date() } }),
    ]);

    return this.findById(targetId);
  }

  /** Resolves tag names to ids, creating any that do not exist. Used by the blog editor. */
  async resolveOrCreate(names: string[]): Promise<{ id: string; name: string }[]> {
    const normalised = [...new Set(names.map((name) => name.trim().toLowerCase()))].filter(Boolean);

    if (normalised.length === 0) {
      return [];
    }

    const existing = await this.prisma.db.tag.findMany({
      where: { name: { in: normalised } },
      select: { id: true, name: true },
    });

    const found = new Set(existing.map((tag) => tag.name));
    const missing = normalised.filter((name) => !found.has(name));
    const created: { id: string; name: string }[] = [];

    for (const name of missing) {
      const tag = await this.prisma.db.tag.create({
        data: { name, slug: await this.resolveSlug(name) },
        select: { id: true, name: true },
      });

      created.push(tag);
    }

    return [...existing, ...created];
  }

  private async resolveSlug(source: string, excludeId?: string): Promise<string> {
    if (!slugify(source)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The tag name must contain at least one letter or digit',
        HttpStatus.BAD_REQUEST,
        [{ field: 'name', message: 'produces an empty slug' }],
      );
    }

    return generateUniqueSlug(
      source,
      async (candidate) => {
        const clash = await this.prisma.db.tag.findFirst({
          where: { slug: candidate, ...(excludeId ? { id: { not: excludeId } } : {}) },
          select: { id: true },
        });

        return clash !== null;
      },
      { maxLength: 60 },
    );
  }

  private toResponse(tag: TagRecord): TagResponse {
    return {
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      description: tag.description,
      blogCount: tag._count?.blogs,
      createdAt: tag.createdAt,
    };
  }
}
