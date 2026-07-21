import { BadRequestException, type ValidationError } from '@nestjs/common';

import { ErrorCode } from '../constants/error-code.constant';
import { type ApiErrorDetail } from '../interfaces/api-response.interface';

/**
 * Turns class-validator errors into the standard error contract.
 *
 * Nest's default flattens failures into `string[]`, discarding the `property` field.
 * Recovering the field name then means parsing the message text, which breaks the
 * moment a constraint carries a custom message that does not begin with the property
 * name — a password rule reading "Password must be at least 12 characters" yields a
 * field of `"Password"`, capitalised and wrong. Building the details from the
 * structured errors keeps the real property name, including for nested objects.
 */
export function validationExceptionFactory(errors: ValidationError[]): BadRequestException {
  return new BadRequestException({
    code: ErrorCode.VALIDATION_ERROR,
    message: 'Request validation failed',
    details: flatten(errors),
  });
}

function flatten(errors: ValidationError[], parentPath = ''): ApiErrorDetail[] {
  const details: ApiErrorDetail[] = [];

  for (const error of errors) {
    // Dotted path so a client can map `seo.description` back to the right input.
    const path = parentPath ? `${parentPath}.${error.property}` : error.property;

    for (const message of Object.values(error.constraints ?? {})) {
      details.push({ field: path, message });
    }

    if (error.children?.length) {
      details.push(...flatten(error.children, path));
    }
  }

  return details;
}
