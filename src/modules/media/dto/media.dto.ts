import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '@common/dto/pagination-query.dto';

export enum MediaTypeDto {
  IMAGE = 'IMAGE',
  VIDEO = 'VIDEO',
  AUDIO = 'AUDIO',
  DOCUMENT = 'DOCUMENT',
  OTHER = 'OTHER',
}

const SORTABLE = ['createdAt', 'size', 'originalName'];

export class ListMediaQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SORTABLE, default: 'createdAt' })
  @IsOptional()
  @IsIn(SORTABLE)
  sortBy: string = 'createdAt';

  @ApiPropertyOptional({ enum: MediaTypeDto })
  @IsOptional()
  @IsEnum(MediaTypeDto)
  type?: MediaTypeDto;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  uploadedById?: string;
}

export class UpdateMediaDto {
  @ApiPropertyOptional({ description: 'Alternative text, required for accessibility.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  altText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  caption?: string;
}

export class MediaIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  id!: string;
}

export class MediaResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  filename!: string;

  @ApiProperty()
  originalName!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty({ enum: MediaTypeDto })
  type!: string;

  @ApiProperty({ description: 'Size in bytes.' })
  size!: number;

  @ApiProperty()
  url!: string;

  @ApiProperty({ nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ nullable: true })
  width!: number | null;

  @ApiProperty({ nullable: true })
  height!: number | null;

  @ApiProperty({ nullable: true })
  altText!: string | null;

  @ApiProperty({ nullable: true })
  caption!: string | null;

  @ApiProperty({ format: 'uuid' })
  uploadedById!: string;

  @ApiPropertyOptional({ description: 'How many blogs use this as their featured image.' })
  usageCount?: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}
