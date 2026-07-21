import { applyDecorators, type Type } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, ApiResponse, getSchemaPath } from '@nestjs/swagger';

/**
 * Documents the standard envelope in Swagger.
 *
 * `@nestjs/swagger` infers the handler's return type, which is the *inner* payload —
 * it has no way to know an interceptor wraps it. Without this the published schema
 * would describe a response shape clients never actually receive.
 */

const envelopeProperties = {
  success: { type: 'boolean', example: true },
  timestamp: { type: 'string', format: 'date-time' },
  path: { type: 'string', example: '/api/v1/blogs' },
  requestId: { type: 'string', format: 'uuid' },
} as const;

export function ApiStandardResponse<TModel extends Type<unknown>>(
  model: TModel,
  options: { isArray?: boolean; description?: string } = {},
) {
  const dataSchema = options.isArray
    ? { type: 'array', items: { $ref: getSchemaPath(model) } }
    : { $ref: getSchemaPath(model) };

  return applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      description: options.description,
      schema: {
        type: 'object',
        required: ['success', 'data', 'timestamp', 'path'],
        properties: { ...envelopeProperties, data: dataSchema },
      },
    }),
  );
}

export function ApiPaginatedResponse<TModel extends Type<unknown>>(
  model: TModel,
  options: { description?: string } = {},
) {
  return applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      description: options.description,
      schema: {
        type: 'object',
        required: ['success', 'data', 'meta', 'timestamp', 'path'],
        properties: {
          ...envelopeProperties,
          data: { type: 'array', items: { $ref: getSchemaPath(model) } },
          meta: {
            type: 'object',
            properties: {
              page: { type: 'integer', example: 1 },
              limit: { type: 'integer', example: 20 },
              total: { type: 'integer', example: 137 },
              totalPages: { type: 'integer', example: 7 },
              hasNextPage: { type: 'boolean', example: true },
              hasPreviousPage: { type: 'boolean', example: false },
            },
          },
        },
      },
    }),
  );
}

/**
 * Documents the error envelope for a given status.
 *
 * Named `ApiFailureResponse` rather than `ApiErrorResponse` so it does not collide with
 * the `ApiErrorResponse` *type* that describes the same payload to consumers.
 */
export function ApiFailureResponse(status: number, code: string, description: string) {
  return ApiResponse({
    status,
    description,
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: false },
        error: {
          type: 'object',
          properties: {
            code: { type: 'string', example: code },
            message: { type: 'string' },
            details: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field: { type: 'string' },
                  message: { type: 'string' },
                },
              },
            },
          },
        },
        timestamp: { type: 'string', format: 'date-time' },
        path: { type: 'string' },
        requestId: { type: 'string', format: 'uuid' },
      },
    },
  });
}
