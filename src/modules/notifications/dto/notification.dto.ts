import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';

import { PaginationQueryDto } from '@common/dto/pagination-query.dto';

export enum NotificationTypeDto {
  INFO = 'INFO',
  SUCCESS = 'SUCCESS',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  BLOG_PUBLISHED = 'BLOG_PUBLISHED',
  BLOG_SCHEDULED = 'BLOG_SCHEDULED',
  BLOG_GENERATED = 'BLOG_GENERATED',
  USER_MENTIONED = 'USER_MENTIONED',
  SYSTEM = 'SYSTEM',
}

export class ListNotificationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ enum: NotificationTypeDto })
  @IsOptional()
  @IsEnum(NotificationTypeDto)
  type?: NotificationTypeDto;
}

export class NotificationIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  id!: string;
}

export class NotificationResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: NotificationTypeDto })
  type!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ nullable: true, description: 'Arbitrary payload for deep-linking.' })
  data!: unknown;

  @ApiProperty({ nullable: true })
  actionUrl!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  readAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}
