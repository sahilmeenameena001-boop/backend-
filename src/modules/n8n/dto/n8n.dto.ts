import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import { PaginationQueryDto } from '@common/dto/pagination-query.dto';

export enum GenerationStatusDto {
  PENDING = 'PENDING',
  RUNNING = 'RUNNING',
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED',
  RETRYING = 'RETRYING',
  CANCELLED = 'CANCELLED',
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class TriggerGenerationDto {
  @ApiProperty({ description: 'What the workflow should write about.', maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  @Transform(trim)
  topic!: string;

  @ApiPropertyOptional({ description: 'Category to file the resulting draft under.' })
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ description: 'Extra instructions passed through to the workflow.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}

/**
 * Inbound payload from n8n.
 *
 * Validated exactly as strictly as any browser-facing DTO. A workflow is an external
 * system that can be misconfigured or compromised; that it holds a shared secret makes
 * it authenticated, not trusted.
 */
export class ReceiveGenerationDto {
  @ApiProperty({ description: 'Must match the key sent with the trigger.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(trim)
  title!: string;

  @ApiProperty({ description: 'Generated body. Sanitised before storage.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500_000)
  content!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  excerpt?: string;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  seoDescription?: string;

  @ApiPropertyOptional({ description: 'n8n execution id, for cross-referencing.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;
}

export class ReportFailureDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  idempotencyKey!: string;

  @ApiProperty({ maxLength: 2000 })
  @IsString()
  @MaxLength(2000)
  error!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;
}

export class ListGenerationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: GenerationStatusDto })
  @IsOptional()
  @IsEnum(GenerationStatusDto)
  status?: GenerationStatusDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  workflowId?: string;
}

export class GenerationIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  id!: string;
}

export class GenerationLogResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ nullable: true })
  externalId!: string | null;

  @ApiProperty()
  workflowId!: string;

  @ApiProperty()
  idempotencyKey!: string;

  @ApiProperty({ enum: GenerationStatusDto })
  status!: string;

  @ApiProperty({ nullable: true })
  topic!: string | null;

  @ApiProperty({ nullable: true, format: 'uuid', description: 'The draft this run produced.' })
  blogId!: string | null;

  @ApiProperty()
  attempts!: number;

  @ApiProperty({ nullable: true })
  lastError!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  startedAt!: Date | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  completedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}
