/** Claims carried by the access token. */
export interface AccessTokenPayload {
  /** Subject — the user id. */
  sub: string;
  email: string;
  roles: string[];
  /**
   * Permissions are embedded so authorisation needs no database round trip per
   * request. The cost is staleness: a revoked permission stays effective until the
   * access token expires, which is why access tokens are short-lived.
   */
  permissions: string[];
  /** Issued-at, in seconds. Compared against the user's `passwordChangedAt`. */
  iat?: number;
  exp?: number;
}

/**
 * Claims carried by the refresh token.
 *
 * Deliberately minimal: a refresh token is long-lived, so it should assert identity
 * and nothing else. Roles and permissions are re-read from the database on refresh,
 * which is what makes a revoked role take effect within one access-token lifetime.
 */
export interface RefreshTokenPayload {
  sub: string;
  /** Rotation family, used to detect replay of a consumed token. */
  family: string;
  /** Identifies the stored token row, so reuse can be traced. */
  jti: string;
  iat?: number;
  exp?: number;
}

/** The authenticated principal attached to a request by the auth guard. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Access-token lifetime in seconds, so clients can schedule a refresh. */
  expiresIn: number;
}
