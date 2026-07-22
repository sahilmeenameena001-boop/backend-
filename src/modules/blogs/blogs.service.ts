import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { Permissions } from '@common/constants/permission.constant';
import {
  AppException,
  InvalidStateTransitionException,
  ResourceNotFoundException,
} from '@common/exceptions/app.exception';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { paginate } from '@common/utils/pagination.util';
import { calculateReadingStats } from '@common/utils/reading-time.util';
import { buildExcerpt, sanitizeContent, stripHtml } from '@common/utils/sanitize.util';
import { generateUniqueSlug, slugify } from '@common/utils/slug.util';
import { BlogStatus } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';
import { TagsService } from '@modules/tags/tags.service';

import { canTransition, transitionEffects } from './blog-status.machine';
import {
  type BlogResponse,
  type CreateBlogDto,
  type ListBlogsQueryDto,
  type UpdateBlogDto,
} from './dto/blog.dto';

const BLOG_INCLUDE = {
  author: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
  category: { select: { id: true, name: true, slug: true } },
  tags: { include: { tag: { select: { name: true } } } },
  featuredImage: { select: { url: true } },
} as const;

type BlogRecord = {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content: string;
  contentHtml: string | null;
  status: BlogStatus;
  source: string;
  publishedAt: Date | null;
  scheduledFor: Date | null;
  readingTimeMinutes: number;
  wordCount: number;
  viewCount: number;
  isFeatured: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  canonicalUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  authorId: string;
  author: { id: string; firstName: string; lastName: string; avatarUrl: string | null };
  category: { id: string; name: string; slug: string } | null;
  tags: { tag: { name: string } }[];
  featuredImage: { url: string } | null;
};

