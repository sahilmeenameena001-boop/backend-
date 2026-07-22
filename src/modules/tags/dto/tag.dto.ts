import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { PaginationQueryDto } from '@common/dto/pagination-query.dto';

const SORTABLE = ['name', 'createdAt', 'updatedAt'];

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ListTagsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SORTABLE, default: 'name' })
  @IsOptional()
  @IsIn(SORTABLE)
  sortBy: string = 'name';
}

export class CreateTagDto {
  @ApiProperty({ example: 'typescript' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Transform(trim)
  name!: string;

  @ApiPropertyOptional({ description: 'Derived from the name when omitted.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Transform(trim)
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateTagDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Transform(trim)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Transform(trim)
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class MergeTagDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The tag to keep. The tag being merged is deleted once its blogs are moved.',
  })
  @IsUUID('4')
  targetId!: string;
}

export class TagIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  id!: string;
}

export class TagResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiPropertyOptional({ description: 'Number of blogs carrying this tag.' })
  blogCount?: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}
