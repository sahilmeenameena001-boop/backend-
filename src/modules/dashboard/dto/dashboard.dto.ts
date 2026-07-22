import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class TrendQueryDto {
  @ApiPropertyOptional({ minimum: 7, maximum: 365, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(365)
  days: number = 30;
}

export class TopQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;
}

export class DashboardOverview {
  @ApiProperty({
    example: { total: 120, published: 80, drafts: 25, scheduled: 5, archived: 8, trashed: 2 },
  })
  blogs!: {
    total: number;
    published: number;
    drafts: number;
    scheduled: number;
    archived: number;
    trashed: number;
  };

  @ApiProperty({ example: { categories: 8, tags: 42, media: 310 } })
  content!: { categories: number; tags: number; media: number };

  @ApiProperty({ example: { total: 14, active: 12 } })
  users!: { total: number; active: number };

  @ApiProperty({ example: { totalViews: 48213 } })
  engagement!: { totalViews: number };

  @ApiProperty({ example: { blogsLast30Days: 17, aiGenerated: 34 } })
  activity!: { blogsLast30Days: number; aiGenerated: number };
}

export class PublishingPoint {
  @ApiProperty({ example: '2026-07-14', description: 'UTC date, ISO 8601.' })
  date!: string;

  @ApiProperty({ example: 3 })
  count!: number;
}

export class TopBlog {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  viewCount!: number;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  publishedAt!: Date | null;

  @ApiProperty()
  authorName!: string;
}

export class AuthorStat {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;

  @ApiProperty()
  publishedCount!: number;

  @ApiProperty()
  totalViews!: number;
}

export class CategoryBreakdown {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  count!: number;
}
