import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Permissions } from '@common/constants/permission.constant';
import { ApiStandardResponse } from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { Public } from '@common/decorators/public.decorator';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import { SettingResponse, UpdateSettingsDto } from './dto/setting.dto';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller({ path: 'settings', version: '1' })
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('public')
  @Public()
  @ApiOperation({
    summary: 'Public settings',
    description:
      'Returns only settings explicitly flagged public, as a flat key/value map. ' +
      'Anything secret (SMTP credentials, API keys) is excluded by the query itself.',
  })
  async findPublic(): Promise<Record<string, unknown>> {
    return this.settings.findPublic();
  }

  @Get()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.SETTINGS_READ)
  @ApiOperation({ summary: 'All settings' })
  @ApiStandardResponse(SettingResponse, { isArray: true })
  findAll(): Promise<SettingResponse[]> {
    return this.settings.findAll();
  }

  @Get('group/:group')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.SETTINGS_READ)
  @ApiOperation({ summary: 'Settings in one group', description: 'general, blog, seo, mail…' })
  @ApiStandardResponse(SettingResponse, { isArray: true })
  findByGroup(@Param('group') group: string): Promise<SettingResponse[]> {
    return this.settings.findByGroup(group);
  }

  @Get(':key')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.SETTINGS_READ)
  @ApiOperation({ summary: 'One setting' })
  @ApiStandardResponse(SettingResponse)
  findOne(@Param('key') key: string): Promise<SettingResponse> {
    return this.settings.findByKey(key);
  }

  @Patch()
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.SETTINGS_UPDATE)
  @ApiOperation({
    summary: 'Update settings',
    description:
      'Accepts a map of key to value. Unknown keys are rejected, and each value is ' +
      'checked against the setting’s declared type. Applied in one transaction.',
  })
  @ApiStandardResponse(SettingResponse, { isArray: true })
  update(
    @Body() dto: UpdateSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SettingResponse[]> {
    return this.settings.update(dto, user.id);
  }
}
