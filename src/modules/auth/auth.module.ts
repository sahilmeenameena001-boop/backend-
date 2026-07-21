import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { AuthService } from './services/auth.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';

/**
 * Global so feature modules can use `@CurrentUser` and the permission guards without
 * importing anything.
 *
 * Both guards are registered globally and in order: authentication establishes who the
 * caller is, then authorisation decides what they may do. Registering them here rather
 * than per controller is what makes protection the default — see `@Public()`.
 */
@Global()
@Module({
  imports: [
    // Secrets are passed per sign/verify call rather than configured once here, because
    // access and refresh tokens use different secrets. A single module-level secret
    // would let an access token be replayed as a refresh token.
    JwtModule.register({}),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    TokenService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuthService, PasswordService, TokenService],
})
export class AuthModule {}
