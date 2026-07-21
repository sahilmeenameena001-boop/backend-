import { createHash, randomUUID } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException } from '@common/exceptions/app.exception';
import { AppConfigService } from '@config/app-config.service';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type AccessTokenPayload,
  type RefreshTokenPayload,
  type TokenPair,
} from '../interfaces/jwt-payload.interface';

interface IssueContext {
  userAgent?: string;
  ipAddress?: string;
}

/**
 * Issues, rotates and revokes tokens.
 *
 * The design goal is that a stolen refresh token is usable at most once, and that its
 * use is detectable. Rotation alone does not achieve that — without reuse detection an
 * attacker who steals a token and refreshes before the victim simply takes over the
 * session silently.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  /**
   * Refresh tokens are stored as SHA-256 digests rather than plaintext.
   *
   * SHA-256 rather than Argon2 is deliberate here: the token is 256 bits of
   * cryptographic randomness inside a signed JWT, not a low-entropy human password,
   * so there is nothing to brute-force and a slow KDF would only add latency to every
   * refresh. The hash exists so a database leak yields no usable tokens.
   */
  private digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Issues a brand-new token pair and opens a fresh rotation family. */
  async issue(
    payload: Omit<AccessTokenPayload, 'iat' | 'exp'>,
    context: IssueContext = {},
  ): Promise<TokenPair> {
    return this.issueInFamily(payload, randomUUID(), context);
  }

  private async issueInFamily(
    payload: Omit<AccessTokenPayload, 'iat' | 'exp'>,
    family: string,
    context: IssueContext,
  ): Promise<TokenPair> {
    const access = this.config.jwtAccess;
    const refresh = this.config.jwtRefresh;
    const jti = randomUUID();

    const accessToken = await this.jwt.signAsync(payload, {
      secret: access.secret,
      expiresIn: access.expiresIn,
    });

    const refreshPayload: Omit<RefreshTokenPayload, 'iat' | 'exp'> = {
      sub: payload.sub,
      family,
      jti,
    };

    const refreshToken = await this.jwt.signAsync(refreshPayload, {
      secret: refresh.secret,
      expiresIn: refresh.expiresIn,
    });

    // The row's expiry mirrors the JWT's, so revocation state can be cleaned up
    // without decoding tokens.
    const decoded = this.jwt.decode<{ exp?: number } | null>(refreshToken);
    const expiresAt = decoded?.exp
      ? new Date(decoded.exp * 1000)
      : new Date(Date.now() + refresh.expiresIn * 1000);

    await this.prisma.refreshToken.create({
      data: {
        id: jti,
        userId: payload.sub,
        tokenHash: this.digest(refreshToken),
        family,
        expiresAt,
        userAgent: context.userAgent?.slice(0, 500),
        ipAddress: context.ipAddress?.slice(0, 45),
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: this.secondsUntil(this.jwt.decode<{ exp?: number } | null>(accessToken)?.exp),
    };
  }

  /**
   * Validates a refresh token and rotates it.
   *
   * Returns the stored row so the caller can re-read the user's current roles rather
   * than trusting claims minted at login.
   */
  async rotate(
    token: string,
    buildPayload: (userId: string) => Promise<Omit<AccessTokenPayload, 'iat' | 'exp'>>,
    context: IssueContext = {},
  ): Promise<TokenPair> {
    const payload = await this.verifyRefresh(token);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.digest(token) },
    });

    // A validly signed token with no stored row was already rotated away and its row
    // pruned, or was minted against a different database. Treat as replay.
    if (!stored) {
      await this.revokeFamily(payload.family, 'unknown token presented');
      throw this.invalidToken();
    }

    if (stored.revokedAt) {
      // The critical case: this token was already consumed. Either an attacker is
      // replaying a stolen token, or the legitimate user is replaying one that was
      // intercepted. Both mean the family is compromised, so every token in it dies —
      // the thief loses access, and the user is forced to log in again.
      await this.revokeFamily(stored.family, 'reuse of a consumed refresh token');

      this.logger.warn('Refresh token reuse detected — family revoked', {
        context: 'TokenService',
        userId: stored.userId,
        family: stored.family,
        ipAddress: context.ipAddress,
      });

      throw new AppException(
        ErrorCode.TOKEN_REUSED,
        'This session has been ended for security reasons. Please sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new AppException(
        ErrorCode.TOKEN_EXPIRED,
        'Your session has expired. Please sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const next = await this.issueInFamily(
      await buildPayload(stored.userId),
      stored.family,
      context,
    );

    // Consume the presented token only after the replacement exists, so a failure
    // midway cannot leave the user with no valid token at all.
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: {
        revokedAt: new Date(),
        replacedByTokenId: this.jwt.decode<RefreshTokenPayload | null>(next.refreshToken)?.jti,
      },
    });

    return next;
  }

  /** Ends one session — the logout path. */
  async revoke(token: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: this.digest(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Ends every session for a user — logout-everywhere, and after a password change. */
  async revokeAllForUser(userId: string, reason: string): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    if (count > 0) {
      this.logger.info('Revoked all refresh tokens for user', {
        context: 'TokenService',
        userId,
        count,
        reason,
      });
    }

    return count;
  }

  private async revokeFamily(family: string, reason: string): Promise<void> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { family, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    if (count > 0) {
      this.logger.warn('Revoked refresh token family', {
        context: 'TokenService',
        family,
        count,
        reason,
      });
    }
  }

  private async verifyRefresh(token: string): Promise<RefreshTokenPayload> {
    try {
      return await this.jwt.verifyAsync<RefreshTokenPayload>(token, {
        secret: this.config.jwtRefresh.secret,
      });
    } catch {
      throw this.invalidToken();
    }
  }

  private invalidToken(): AppException {
    return new AppException(
      ErrorCode.TOKEN_INVALID,
      'Your session is no longer valid. Please sign in again.',
      HttpStatus.UNAUTHORIZED,
    );
  }

  private secondsUntil(exp: number | undefined): number {
    return exp ? Math.max(0, exp - Math.floor(Date.now() / 1000)) : 0;
  }

  /** Removes expired and long-revoked rows. Called by a scheduled job in Phase 5. */
  async pruneExpired(olderThanDays = 30): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);

    const { count } = await this.prisma.refreshToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { lt: cutoff } }],
      },
    });

    return count;
  }
}
