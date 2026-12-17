import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** Letters and digits: used with the length bounds of `@rodasoft/domain` for every new password. */
export const PASSWORD_MIX = /^(?=.*[A-Za-z])(?=.*\d)/;

export class LoginDto {
  @ApiProperty({ example: 'admin@rodalaser.local' })
  @IsEmail({}, { message: 'Invalid e-mail' })
  email!: string;

  @ApiProperty({ example: 'Rodalaser.2026' })
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  @MaxLength(200)
  password!: string;
}

export class GoogleExchangeDto {
  @ApiProperty({ description: 'One-time code returned by /auth/google/callback' })
  @IsString()
  @IsNotEmpty()
  code!: string;
}

export class SessionDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ description: 'seconds' }) expiresIn!: number;
  @ApiProperty() user!: { id: string; email: string; name: string; avatarUrl: string | null };
}
