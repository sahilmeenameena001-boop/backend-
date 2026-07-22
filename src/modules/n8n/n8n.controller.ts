import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Permissions } from '@common/constants/permission.constant';
import {
  ApiFailureResponse,
  ApiPaginatedResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { RequirePermissions } from '@common/decorators/permissions.decorator';
import { Public } from '@common/decorators/public.decorator';
import { type Paginated } from '@common/interfaces/api-response.interface';
import { type AuthenticatedUser } from '@modules/auth/interfaces/jwt-payload.interface';

import {
  GenerationIdParamDto,
  GenerationLogResponse,
  ListGenerationsQueryDto,
  ReceiveGenerationDto,
  ReportFailureDto,
  TriggerGenerationDto,
} from './dto/n8n.dto';
import { N8nSignatureGuard } from './n8n-signature.guard';
import { N8nService } from './n8n.service';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER } from './webhook-signature';

@ApiTags('n8n Integration')
@Controller({ path: 'n8n', version: '1' })
export class N8nController {
  constructor(private readonly n8n: N8nService) {}

  // ---- Dashboard-facing ----

  @Post('generate')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.INTEGRATION_TRIGGER)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Request an AI-generated blog',
    description:
      'Returns immediately with a generation log id. Delivery to n8n happens in the ' +
      'background with signed payloads and exponential backoff; poll the log or wait ' +
      'for the callback.',
  })
  @ApiStandardResponse(GenerationLogResponse)
  @ApiFailureResponse(503, 'EXTERNAL_SERVICE_ERROR', 'The integration is not configured')
  trigger(
    @Body() dto: TriggerGenerationDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<GenerationLogResponse> {
    return this.n8n.trigger(dto, user);
  }

  @Get('generations')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.INTEGRATION_READ)
  @ApiOperation({ summary: 'List generation runs' })
  @ApiPaginatedResponse(GenerationLogResponse)
  list(@Query() query: ListGenerationsQueryDto): Promise<Paginated<GenerationLogResponse>> {
    return this.n8n.list(query);
  }

  @Get('generations/:id')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.INTEGRATION_READ)
  @ApiOperation({ summary: 'Inspect one generation run' })
  @ApiStandardResponse(GenerationLogResponse)
  findOne(@Param() params: GenerationIdParamDto): Promise<GenerationLogResponse> {
    return this.n8n.findById(params.id);
  }

  @Post('generations/:id/retry')
  @ApiBearerAuth('access-token')
  @RequirePermissions(Permissions.INTEGRATION_TRIGGER)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry a failed run',
    description: 'Re-sends the original request under a new idempotency key.',
  })
  @ApiStandardResponse(GenerationLogResponse)
  @ApiFailureResponse(409, 'INVALID_STATE_TRANSITION', 'The run already produced a blog')
  retry(
    @Param() params: GenerationIdParamDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<GenerationLogResponse> {
    return this.n8n.retry(params.id, user);
  }

  // ---- Inbound webhooks ----

  /**
   * Public in the sense that no user session exists — n8n is a machine. Authentication
   * is by HMAC signature over the raw body plus a timestamp, enforced by the guard.
   */
  @Post('webhooks/generation')
  @Public()
  @UseGuards(N8nSignatureGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiHeader({
    name: SIGNATURE_HEADER,
    description: 'HMAC-SHA256 of `timestamp.body`.',
    required: true,
  })
  @ApiHeader({
    name: TIMESTAMP_HEADER,
    description: 'Unix seconds. Bounds replay.',
    required: true,
  })
  @ApiOperation({
    summary: 'Receive generated content from n8n',
    description:
      'Requires a valid signature. The idempotency key makes a retried delivery safe: ' +
      'a duplicate returns the original result rather than creating a second post. ' +
      'Content lands as a DRAFT unless blog.autoPublishAiContent is switched on.',
  })
  @ApiStandardResponse(GenerationLogResponse)
  @ApiFailureResponse(401, 'WEBHOOK_SIGNATURE_INVALID', 'Missing, stale or incorrect signature')
  receive(@Body() dto: ReceiveGenerationDto): Promise<GenerationLogResponse> {
    return this.n8n.receiveGeneration(dto);
  }

  @Post('webhooks/failure')
  @Public()
  @UseGuards(N8nSignatureGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: SIGNATURE_HEADER, required: true })
  @ApiHeader({ name: TIMESTAMP_HEADER, required: true })
  @ApiOperation({
    summary: 'Report a workflow-side failure',
    description: 'Marks the run failed, so it does not sit at RUNNING indefinitely.',
  })
  @ApiStandardResponse(GenerationLogResponse)
  reportFailure(@Body() dto: ReportFailureDto): Promise<GenerationLogResponse> {
    return this.n8n.reportFailure(dto);
  }
}
