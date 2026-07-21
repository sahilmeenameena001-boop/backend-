import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { type Request } from 'express';

import { ACCESS_TOKEN_COOKIE } from '@common/constants/cookie.constant';
import { ErrorCode } from '@common/constants/error-code.constant';
import { RequestContextStore } from '@common/context/request-context';
import { IS_PUBLIC_KEY } from '@common/decorators/public.decorator';
import { AppException } from '@common/exceptions/app.exception';
import { readCookie } from '@common/utils/cookie.util';
import { AppConfigService } from '@config/app-config.service';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type AccessTokenPayload,
  type AuthenticatedUser,
} from '../interfaces/jwt-payload.interface';

/**
 * Authenticates every request unless the route opts out with `@Public()`.
 *
 * Registered globally in `AuthModule`. The opt-out direction is the important part: a
 * developer who adds an endpoint and forgets to think about auth gets a protected
 * endpoint, not an open one. Every exemption is a visible decorator in the diff.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.extractToken(request);

    if (!token) {
      throw new AppException(
        ErrorCode.UNAUTHORIZED,
        'Authentication is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const payload = await this.verify(token);
    await this.assertNotInvalidatedByPasswordChange(payload);

    const user: AuthenticatedUser = {
      id: payload.sub,
      email: payload.email,
      roles: payload.roles,
      permissions: payload.permissions,
    };

    (request as Request & { user?: AuthenticatedUser }).user = user;
    // Makes the actor available to the logger and audit trail without threading it
    // through every service signature.
    RequestContextStore.setUserId(user.id);

    return true;
  }

  /**
   * Cookie first, then the `Authorization` header.
   *
   * Browsers get an httpOnly cookie, which JavaScript cannot read and therefore XSS
   * cannot exfiltrate. Mobile and service clients, which have no cookie jar, send a
   * bearer header. Preferring the cookie means a stale header cannot override the
   * session the browser actually holds.
   */
  private extractToken(request: Request): string | undefined {
    const fromCookie = readCookie(request, ACCESS_TOKEN_COOKIE);

    if (fromCookie) {
      return fromCookie;
    }

    const header = request.headers.authorization;

    if (header?.startsWith('Bearer ')) {
      return header.slice('Bearer '.length).trim() || undefined;
    }

    return undefined;
  }

  private async verify(token: string): Promise<AccessTokenPayload> {
    try {
      return await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.jwtAccess.secret,
      });
    } catch (error) {
      const expired = error instanceof Error && error.name === 'TokenExpiredError';

      // Distinguished so clients know to refresh rather than to prompt for a login.
      throw new AppException(
        expired ? ErrorCode.TOKEN_EXPIRED : ErrorCode.TOKEN_INVALID,
        expired ? 'Your session has expired' : 'Invalid authentication token',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  /**
   * Rejects access tokens minted before the user's last password change.
   *
   * Revoking refresh tokens alone leaves already-issued access tokens working until
   * they expire — up to fifteen minutes during which an attacker whose access the user
   * just tried to cut off still has it. Comparing `iat` against `passwordChangedAt`
   * closes that window without maintaining a token blocklist.
   */
  private async assertNotInvalidatedByPasswordChange(payload: AccessTokenPayload): Promise<void> {
    if (!payload.iat) {
      return;
    }

    const user = await this.prisma.db.user.findUnique({
      where: { id: payload.sub },
      select: { passwordChangedAt: true, status: true },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'This account is no longer active',
        HttpStatus.FORBIDDEN,
      );
    }

    if (!user.passwordChangedAt) {
      return;
    }

    // `iat` has second precision, so a token issued in the same second as the change
    // is treated as older to stay on the safe side.
    if (Math.floor(user.passwordChangedAt.getTime() / 1000) >= payload.iat) {
      throw new AppException(
        ErrorCode.TOKEN_INVALID,
        'Your session ended because the password was changed. Please sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }
}
