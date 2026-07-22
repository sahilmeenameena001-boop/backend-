import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmptyObject, IsObject } from 'class-validator';

export class UpdateSettingsDto {
  @ApiProperty({
    description: 'Map of setting key to new value. Only existing keys are accepted.',
    example: { 'site.title': 'My CMS', 'blog.postsPerPage': 12 },
    type: 'object',
    additionalProperties: true,
  })
  @IsObject()
  @IsNotEmptyObject()
  settings!: Record<string, unknown>;
}

export class SettingResponse {
  @ApiProperty()
  key!: string;

  @ApiProperty({ description: 'Typed according to `type`.' })
  value!: unknown;

  @ApiProperty()
  type!: string;

  @ApiProperty()
  group!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ nullable: true })
  description!: string | null;

  @ApiProperty({ description: 'Public settings are served to the website without a token.' })
  isPublic!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}
