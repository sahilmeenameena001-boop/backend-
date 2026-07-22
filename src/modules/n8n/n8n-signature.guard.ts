import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Inject,
} from '@nestjs/common';
import { type Request } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException } from '@common/exceptions/app.exception';
import { AppConfigService } from '@config/app-config.service';

import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from './webhook-signature';

/**
 * Authenticates inbound webhooks by HMAC signature.
 *
 * These endpoints are `@Public()` — n8n has no user session — so this guard is the
 * only thing standing between the open internet and an endpoint that creates content.
 * It must be applied to every inbound route.
 */
@Injectable()
export class N8nSignatureGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    const settings = this.config.n8n;

    // Refuses rather than waving requests through when unconfigured. An integration
    // that silently accepts unsigned webhooks because a secret is missing is worse
    // than one that is switched off.
    if (!settings.isConfigured) {
      throw new AppException(
        ErrorCode.EXTERNAL_SERVICE_ERROR,
        'The n8n integration is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    // The signature covers the exact bytes received. Re-serialising the parsed body
    // would produce different bytes for the same JSON — key order, spacing and
    // number formatting all differ — and every signature would fail.
    const raw = request.rawBody;

    if (!raw) {
      throw new AppException(
        ErrorCode.WEBHOOK_SIGNATURE_INVALID,
        'The request body could not be verified',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = verifySignature({
      secret: this.config.n8nSecret,
      signature: request.get(SIGNATURE_HEADER),
      timestamp: request.get(TIMESTAMP_HEADER),
      body: raw.toString('utf8'),
      toleranceSeconds: settings.signatureToleranceSeconds,
    });

    if (!result.valid) {
      this.logger.warn('Rejected an n8n webhook', {
        context: 'N8nSignatureGuard',
        reason: result.reason,
        ipAddress: request.ip,
        path: request.originalUrl,
      });

      // The reason is logged but never returned: telling a caller whether the failure
      // was a stale timestamp or a bad signature helps them iterate towards a forgery.
      throw new AppException(
        ErrorCode.WEBHOOK_SIGNATURE_INVALID,
        'Invalid webhook signature',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return true;
  }
}
