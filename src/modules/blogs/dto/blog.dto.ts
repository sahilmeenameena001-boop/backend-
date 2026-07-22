import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';

import { PaginationQueryDto } from '@common/dto/pagination-query.dto';

export enum BlogStatusDto {
  DRAFT = 'DRAFT',
  SCHEDULED = 'SCHEDULED',
  PUBLISHED = 'PUBLISHED',
  ARCHIVED = 'ARCHIVED',
}

/** Allowlist: this value reaches Prisma's `orderBy`. */
const SORTABLE = [
  'createdAt',
  'updatedAt',
  'publishedAt',
  'title',
  'viewCount',
  'readingTimeMinutes',
];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const toBoolean = ({ value }: { value: unknown }) => value === true || value === 'true';

export class ListBlogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SORTABLE, default: 'createdAt' })
  @IsOptional()
  @IsIn(SORTABLE)
  sortBy: string = 'createdAt';

  @ApiPropertyOptional({ enum: BlogStatusDto })
  @IsOptional()
  @IsEnum(BlogStatusDto)
  status?: BlogStatusDto;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Filter by tag slug.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  tag?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  authorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isFeatured?: boolean;

  @ApiPropertyOptional({ description: 'Published on or after this date.' })
  @IsOptional()
  @IsDateString()
  publishedFrom?: string;

  @ApiPropertyOptional({ description: 'Published on or before this date.' })
  @IsOptional()
  @IsDateString()
  publishedTo?: string;

  @ApiPropertyOptional({
    description: 'Show soft-deleted blogs instead of live ones. Requires blog:restore.',
    default: false,
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  trash?: boolean;
}

class BlogContentFields {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  excerpt?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  featuredImageId?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 20, example: ['typescript', 'nestjs'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  seoTitle?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  seoDescription?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  seoKeywords?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(500)
  canonicalUrl?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(500)
  ogImageUrl?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowComments?: boolean;
}

export class CreateBlogDto extends BlogContentFields {
  @ApiProperty({ maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(trim)
  title!: string;

  @ApiProperty({ description: 'Markdown or rich-text source. Sanitised on write.' })
  @IsString()
  @IsNotEmpty()
  content!: string;

  @ApiPropertyOptional({ description: 'Derived from the title when omitted. Must be unique.' })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  @Transform(trim)
  slug?: string;
}

/**
 * Status is absent here on purpose.
 *
 * Lifecycle changes go through the dedicated transition endpoints so the state machine
 * and its side effects cannot be bypassed by a PATCH that simply writes a new value.
 */
export class UpdateBlogDto extends BlogContentFields {
  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(trim)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  content?: string;

  @ApiPropertyOptional({ description: 'Changing this breaks existing published URLs.' })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  @Transform(trim)
  slug?: string;
}

export class ScheduleBlogDto {
  @ApiProperty({
    description: 'When to publish. Must be in the future.',
    type: String,
    format: 'date-time',
  })
  @IsDateString()
  @Type(() => String)
  scheduledFor!: string;
}

export class BlogIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  id!: string;
}

export class BlogAuthorSummary {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;
}

export class BlogResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ nullable: true })
  excerpt!: string | null;

  @ApiPropertyOptional({ description: 'Omitted from list responses to keep payloads small.' })
  content?: string;

  @ApiPropertyOptional()
  contentHtml?: string;

  @ApiProperty({ enum: BlogStatusDto })
  status!: string;

  @ApiProperty({ description: 'MANUAL or AI_GENERATED.' })
  source!: string;

  @ApiProperty({ type: BlogAuthorSummary })
  author!: BlogAuthorSummary;

  @ApiProperty({ nullable: true })
  category!: { id: string; name: string; slug: string } | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ nullable: true })
  featuredImageUrl!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  publishedAt!: Date | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  scheduledFor!: Date | null;

  @ApiProperty()
  readingTimeMinutes!: number;

  @ApiProperty()
  wordCount!: number;

  @ApiProperty()
  viewCount!: number;

  @ApiProperty()
  isFeatured!: boolean;

  @ApiProperty({ nullable: true })
  seoTitle!: string | null;

  @ApiProperty({ nullable: true })
  seoDescription!: string | null;

  @ApiProperty({ nullable: true })
  canonicalUrl!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  deletedAt!: Date | null;
}
