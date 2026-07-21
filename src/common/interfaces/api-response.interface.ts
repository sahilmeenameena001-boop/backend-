/**
 * The response contract every client codes against.
 *
 * Success and failure share the envelope shape and are discriminated by `success`,
 * so a consumer can branch on one field instead of inferring intent from the HTTP
 * status. `requestId` is echoed in both so a user-reported failure maps directly to
 * a log line.
 */

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta | Record<string, unknown>;
  timestamp: string;
  path: string;
  requestId?: string;
}

export interface ApiErrorDetail {
  /** Field path for validation failures, e.g. `title` or `seo.description`. */
  field?: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    /** Stable machine-readable code — clients branch on this, never on the message. */
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  timestamp: string;
  path: string;
  requestId?: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

/** Marks a handler's return value as already enveloped, so the interceptor leaves it alone. */
export interface Paginated<T> {
  items: T[];
  meta: PaginationMeta;
}
