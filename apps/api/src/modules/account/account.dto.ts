import { BadRequestException, ValidationPipe, type ValidationError } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PASSWORD_MAX, PASSWORD_MIN, type ChangePasswordInput, type UpdateOwnAccountInput } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PASSWORD_MIX } from '../auth/dto';

/** Strict body validation: unknown fields are refused, errors come back as `VALIDATION_FAILED`. */
export const accountBodyPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
});

export class UpdateAccountDto implements UpdateOwnAccountInput {
  @ApiProperty() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
}

export class ChangePasswordDto implements ChangePasswordInput {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(PASSWORD_MAX) currentPassword?: string;

  @ApiProperty({ description: 'At least 10 characters, with letters and numbers' })
  @IsString()
  @MinLength(PASSWORD_MIN, { message: 'Password must be at least 10 characters' })
  @MaxLength(PASSWORD_MAX)
  @Matches(PASSWORD_MIX, { message: 'Password must contain letters and numbers' })
  newPassword!: string;
}
