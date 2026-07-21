import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type Request, type Response } from 'express';

import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '@common/constants/cookie.constant';
import { ErrorCode } from '@common/constants/error-code.constant';
import { AppException } from '@common/exceptions/app.exception';
import { readCookie } from '@common/utils/cookie.util';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Public } from '@common/decorators/public.decorator';
import {
  ApiFailureResponse,
  ApiStandardResponse,
} from '@common/decorators/api-standard-responses.decorator';
import { AppConfigService } from '@config/app-config.service';

import {
  AuthSessionResponse,
  AuthTokensResponse,
  AuthUserResponse,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  MessageResponse,
  RefreshTokenDto,
  RegisterDto,
  ResendVerificationDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import { type AuthenticatedUser } from './interfaces/jwt-payload.interface';
import { AuthService } from './services/auth.service';

/**
 * Rate limits are deliberately tighter than the global default on every endpoint that
 * takes a credential or an email address. These are the endpoints worth brute-forcing
 * or abusing as a mail relay, and the global 100/minute is far too generous for them.
 */
const LOGIN_LIMIT = { default: { limit: 5, ttl: 60_000 } };
const EMAIL_LIMIT = { default: { limit: 3, ttl: 300_000 } };

@ApiTags('Authentication')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfigService,
  ) {}

  @Post('register')
  @Public()
  @Throttle(EMAIL_LIMIT)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create an account',
    description:
      'Creates the account, sends a confirmation email and returns a session. Tokens are ' +
      'also set as httpOnly cookies.',
  })
  @ApiStandardResponse(AuthSessionResponse)
  @ApiFailureResponse(409, 'RESOURCE_ALREADY_EXISTS', 'The email is already registered')
  async register(
    @Body() dto: RegisterDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSessionResponse> {
    const session = await this.auth.register(dto, this.contextOf(request));
    this.setAuthCookies(response, session.tokens);

    return session;
  }

  @Post('login')
  @Public()
  @Throttle(LOGIN_LIMIT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in',
    description:
      'Returns a session and sets httpOnly cookies. Unknown emails and wrong passwords ' +
      'produce an identical response, deliberately, so accounts cannot be enumerated.',
  })
  @ApiStandardResponse(AuthSessionResponse)
  @ApiFailureResponse(401, 'INVALID_CREDENTIALS', 'Invalid email or password')
  @ApiFailureResponse(403, 'ACCOUNT_DISABLED', 'The account is suspended or inactive')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthSessionResponse> {
    const session = await this.auth.login(dto, this.contextOf(request));
    this.setAuthCookies(response, session.tokens);

    return session;
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate the session',
    description:
      'Exchanges a refresh token for a new pair. The presented token is consumed. ' +
      'Presenting an already-consumed token revokes the entire token family, on the ' +
      'assumption it was stolen.',
  })
  @ApiStandardResponse(AuthTokensResponse)
  @ApiFailureResponse(401, 'TOKEN_REUSE_DETECTED', 'The session was revoked for security reasons')
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthTokensResponse> {
    const token = this.refreshTokenFrom(request, dto);
    const tokens = await this.auth.refresh(token, this.contextOf(request));

    this.setAuthCookies(response, tokens);

    return tokens;
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign out of this session',
    description:
      'Public because an expired access token must not prevent signing out — the client ' +
      'would otherwise be stuck holding a session it cannot clear.',
  })
  @ApiStandardResponse(MessageResponse)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MessageResponse> {
    await this.auth.logout(readCookie(request, REFRESH_TOKEN_COOKIE));
    this.clearAuthCookies(response);

    return { message: 'Signed out' };
  }

  @Post('logout-all')
  @ApiBearerAuth('access-token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign out of every session',
    description: 'Revokes every refresh token for the account, on all devices.',
  })
  @ApiStandardResponse(MessageResponse)
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MessageResponse> {
    const count = await this.auth.logoutAll(user.id);
    this.clearAuthCookies(response);

    return { message: `Signed out of ${count} session(s)` };
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Current user',
    description: 'Roles and permissions are read fresh from the database, not from the token.',
  })
  @ApiStandardResponse(AuthUserResponse)
  me(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserResponse> {
    return this.auth.currentUser(user.id);
  }

  @Post('forgot-password')
  @Public()
  @Throttle(EMAIL_LIMIT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a password reset',
    description:
      'Always reports success, whether or not the address is registered — reporting ' +
      '"no such account" would turn this into a membership oracle.',
  })
  @ApiStandardResponse(MessageResponse)
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponse> {
    await this.auth.forgotPassword(dto.email);

    return { message: 'If that email is registered, a reset link has been sent.' };
  }

  @Post('reset-password')
  @Public()
  @Throttle(EMAIL_LIMIT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset a password using an emailed token',
    description: 'Consumes the token and signs out every existing session.',
  })
  @ApiStandardResponse(MessageResponse)
  @ApiFailureResponse(400, 'TOKEN_INVALID', 'The link is invalid or has expired')
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MessageResponse> {
    await this.auth.resetPassword(dto);
    this.clearAuthCookies(response);

    return { message: 'Your password has been reset. Please sign in.' };
  }

  @Post('change-password')
  @ApiBearerAuth('access-token')
  @Throttle({ default: { limit: 5, ttl: 300_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change the current password',
    description: 'Requires the existing password. Signs out every session, including this one.',
  })
  @ApiStandardResponse(MessageResponse)
  @ApiFailureResponse(400, 'INVALID_CREDENTIALS', 'The current password is incorrect')
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MessageResponse> {
    await this.auth.changePassword(user.id, dto);
    this.clearAuthCookies(response);

    return { message: 'Your password has been changed. Please sign in again.' };
  }

  @Post('verify-email')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm an email address' })
  @ApiStandardResponse(MessageResponse)
  @ApiFailureResponse(400, 'TOKEN_INVALID', 'The link is invalid or has expired')
  async verifyEmail(@Body() dto: VerifyEmailDto): Promise<MessageResponse> {
    await this.auth.verifyEmail(dto.token);

    return { message: 'Your email address has been confirmed.' };
  }

  @Post('resend-verification')
  @Public()
  @Throttle(EMAIL_LIMIT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resend the confirmation email',
    description: 'Always reports success, for the same reason as forgot-password.',
  })
  @ApiStandardResponse(MessageResponse)
  async resendVerification(@Body() dto: ResendVerificationDto): Promise<MessageResponse> {
    await this.auth.resendVerification(dto.email);

    return { message: 'If that account needs confirmation, a new link has been sent.' };
  }

  // =========================================================================
  // Cookie handling
  // =========================================================================

  /**
   * Cookies are httpOnly (invisible to JavaScript, so XSS cannot steal the session),
   * Secure outside development, and SameSite=Strict (so a cross-site request cannot
   * carry them, which is what makes CSRF protection unnecessary here).
   *
   * The refresh cookie is additionally scoped to the auth path, so it is not attached
   * to ordinary API calls — narrowing where it can leak from.
   */
  private setAuthCookies(response: Response, tokens: AuthTokensResponse): void {
    const base = this.config.cookieOptions;

    response.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
      ...base,
      maxAge: tokens.expiresIn * 1000,
    });

    response.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
      ...base,
      path: `/${this.config.apiPrefix}/v1/auth`,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  private clearAuthCookies(response: Response): void {
    const base = this.config.cookieOptions;

    response.clearCookie(ACCESS_TOKEN_COOKIE, base);
    response.clearCookie(REFRESH_TOKEN_COOKIE, {
      ...base,
      path: `/${this.config.apiPrefix}/v1/auth`,
    });
  }

  /** Cookie wins over body, so a browser cannot be tricked into rotating a supplied token. */
  private refreshTokenFrom(request: Request, dto: RefreshTokenDto): string {
    const token = readCookie(request, REFRESH_TOKEN_COOKIE) ?? dto.refreshToken;

    if (!token) {
      throw new AppException(
        ErrorCode.TOKEN_INVALID,
        'No refresh token was supplied',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return token;
  }

  private contextOf(request: Request): { userAgent?: string; ipAddress?: string } {
    return { userAgent: request.get('user-agent'), ipAddress: request.ip };
  }
}
