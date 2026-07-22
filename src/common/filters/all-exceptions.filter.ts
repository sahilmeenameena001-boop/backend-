import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Request, type Response } from 'express';
import { type Logger } from 'winston';

import { ErrorCode, type ErrorCodeValue } from '../constants/error-code.constant';
import { RequestContextStore } from '../context/request-context';
import { AppException } from '../exceptions/app.exception';
import { type ApiErrorDetail, type ApiErrorResponse } from '../interfaces/api-response.interface';

interface NormalisedError {
  status: number;
  code: ErrorCodeValue;
  message: string;
  details?: ApiErrorDetail[];
}

const SERVER_ERROR_THRESHOLD = 500;

/**
 * Default status-to-code mapping for framework exceptions that carry no code of
 * their own. Domain errors set their own code and never reach this table.
 */
const STATUS_TO_ERROR_CODE: Readonly<Record<number, ErrorCodeValue>> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.REQUEST_TIMEOUT]: ErrorCode.TIMEOUT,
  [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ErrorCode.PAYLOAD_TOO_LARGE,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ErrorCode.UNPROCESSABLE,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
};

/**
 * The single exit point for every failure in the application.
 *
 * Registering one catch-all filter guarantees that no code path can return an
 * unenveloped or framework-shaped error, and that internal details (stack traces,
 * driver messages, file paths) are never serialised to a client in production.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
    private readonly isProduction: boolean,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    // A failing health check is returned in Terminus' own shape. `@RawResponse` only
    // governs the success interceptor, so without this an unready instance would
    // answer its probe with our envelope — which Kubernetes, Docker healthchecks and
    // uptime monitors cannot parse, turning a degraded instance into an opaque one.
    if (this.isHealthCheckFailure(exception)) {
      const payload = (exception as HttpException).getResponse();

      response.status((exception as HttpException).getStatus()).json(payload);
      return;
    }

    const normalised = this.normalise(exception);

    // 5xx means we broke something and need the stack; 4xx is the client being told
    // "no", which is expected traffic and logged by the interceptor already.
    if (normalised.status >= SERVER_ERROR_THRESHOLD) {
      this.logger.error(`Unhandled exception: ${normalised.message}`, {
        context: 'ExceptionFilter',
        path: request.originalUrl,
        method: request.method,
        stack: exception instanceof Error ? exception.stack : undefined,
      });
    }

    const body: ApiErrorResponse = {
      success: false,
      error: {
        code: normalised.code,
        message: normalised.message,
        ...(normalised.details?.length ? { details: normalised.details } : {}),
      },
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
      requestId: RequestContextStore.getRequestId(),
    };

    response.status(normalised.status).json(body);
  }

  /** Recognises the `{ status, info, error, details }` document Terminus produces. */
  private isHealthCheckFailure(exception: unknown): boolean {
    if (!(exception instanceof HttpException)) {
      return false;
    }

    const payload = exception.getResponse();

    return (
      typeof payload === 'object' &&
      payload !== null &&
      'status' in payload &&
      'details' in payload &&
      (payload as { status: unknown }).status === 'error'
    );
  }

  private normalise(exception: unknown): NormalisedError {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof HttpException) {
      return this.fromHttpException(exception);
    }

    // Anything reaching here is a genuine bug. The real message goes to the logs;
    // the client gets a generic one so internals are not disclosed.
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ErrorCode.INTERNAL_ERROR,
      message: this.isProduction
        ? 'An unexpected error occurred'
        : exception instanceof Error
          ? exception.message
          : String(exception),
    };
  }

  private fromHttpException(exception: HttpException): NormalisedError {
    const status = exception.getStatus();
    const payload = exception.getResponse();

    if (typeof payload === 'string') {
      return { status, code: this.codeForStatus(status), message: payload };
    }

    const record = payload as Record<string, unknown>;

    // An AppException thrown through a boundary that rebuilt it, or a manually
    // constructed exception that already carries our contract.
    if (typeof record.code === 'string' && typeof record.message === 'string') {
      return {
        status,
        code: record.code as ErrorCodeValue,
        message: record.message,
        details: Array.isArray(record.details) ? (record.details as ApiErrorDetail[]) : undefined,
      };
    }

    // `ValidationPipe` reports failures as `message: string[]`.
    if (Array.isArray(record.message)) {
      return {
        status,
        code: ErrorCode.VALIDATION_ERROR,
        message: 'Request validation failed',
        details: (record.message as string[]).map((message) =>
          this.parseValidationMessage(message),
        ),
      };
    }

    return {
      status,
      code: this.codeForStatus(status),
      message: typeof record.message === 'string' ? record.message : exception.message,
    };
  }

  /**
   * class-validator emits `"title should not be empty"` — the field is the first
   * token. Splitting it out lets a form highlight the offending input directly
   * instead of dumping a sentence at the top of the page.
   */
  private parseValidationMessage(message: string): ApiErrorDetail {
    const field = message.split(' ')[0];

    return field && /^[A-Za-z_][\w.[\]]*$/.test(field) ? { field, message } : { message };
  }

  private codeForStatus(status: number): ErrorCodeValue {
    return (
      STATUS_TO_ERROR_CODE[status] ??
      (status >= SERVER_ERROR_THRESHOLD ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST)
    );
  }
}
