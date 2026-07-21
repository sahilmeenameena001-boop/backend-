import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { type Logger } from 'winston';

import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException } from '@common/exceptions/app.exception';
import { AppConfigService } from '@config/app-config.service';
import { MailService } from '@infrastructure/mail/mail.service';
import {
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
} from '@infrastructure/mail/mail.templates';
import { PrismaService } from '@infrastructure/prisma/prisma.service';

import {
  type AuthSessionResponse,
  type AuthUserResponse,
  type ChangePasswordDto,
  type LoginDto,
  type RegisterDto,
  type ResetPasswordDto,
} from '../dto/auth.dto';
import { type AccessTokenPayload } from '../interfaces/jwt-payload.interface';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

interface RequestContext {
  userAgent?: string;
  ipAddress?: string;
}

/** Shape returned when a user is loaded with everything needed to build a token. */
type UserWithRoles = {
  id: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  roles: { role: { name: string; permissions: { permission: { name: string } }[] } }[];
};

const USER_WITH_ROLES = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
} as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly mail: MailService,
    private readonly config: AppConfigService,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  // =========================================================================
  // Registration and login
  // =========================================================================

  async register(dto: RegisterDto, context: RequestContext): Promise<AuthSessionResponse> {
    const existing = await this.prisma.db.user.findUnique({ where: { email: dto.email } });

    if (existing) {
      // Registration is the one endpoint where account existence cannot be hidden —
      // the address either can or cannot be registered. Rate limiting is what keeps
      // this from becoming a bulk enumeration oracle.
      throw new AppException(
        ErrorCode.RESOURCE_EXISTS,
        'An account with this email already exists',
        HttpStatus.CONFLICT,
        [{ field: 'email', message: 'is already registered' }],
      );
    }

    const { token, hash, expiresAt } = this.createSingleUseToken();

    const user = await this.prisma.db.user.create({
      data: {
        email: dto.email,
        password: await this.passwords.hash(dto.password),
        firstName: dto.firstName,
        lastName: dto.lastName,
        emailVerificationToken: hash,
        emailVerificationExpires: expiresAt,
      },
      include: USER_WITH_ROLES,
    });

    await this.sendVerificationEmail(user.email, user.firstName, token);

    this.logger.info('User registered', { context: 'AuthService', userId: user.id });

    return this.buildSession(user, context);
  }

  async login(dto: LoginDto, context: RequestContext): Promise<AuthSessionResponse> {
    const user = await this.prisma.db.user.findUnique({
      where: { email: dto.email },
      include: USER_WITH_ROLES,
    });

    if (!user) {
      // Spend comparable time to a real verification so response latency does not
      // reveal whether the address is registered.
      await this.passwords.burnTime();
      await this.recordFailedLogin(dto.email, context, 'unknown email');
      throw this.invalidCredentials();
    }

    const valid = await this.passwords.verify(user.password, dto.password);

    if (!valid) {
      await this.recordFailedLogin(dto.email, context, 'wrong password', user.id);
      throw this.invalidCredentials();
    }

    // Status is checked only after the password is verified. Reporting "account
    // suspended" to anyone who submits the address would confirm it exists.
    if (user.status !== 'ACTIVE') {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'This account is not active. Please contact an administrator.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (this.config.requireEmailVerification && !user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.EMAIL_NOT_VERIFIED,
        'Please confirm your email address before signing in.',
        HttpStatus.FORBIDDEN,
      );
    }

    await this.prisma.db.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    this.logger.info('User signed in', { context: 'AuthService', userId: user.id });

    return this.buildSession(user, context);
  }

  // =========================================================================
  // Session lifecycle
  // =========================================================================

  async refresh(refreshToken: string, context: RequestContext) {
    const tokens = await this.tokens.rotate(
      refreshToken,
      // Claims are rebuilt from the database on every refresh, so a role revoked
      // mid-session takes effect within one access-token lifetime.
      (userId) => this.buildPayloadFor(userId),
      context,
    );

    return tokens;
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) {
      await this.tokens.revoke(refreshToken);
    }
    // A logout with no token still succeeds: the client's goal is to end the session,
    // and returning an error would leave it unsure whether to clear local state.
  }

  async logoutAll(userId: string): Promise<number> {
    return this.tokens.revokeAllForUser(userId, 'user signed out everywhere');
  }

  // =========================================================================
  // Password management
  // =========================================================================

  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.db.user.findUnique({ where: { email } });

    // Always returns success. Reporting "no such account" turns this endpoint into a
    // free membership oracle for any address an attacker cares to try.
    if (!user || user.status !== 'ACTIVE') {
      this.logger.info('Password reset requested for unknown or inactive account', {
        context: 'AuthService',
        email,
      });

      return;
    }

    const { token, hash, expiresAt } = this.createSingleUseToken();

    await this.prisma.db.user.update({
      where: { id: user.id },
      data: { passwordResetToken: hash, passwordResetExpires: expiresAt },
    });

    await this.mail.send(
      passwordResetEmail({
        to: user.email,
        name: user.firstName,
        url: `${this.config.appUrl}/reset-password?token=${token}`,
        expiresInMinutes: this.config.authTokenTtlMinutes,
      }),
    );
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const user = await this.findBySingleUseToken('passwordResetToken', dto.token);

    if (!user || !user.passwordResetExpires || user.passwordResetExpires.getTime() < Date.now()) {
      throw new AppException(
        ErrorCode.TOKEN_INVALID,
        'This reset link is invalid or has expired. Please request a new one.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.db.user.update({
      where: { id: user.id },
      data: {
        password: await this.passwords.hash(dto.password),
        // Cleared so the link cannot be replayed.
        passwordResetToken: null,
        passwordResetExpires: null,
        passwordChangedAt: new Date(),
      },
    });

    // Anyone who held a session from before the reset — including whoever prompted the
    // reset — is signed out.
    await this.tokens.revokeAllForUser(user.id, 'password reset');

    await this.mail.send(passwordChangedEmail({ to: user.email, name: user.firstName }));

    this.logger.info('Password reset completed', { context: 'AuthService', userId: user.id });
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.db.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw this.invalidCredentials();
    }

    if (!(await this.passwords.verify(user.password, dto.currentPassword))) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        'The current password is incorrect',
        HttpStatus.BAD_REQUEST,
        [{ field: 'currentPassword', message: 'is incorrect' }],
      );
    }

    if (await this.passwords.verify(user.password, dto.password)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'The new password must be different from the current one',
        HttpStatus.BAD_REQUEST,
        [{ field: 'password', message: 'must differ from the current password' }],
      );
    }

    await this.prisma.db.user.update({
      where: { id: userId },
      data: {
        password: await this.passwords.hash(dto.password),
        passwordChangedAt: new Date(),
      },
    });

    await this.tokens.revokeAllForUser(userId, 'password changed');
    await this.mail.send(passwordChangedEmail({ to: user.email, name: user.firstName }));

    this.logger.info('Password changed', { context: 'AuthService', userId });
  }

  // =========================================================================
  // Email verification
  // =========================================================================

  async verifyEmail(token: string): Promise<void> {
    const user = await this.findBySingleUseToken('emailVerificationToken', token);

    if (
      !user ||
      !user.emailVerificationExpires ||
      user.emailVerificationExpires.getTime() < Date.now()
    ) {
      throw new AppException(
        ErrorCode.TOKEN_INVALID,
        'This confirmation link is invalid or has expired. Please request a new one.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.db.user.update({
      where: { id: user.id },
      data: {
        emailVerifiedAt: new Date(),
        emailVerificationToken: null,
        emailVerificationExpires: null,
      },
    });

    this.logger.info('Email verified', { context: 'AuthService', userId: user.id });
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.prisma.db.user.findUnique({ where: { email } });

    // Silent for unknown accounts and for those already verified, for the same
    // enumeration reason as forgotPassword.
    if (!user || user.emailVerifiedAt) {
      return;
    }

    const { token, hash, expiresAt } = this.createSingleUseToken();

    await this.prisma.db.user.update({
      where: { id: user.id },
      data: { emailVerificationToken: hash, emailVerificationExpires: expiresAt },
    });

    await this.sendVerificationEmail(user.email, user.firstName, token);
  }

  // =========================================================================
  // Current user
  // =========================================================================

  async currentUser(userId: string): Promise<AuthUserResponse> {
    const user = await this.prisma.db.user.findUnique({
      where: { id: userId },
      include: USER_WITH_ROLES,
    });

    if (!user) {
      throw new AppException(ErrorCode.UNAUTHORIZED, 'Not authenticated', HttpStatus.UNAUTHORIZED);
    }

    return this.toUserResponse(user);
  }

  // =========================================================================
  // Internals
  // =========================================================================

  /**
   * Creates a single-use token: a random value sent to the user, and its SHA-256
   * digest for storage.
   *
   * Storing only the digest means a database leak yields no usable reset links. The
   * value is 32 bytes of CSPRNG output, so it cannot be guessed and needs no slow KDF.
   */
  private createSingleUseToken(): { token: string; hash: string; expiresAt: Date } {
    const token = randomBytes(32).toString('base64url');

    return {
      token,
      hash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + this.config.authTokenTtlMinutes * 60_000),
    };
  }

  /**
   * Looks a user up by a single-use token.
   *
   * The lookup is by exact digest, so the database does the constant-work comparison;
   * the extra `timingSafeEqual` guards the branch where a partial match could
   * otherwise leak through comparison order.
   */
  private async findBySingleUseToken(
    field: 'passwordResetToken' | 'emailVerificationToken',
    token: string,
  ) {
    const hash = createHash('sha256').update(token).digest('hex');

    const user = await this.prisma.db.user.findFirst({ where: { [field]: hash } });

    if (!user) {
      return null;
    }

    const stored = user[field];

    if (!stored || !this.constantTimeEquals(stored, hash)) {
      return null;
    }

    return user;
  }

  private constantTimeEquals(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);

    return left.length === right.length && timingSafeEqual(left, right);
  }

  private async sendVerificationEmail(email: string, name: string, token: string): Promise<void> {
    await this.mail.send(
      verificationEmail({
        to: email,
        name,
        url: `${this.config.appUrl}/verify-email?token=${token}`,
        expiresInMinutes: this.config.authTokenTtlMinutes,
      }),
    );
  }

  private async buildSession(
    user: UserWithRoles,
    context: RequestContext,
  ): Promise<AuthSessionResponse> {
    const tokens = await this.tokens.issue(this.toPayload(user), context);

    return { user: this.toUserResponse(user), tokens };
  }

  private async buildPayloadFor(userId: string): Promise<Omit<AccessTokenPayload, 'iat' | 'exp'>> {
    const user = await this.prisma.db.user.findUnique({
      where: { id: userId },
      include: USER_WITH_ROLES,
    });

    if (!user || user.status !== 'ACTIVE') {
      // A user deactivated mid-session cannot refresh their way back in.
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        'This account is no longer active.',
        HttpStatus.FORBIDDEN,
      );
    }

    return this.toPayload(user);
  }

  private toPayload(user: UserWithRoles): Omit<AccessTokenPayload, 'iat' | 'exp'> {
    return {
      sub: user.id,
      email: user.email,
      roles: user.roles.map((assignment) => assignment.role.name),
      permissions: this.permissionsOf(user),
    };
  }

  private permissionsOf(user: UserWithRoles): string[] {
    const permissions = new Set<string>();

    for (const assignment of user.roles) {
      for (const grant of assignment.role.permissions) {
        permissions.add(grant.permission.name);
      }
    }

    return [...permissions];
  }

  private toUserResponse(user: UserWithRoles): AuthUserResponse {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: user.avatarUrl,
      emailVerifiedAt: user.emailVerifiedAt,
      roles: user.roles.map((assignment) => assignment.role.name),
      permissions: this.permissionsOf(user),
    };
  }

  private async recordFailedLogin(
    email: string,
    context: RequestContext,
    reason: string,
    userId?: string,
  ): Promise<void> {
    this.logger.warn('Failed sign-in attempt', {
      context: 'AuthService',
      email,
      reason,
      ipAddress: context.ipAddress,
    });

    await this.prisma.activityLog.create({
      data: {
        userId: userId ?? null,
        action: 'LOGIN_FAILED',
        resource: 'auth',
        description: reason,
        ipAddress: context.ipAddress?.slice(0, 45),
        userAgent: context.userAgent?.slice(0, 500),
      },
    });
  }

  private invalidCredentials(): AppException {
    // One message for both "no such user" and "wrong password", so the response body
    // reveals no more than the timing does.
    return new AppException(
      ErrorCode.INVALID_CREDENTIALS,
      'Invalid email or password',
      HttpStatus.UNAUTHORIZED,
    );
  }
}
