import { HttpException, HttpStatus } from '@nestjs/common';

import { ErrorCode, type ErrorCodeValue } from '../constants/error-code.constant';
import { type ApiErrorDetail } from '../interfaces/api-response.interface';

/**
 * Base class for every error the domain raises deliberately.
 *
 * Carrying an explicit `code` alongside the HTTP status is what lets clients react
 * to *why* something failed rather than parsing prose: three different 409s
 * (`RESOURCE_ALREADY_EXISTS`, `INVALID_STATE_TRANSITION`, `DEPENDENT_RESOURCES_EXIST`)
 * demand three different UI responses.
 */
export class AppException extends HttpException {
  readonly code: ErrorCodeValue;
  readonly details?: ApiErrorDetail[];

  constructor(
    code: ErrorCodeValue,
    message: string,
    status: HttpStatus,
    details?: ApiErrorDetail[],
  ) {
    super({ code, message, details }, status);
    this.code = code;
    this.details = details;
  }
}

export class ResourceNotFoundException extends AppException {
  constructor(resource: string, identifier?: string) {
    super(
      ErrorCode.NOT_FOUND,
      identifier ? `${resource} '${identifier}' was not found` : `${resource} was not found`,
      HttpStatus.NOT_FOUND,
    );
  }
}

export class ResourceAlreadyExistsException extends AppException {
  constructor(resource: string, field: string, value: string) {
    super(
      ErrorCode.RESOURCE_EXISTS,
      `A ${resource} with this ${field} already exists`,
      HttpStatus.CONFLICT,
      [{ field, message: `'${value}' is already taken` }],
    );
  }
}

export class InvalidStateTransitionException extends AppException {
  constructor(resource: string, from: string, to: string) {
    super(
      ErrorCode.INVALID_STATE_TRANSITION,
      `A ${resource} cannot move from '${from}' to '${to}'`,
      HttpStatus.CONFLICT,
    );
  }
}

export class DependentResourcesExistException extends AppException {
  constructor(resource: string, dependent: string, count: number) {
    super(
      ErrorCode.DEPENDENCY_EXISTS,
      `This ${resource} still has ${count} ${dependent}(s) attached and cannot be removed`,
      HttpStatus.CONFLICT,
    );
  }
}

export class InsufficientPermissionsException extends AppException {
  constructor(required: string[]) {
    super(
      ErrorCode.INSUFFICIENT_PERMISSIONS,
      'You do not have permission to perform this action',
      HttpStatus.FORBIDDEN,
      required.map((permission) => ({ message: `requires '${permission}'` })),
    );
  }
}

export class BusinessRuleViolationException extends AppException {
  constructor(message: string, details?: ApiErrorDetail[]) {
    super(ErrorCode.UNPROCESSABLE, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
}
