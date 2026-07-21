import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Normalises email for storage and lookup, so casing and stray spaces never split an account. */
const normaliseEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * Password policy.
 *
 * Length is weighted over character-class rules: a 12-character passphrase resists
 * offline cracking far better than an 8-character `P@ssw0rd`, which satisfies every
 * classic complexity rule and appears in every breach corpus. One rule from each class
 * is kept to block the most trivial choices, and the 128-character ceiling exists
 * because Argon2 cost scales with input length — an unbounded password is a cheap
 * denial-of-service vector.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/;
const PASSWORD_MESSAGE =
  'Password must be at least 12 characters and include a lowercase letter, an uppercase letter and a digit';

class PasswordField {
  @ApiProperty({
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
    example: 'Correct-Horse-9',
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH, { message: PASSWORD_MESSAGE })
  @MaxLength(PASSWORD_MAX_LENGTH)
  @Matches(PASSWORD_PATTERN, { message: PASSWORD_MESSAGE })
  password!: string;
}

export class RegisterDto extends PasswordField {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  @Transform(normaliseEmail)
  email!: string;

  @ApiProperty({ example: 'Ada' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  firstName!: string;

  @ApiProperty({ example: 'Lovelace' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  lastName!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  @Transform(normaliseEmail)
  email!: string;

  // No pattern validation on login: the policy may have changed since the account was
  // created, and rejecting a valid stored password would lock the user out.
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  @Transform(normaliseEmail)
  email!: string;
}

export class ResetPasswordDto extends PasswordField {
  @ApiProperty({ description: 'The single-use token from the reset email.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  token!: string;
}

export class ChangePasswordDto extends PasswordField {
  @ApiProperty({ description: 'The password currently in use.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword!: string;
}

export class VerifyEmailDto {
  @ApiProperty({ description: 'The single-use token from the verification email.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  token!: string;
}

export class ResendVerificationDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  @Transform(normaliseEmail)
  email!: string;
}

export class RefreshTokenDto {
  @ApiPropertyOptional({
    description:
      'Refresh token. Optional — browser clients send it as an httpOnly cookie instead, ' +
      'and the cookie takes precedence when both are present.',
  })
  // Optional: browser clients supply the token as a cookie and send an empty body.
  // Without @IsOptional the pipe rejects that with a 400 before the handler can
  // return the correct 401.
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  refreshToken?: string;
}

// ---- Responses ----

export class AuthUserResponse {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ type: [String] })
  roles!: string[];

  @ApiProperty({ type: [String] })
  permissions!: string[];

  @ApiProperty({ nullable: true })
  avatarUrl!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  emailVerifiedAt!: Date | null;
}

export class AuthTokensResponse {
  @ApiProperty({ description: 'Also set as an httpOnly cookie.' })
  accessToken!: string;

  @ApiProperty({ description: 'Also set as an httpOnly cookie. Single use.' })
  refreshToken!: string;

  @ApiProperty({ description: 'Access token lifetime in seconds.' })
  expiresIn!: number;
}

export class AuthSessionResponse {
  @ApiProperty({ type: AuthUserResponse })
  user!: AuthUserResponse;

  @ApiProperty({ type: AuthTokensResponse })
  tokens!: AuthTokensResponse;
}

export class MessageResponse {
  @ApiProperty()
  message!: string;
}
