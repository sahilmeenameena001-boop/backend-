import { Injectable } from '@nestjs/common';

import { CacheKeys, CacheService } from '@infrastructure/cache/cache.service';
import { BlogStatus } from '@infrastructure/prisma/generated/client';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type DashboardOverview,
  type PublishingPoint,
  type TopBlog,
  type AuthorStat,
} from './dto/dashboard.dto';

/** Short TTL: the dashboard should feel live, but need not be transactionally exact. */
const OVERVIEW_TTL_SECONDS = 60;
const SERIES_TTL_SECONDS = 300;

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Headline counts.
   *
   * Every count is issued concurrently rather than sequentially: these are independent
   * queries, and against a pooled remote database the round-trip latency dominates, so
   * running them in series would make the dashboard's first paint several times slower.
   */
  async overview(): Promise<DashboardOverview> {
    return this.cache.wrap(CacheKeys.dashboardOverview(), OVERVIEW_TTL_SECONDS, async () => {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const [
        totalBlogs,
        published,
        drafts,
        scheduled,
        archived,
        trashed,
        totalUsers,
        activeUsers,
        categories,
        tags,
        media,
        views,
        recentBlogs,
        aiGenerated,
      ] = await Promise.all([
        this.prisma.db.blog.count(),
        this.prisma.db.blog.count({ where: { status: BlogStatus.PUBLISHED } }),
        this.prisma.db.blog.count({ where: { status: BlogStatus.DRAFT } }),
        this.prisma.db.blog.count({ where: { status: BlogStatus.SCHEDULED } }),
        this.prisma.db.blog.count({ where: { status: BlogStatus.ARCHIVED } }),
        this.prisma.blog.count({ where: { deletedAt: { not: null } } }),
        this.prisma.db.user.count(),
        this.prisma.db.user.count({ where: { status: 'ACTIVE' } }),
        this.prisma.db.category.count(),
        this.prisma.db.tag.count(),
        this.prisma.db.media.count(),
        this.prisma.db.blog.aggregate({ _sum: { viewCount: true } }),
        this.prisma.db.blog.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
        this.prisma.db.blog.count({ where: { source: 'AI_GENERATED' } }),
      ]);

      return {
        blogs: { total: totalBlogs, published, drafts, scheduled, archived, trashed },
        content: { categories, tags, media },
        users: { total: totalUsers, active: activeUsers },
        engagement: { totalViews: views._sum.viewCount ?? 0 },
        activity: { blogsLast30Days: recentBlogs, aiGenerated },
      };
    });
  }

  /**
   * Publications per day.
   *
   * Grouping is done in the database and the gaps filled here: a day with no posts
   * produces no row, and a chart with missing days renders a misleading line.
   */
  async publishingTrend(days = 30): Promise<PublishingPoint[]> {
    return this.cache.wrap(CacheKeys.dashboardTimeSeries(days), SERIES_TTL_SECONDS, async () => {
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      since.setUTCHours(0, 0, 0, 0);

      const blogs = await this.prisma.db.blog.findMany({
        where: { publishedAt: { gte: since }, status: BlogStatus.PUBLISHED },
        select: { publishedAt: true },
      });

      const counts = new Map<string, number>();

      for (const blog of blogs) {
        if (!blog.publishedAt) {
          continue;
        }

        const key = blog.publishedAt.toISOString().slice(0, 10);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }

      const series: PublishingPoint[] = [];

      for (let offset = 0; offset < days; offset += 1) {
        const date = new Date(since);
        date.setUTCDate(date.getUTCDate() + offset);

        const key = date.toISOString().slice(0, 10);
        series.push({ date: key, count: counts.get(key) ?? 0 });
      }

      return series;
    });
  }

  async topBlogs(limit = 10): Promise<TopBlog[]> {
    const blogs = await this.prisma.db.blog.findMany({
      where: { status: BlogStatus.PUBLISHED },
      select: {
        id: true,
        title: true,
        slug: true,
        viewCount: true,
        publishedAt: true,
        author: { select: { firstName: true, lastName: true } },
      },
      orderBy: { viewCount: 'desc' },
      take: limit,
    });

    return blogs.map((blog) => ({
      id: blog.id,
      title: blog.title,
      slug: blog.slug,
      viewCount: blog.viewCount,
      publishedAt: blog.publishedAt,
      authorName: `${blog.author.firstName} ${blog.author.lastName}`.trim(),
    }));
  }

  /**
   * Author leaderboard.
   *
   * `groupBy` returns author ids and counts in one query; names are then fetched in a
   * single `IN` lookup. Fetching each author individually would be a textbook N+1.
   */
  async topAuthors(limit = 10): Promise<AuthorStat[]> {
    const grouped = await this.prisma.db.blog.groupBy({
      by: ['authorId'],
      where: { status: BlogStatus.PUBLISHED },
      _count: { _all: true },
      _sum: { viewCount: true },
      orderBy: { _count: { authorId: 'desc' } },
      take: limit,
    });

    if (grouped.length === 0) {
      return [];
    }

    const authors = await this.prisma.db.user.findMany({
      where: { id: { in: grouped.map((row) => row.authorId) } },
      select: { id: true, firstName: true, lastName: true, avatarUrl: true },
    });

    const byId = new Map(authors.map((author) => [author.id, author]));

    return grouped.flatMap((row) => {
      const author = byId.get(row.authorId);

      return author
        ? [
            {
              id: author.id,
              name: `${author.firstName} ${author.lastName}`.trim(),
              avatarUrl: author.avatarUrl,
              publishedCount: row._count._all,
              totalViews: row._sum.viewCount ?? 0,
            },
          ]
        : [];
    });
  }

  /** Content breakdown by category, for the pie chart. */
  async categoryBreakdown(): Promise<{ name: string; slug: string; count: number }[]> {
    const categories = await this.prisma.db.category.findMany({
      select: {
        name: true,
        slug: true,
        _count: { select: { blogs: true } },
      },
      orderBy: { name: 'asc' },
    });

    return categories
      .map((category) => ({
        name: category.name,
        slug: category.slug,
        count: category._count.blogs,
      }))
      .filter((entry) => entry.count > 0);
  }

  /** Invalidates cached analytics after a change that would visibly alter them. */
  async invalidate(): Promise<void> {
    await this.cache.delByPrefix(CacheKeys.dashboard());
  }
}