@Injectable()
export class BlogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tags: TagsService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // =========================================================================
  // Reading
  // =========================================================================

  /**
   * Lists blogs for the dashboard.
   *
   * Visibility is scoped by permission: without `blog:read_all` a caller sees only
   * published posts plus their own drafts. Applying this in the query rather than
   * filtering afterwards means an unauthorised row never leaves the database.
   */
  async list(query: ListBlogsQueryDto, user: AuthenticatedUser): Promise<Paginated<BlogResponse>> {
    const where = this.buildFilter(query, user);

    const [total, blogs] = await Promise.all([
      this.prisma.blog.count({ where }),
      this.prisma.blog.findMany({
        where,
        include: BLOG_INCLUDE,
        // Secondary sort on id keeps ordering total, so a row cannot appear on two pages.
        orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      blogs.map((blog) => this.toResponse(blog, { includeContent: false })),
      total,
      query.page,
      query.limit,
    );
  }

  /** Public listing: published posts only, no authentication. */
  async listPublic(query: ListBlogsQueryDto): Promise<Paginated<BlogResponse>> {
    const where: Record<string, unknown> = {
      deletedAt: null,
      status: BlogStatus.PUBLISHED,
      // Guards against a scheduled post whose worker has not run yet becoming visible
      // early because its status was flipped by hand.
      publishedAt: { lte: new Date() },
    };

    this.applyContentFilters(where, query);

    const [total, blogs] = await Promise.all([
      this.prisma.blog.count({ where }),
      this.prisma.blog.findMany({
        where,
        include: BLOG_INCLUDE,
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
    ]);

    return paginate(
      blogs.map((blog) => this.toResponse(blog, { includeContent: false })),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string, user: AuthenticatedUser): Promise<BlogResponse> {
    const blog = await this.prisma.blog.findFirst({
      where: { id, deletedAt: null },
      include: BLOG_INCLUDE,
    });

    if (!blog) {
      throw new ResourceNotFoundException('Blog', id);
    }

    this.assertCanView(blog, user);

    return this.toResponse(blog, { includeContent: true });
  }

  /**
   * Public lookup by slug.
   *
   * Increments the view counter with a bare `update`, which is a single atomic SQL
   * increment — reading the count and writing it back would lose views under
   * concurrency, which on a popular post is most of them.
   */
  async findPublicBySlug(slug: string): Promise<BlogResponse> {
    const blog = await this.prisma.blog.findFirst({
      where: {
        slug,
        deletedAt: null,
        status: BlogStatus.PUBLISHED,
        publishedAt: { lte: new Date() },
      },
      include: BLOG_INCLUDE,
    });

    if (!blog) {
      throw new ResourceNotFoundException('Blog', slug);
    }

    await this.prisma.blog.update({
      where: { id: blog.id },
      data: { viewCount: { increment: 1 } },
    });

    return this.toResponse(blog, { includeContent: true });
  }

  // =========================================================================
  // Writing
  // =========================================================================

  async create(dto: CreateBlogDto, user: AuthenticatedUser): Promise<BlogResponse> {
    await this.assertCategoryExists(dto.categoryId);

    const contentHtml = sanitizeContent(dto.content);
    const stats = calculateReadingStats(dto.content);
    const tagIds = dto.tags ? await this.tags.resolveOrCreate(dto.tags) : [];

    const blog = await this.prisma.blog.create({
      data: {
        title: dto.title,
        slug: await this.resolveSlug(dto.slug ?? dto.title),
        content: dto.content,
        contentHtml,
        excerpt: dto.excerpt ? stripHtml(dto.excerpt) : buildExcerpt(dto.content),
        status: BlogStatus.DRAFT,
        authorId: user.id,
        categoryId: dto.categoryId,
        featuredImageId: dto.featuredImageId,
        readingTimeMinutes: stats.readingTimeMinutes,
        wordCount: stats.wordCount,
        seoTitle: dto.seoTitle ? stripHtml(dto.seoTitle) : null,
        seoDescription: dto.seoDescription
          ? stripHtml(dto.seoDescription)
          : buildExcerpt(dto.content, 160),
        seoKeywords: dto.seoKeywords,
        canonicalUrl: dto.canonicalUrl,
        ogImageUrl: dto.ogImageUrl,
        isFeatured: dto.isFeatured ?? false,
        allowComments: dto.allowComments ?? true,
        tags: { create: tagIds.map((tag) => ({ tagId: tag.id })) },
      },
      include: BLOG_INCLUDE,
    });

    this.logger.info('Blog created', { context: 'BlogsService', blogId: blog.id, userId: user.id });

    return this.toResponse(blog, { includeContent: true });
  }

  async update(id: string, dto: UpdateBlogDto, user: AuthenticatedUser): Promise<BlogResponse> {
    const existing = await this.prisma.blog.findFirst({
      where: { id, deletedAt: null },
      include: BLOG_INCLUDE,
    });

    if (!existing) {
      throw new ResourceNotFoundException('Blog', id);
    }

    this.assertCanEdit(existing, user);
    await this.assertCategoryExists(dto.categoryId);

    const contentChanged = dto.content !== undefined && dto.content !== existing.content;
    const stats = contentChanged && dto.content ? calculateReadingStats(dto.content) : undefined;

    const blog = await this.prisma.blog.update({
      where: { id },
      data: {
        title: dto.title,
        slug:
          dto.slug && dto.slug !== existing.slug ? await this.resolveSlug(dto.slug, id) : undefined,
        content: dto.content,
        contentHtml: dto.content !== undefined ? sanitizeContent(dto.content) : undefined,
        excerpt: dto.excerpt !== undefined ? stripHtml(dto.excerpt) : undefined,
        categoryId: dto.categoryId,
        featuredImageId: dto.featuredImageId,
        readingTimeMinutes: stats?.readingTimeMinutes,
        wordCount: stats?.wordCount,
        seoTitle: dto.seoTitle !== undefined ? stripHtml(dto.seoTitle) : undefined,
        seoDescription:
          dto.seoDescription !== undefined ? stripHtml(dto.seoDescription) : undefined,
        seoKeywords: dto.seoKeywords,
        canonicalUrl: dto.canonicalUrl,
        ogImageUrl: dto.ogImageUrl,
        isFeatured: dto.isFeatured,
        allowComments: dto.allowComments,
        ...(dto.tags ? { tags: { deleteMany: {}, create: await this.tagLinks(dto.tags) } } : {}),
      },
      include: BLOG_INCLUDE,
    });

    return this.toResponse(blog, { includeContent: true });
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  async transition(
    id: string,
    to: BlogStatus,
    user: AuthenticatedUser,
    options: { scheduledFor?: Date } = {},
  ): Promise<BlogResponse> {
    const existing = await this.prisma.blog.findFirst({
      where: { id, deletedAt: null },
      include: BLOG_INCLUDE,
    });

    if (!existing) {
      throw new ResourceNotFoundException('Blog', id);
    }

    this.assertCanEdit(existing, user);

    const from = existing.status;

    if (!canTransition(from, to)) {
      throw new InvalidStateTransitionException('blog', from, to);
    }

    if (to === BlogStatus.SCHEDULED) {
      if (!options.scheduledFor) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'A publication date is required when scheduling',
          HttpStatus.BAD_REQUEST,
          [{ field: 'scheduledFor', message: 'is required' }],
        );
      }

      if (options.scheduledFor.getTime() <= Date.now()) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          'The publication date must be in the future',
          HttpStatus.BAD_REQUEST,
          [{ field: 'scheduledFor', message: 'must be in the future' }],
        );
      }
    }

    // Publishing an empty post is almost always a mistake, and it is visible to the
    // public the moment it happens.
    if (to === BlogStatus.PUBLISHED && existing.content.trim().length === 0) {
      throw new AppException(
        ErrorCode.UNPROCESSABLE,
        'A blog cannot be published without content',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const blog = await this.prisma.blog.update({
      where: { id },
      data: {
        status: to,
        ...transitionEffects(from, to, { scheduledFor: options.scheduledFor }),
      },
      include: BLOG_INCLUDE,
    });

    this.logger.info('Blog status changed', {
      context: 'BlogsService',
      blogId: id,
      from,
      to,
      userId: user.id,
    });

    return this.toResponse(blog, { includeContent: true });
  }

  async remove(id: string, user: AuthenticatedUser): Promise<void> {
    const blog = await this.prisma.blog.findFirst({ where: { id, deletedAt: null } });

    if (!blog) {
      throw new ResourceNotFoundException('Blog', id);
    }

    this.assertCanDelete(blog, user);

    await this.prisma.blog.update({ where: { id }, data: { deletedAt: new Date() } });

    this.logger.info('Blog soft-deleted', { context: 'BlogsService', blogId: id, userId: user.id });
  }

  async restore(id: string, user: AuthenticatedUser): Promise<BlogResponse> {
    const blog = await this.prisma.blog.findFirst({
      where: { id, deletedAt: { not: null } },
      include: BLOG_INCLUDE,
    });

    if (!blog) {
      throw new ResourceNotFoundException('Deleted blog', id);
    }

    const restored = await this.prisma.blog.update({
      where: { id },
      data: {
        deletedAt: null,
        // Restored content returns as a draft rather than straight back to the live
        // site — whatever prompted the deletion should be reviewed first.
        status: BlogStatus.DRAFT,
        archivedAt: null,
        scheduledFor: null,
      },
      include: BLOG_INCLUDE,
    });

    this.logger.info('Blog restored', { context: 'BlogsService', blogId: id, userId: user.id });

    return this.toResponse(restored, { includeContent: true });
  }

  /** Irreversible. Gated on `blog:purge`, which only SUPER_ADMIN holds. */
  async purge(id: string, user: AuthenticatedUser): Promise<void> {
    const blog = await this.prisma.blog.findFirst({ where: { id, deletedAt: { not: null } } });

    if (!blog) {
      throw new ResourceNotFoundException('Deleted blog', id);
    }

    await this.prisma.blog.delete({ where: { id } });

    this.logger.warn('Blog permanently deleted', {
      context: 'BlogsService',
      blogId: id,
      userId: user.id,
    });
  }

  /**
   * Publishes every scheduled post whose time has come.
   *
   * Driven by a BullMQ repeatable job in Phase 5. Written as a single query rather
   * than per-post so a backlog cannot take proportionally longer to clear.
   */
  async publishDue(now = new Date()): Promise<number> {
    const due = await this.prisma.blog.findMany({
      where: { status: BlogStatus.SCHEDULED, scheduledFor: { lte: now }, deletedAt: null },
      select: { id: true },
    });

    if (due.length === 0) {
      return 0;
    }

    const { count } = await this.prisma.blog.updateMany({
      where: { id: { in: due.map((blog) => blog.id) } },
      data: { status: BlogStatus.PUBLISHED, publishedAt: now, scheduledFor: null },
    });

    this.logger.info('Published scheduled blogs', { context: 'BlogsService', count });

    return count;
  }

  // =========================================================================
  // Internals
  // =========================================================================

  private buildFilter(query: ListBlogsQueryDto, user: AuthenticatedUser): Record<string, unknown> {
    const where: Record<string, unknown> = {
      deletedAt: query.trash ? { not: null } : null,
    };

    if (!user.permissions.includes(Permissions.BLOG_READ_ALL)) {
      // Published posts, plus anything this user wrote.
      where.OR = [{ status: BlogStatus.PUBLISHED }, { authorId: user.id }];
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.authorId) {
      where.authorId = query.authorId;
    }

    this.applyContentFilters(where, query);

    return where;
  }

  private applyContentFilters(where: Record<string, unknown>, query: ListBlogsQueryDto): void {
    if (query.categoryId) {
      where.categoryId = query.categoryId;
    }

    if (query.tag) {
      where.tags = { some: { tag: { slug: query.tag } } };
    }

    if (query.isFeatured !== undefined) {
      where.isFeatured = query.isFeatured;
    }

    if (query.publishedFrom || query.publishedTo) {
      where.publishedAt = {
        ...(query.publishedFrom ? { gte: new Date(query.publishedFrom) } : {}),
        ...(query.publishedTo ? { lte: new Date(query.publishedTo) } : {}),
      };
    }

    if (query.search) {
      // Prisma parameterises `contains`, so the term cannot inject SQL. Postgres
      // full-text ranking is a Phase 7 optimisation; this is correct but unranked.
      const term = query.search;

      where.AND = [
        {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { excerpt: { contains: term, mode: 'insensitive' } },
            { content: { contains: term, mode: 'insensitive' } },
          ],
        },
      ];
    }
  }

  private assertCanView(blog: BlogRecord, user: AuthenticatedUser): void {
    if (blog.status === BlogStatus.PUBLISHED) {
      return;
    }

    if (blog.authorId === user.id || user.permissions.includes(Permissions.BLOG_READ_ALL)) {
      return;
    }

    // Reported as "not found" rather than "forbidden": confirming that a draft exists
    // at a given id leaks the existence of unpublished work.
    throw new ResourceNotFoundException('Blog', blog.id);
  }

  private assertCanEdit(blog: BlogRecord, user: AuthenticatedUser): void {
    if (blog.authorId === user.id || user.permissions.includes(Permissions.BLOG_UPDATE_ANY)) {
      return;
    }

    throw new AppException(
      ErrorCode.INSUFFICIENT_PERMISSIONS,
      'You may only edit your own blogs',
      HttpStatus.FORBIDDEN,
    );
  }

  /** Takes only what it needs, so callers need not load the full relation graph. */
  private assertCanDelete(blog: { authorId: string }, user: AuthenticatedUser): void {
    if (blog.authorId === user.id || user.permissions.includes(Permissions.BLOG_DELETE_ANY)) {
      return;
    }

    throw new AppException(
      ErrorCode.INSUFFICIENT_PERMISSIONS,
      'You may only delete your own blogs',
      HttpStatus.FORBIDDEN,
    );
  }

  private async assertCategoryExists(categoryId?: string): Promise<void> {
    if (!categoryId) {
      return;
    }

    const category = await this.prisma.db.category.findUnique({
      where: { id: categoryId },
      select: { id: true },
    });

    if (!category) {
      throw new ResourceNotFoundException('Category', categoryId);
    }
  }

  private async tagLinks(names: string[]): Promise<{ tagId: string }[]> {
    const tags = await this.tags.resolveOrCreate(names);

    return tags.map((tag) => ({ tagId: tag.id }));
  }

  private async resolveSlug(source: string, excludeId?: string): Promise<string> {
    if (!slugify(source)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The title must contain at least one letter or digit',
        HttpStatus.BAD_REQUEST,
        [{ field: 'title', message: 'produces an empty slug' }],
      );
    }

    return generateUniqueSlug(
      source,
      async (candidate) => {
        const clash = await this.prisma.blog.findFirst({
          where: { slug: candidate, ...(excludeId ? { id: { not: excludeId } } : {}) },
          select: { id: true },
        });

        return clash !== null;
      },
      { maxLength: 280 },
    );
  }

  private toResponse(blog: BlogRecord, options: { includeContent: boolean }): BlogResponse {
    return {
      id: blog.id,
      title: blog.title,
      slug: blog.slug,
      excerpt: blog.excerpt,
      // Full content is omitted from list responses: a page of 20 posts would
      // otherwise ship megabytes of markup the list view never renders.
      ...(options.includeContent
        ? { content: blog.content, contentHtml: blog.contentHtml ?? undefined }
        : {}),
      status: blog.status,
      source: blog.source,
      author: blog.author,
      category: blog.category,
      tags: blog.tags.map((link) => link.tag.name),
      featuredImageUrl: blog.featuredImage?.url ?? null,
      publishedAt: blog.publishedAt,
      scheduledFor: blog.scheduledFor,
      readingTimeMinutes: blog.readingTimeMinutes,
      wordCount: blog.wordCount,
      viewCount: blog.viewCount,
      isFeatured: blog.isFeatured,
      seoTitle: blog.seoTitle,
      seoDescription: blog.seoDescription,
      canonicalUrl: blog.canonicalUrl,
      createdAt: blog.createdAt,
      updatedAt: blog.updatedAt,
      deletedAt: blog.deletedAt,
    };
  }
}
